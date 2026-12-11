"""The torch part of the VITS text-to-speech trainer: building the training base from the official MMS checkpoints,
the GAN training loop, saving a clean generator, and synthesis for the before / after samples.

Shared by `train.py` (the Transformer Lab job) and `smoke_cpu.py` (the same code on a CPU, without the lab SDK), so
the smoke test exercises what the job runs. Everything that can be decided without torch lives in
`tts_train_utils.py` and `tts_data.py` and has unit tests; this module is checked by the smoke run.

Adapted from https://github.com/ylacombe/finetune-hf-vits (MIT) at commit 6f3f51f4d667f5c3eef89484d151ffd39d2c2b89:
`run_vits_finetuning.py` (collator, losses, training step) and `convert_original_discriminator_checkpoint.py`.
Deviations are listed in the docstring of train.py.
"""

from __future__ import annotations

import math
import os
import random
import shutil
import tempfile
import time
from dataclasses import dataclass
from typing import Any, Callable, Optional

import numpy as np
import torch
import transformers
from transformers import BatchFeature, VitsModel, VitsTokenizer

import tts_train_utils as tu
from vits_training import VitsConfig, VitsDiscriminator, VitsFeatureExtractor, VitsModelForPreTraining, slice_segments
from vits_training.monotonic_align import HAS_CYTHON, maximum_path

SAMPLE_RATE = tu.SAMPLE_RATE
GAP_SECONDS = 0.15  # silence between the sentences of a long text (the same as docker/speech/tts_server.py)
DISCRIMINATOR_REPO = "facebook/mms-tts"
DISCRIMINATOR_FILE = "D_100000.pth"
BASE_COMPLETE_FLAG = ".rantai_train_base_ok"


def _noop(_msg: str) -> None:  # pragma: no cover - trivial
    pass


# ───────────────────────────── the training base ─────────────────────────────


def _safe_name(s: str) -> str:
    return "".join(c if c.isalnum() or c in "._-" else "_" for c in s).strip("_")[-80:] or "model"


def download_discriminator(language: str, log: Callable[[str], None] = _noop) -> str:
    """The official Meta discriminator checkpoint for an MMS language (`facebook/mms-tts`,
    `full_models/<lang>/D_100000.pth`). A failure names the repo and the file."""
    from huggingface_hub import hf_hub_download

    try:
        path = hf_hub_download(repo_id=DISCRIMINATOR_REPO, subfolder=f"full_models/{language}", filename=DISCRIMINATOR_FILE)
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(
            f"Could not download the discriminator {DISCRIMINATOR_REPO}/full_models/{language}/{DISCRIMINATOR_FILE} ({type(e).__name__}: {e}). "
            "A VITS model cannot be fine-tuned without it; check the language code and the network."
        ) from e
    log(f"Discriminator checkpoint: {path} ({os.path.getsize(path) / 1e6:.0f} MB)")
    return path


def convert_discriminator(checkpoint_path: str, config: VitsConfig) -> VitsDiscriminator:
    """The original `D_100000.pth` as a `VitsDiscriminator` (logic of upstream convert_original_discriminator_checkpoint.py).
    The checkpoint is read with `weights_only=True`: it is a pickle, and only tensors are expected in it."""
    discriminator = VitsDiscriminator(config)
    for disc in discriminator.discriminators:
        disc.apply_weight_norm()
    try:
        checkpoint = torch.load(checkpoint_path, map_location="cpu", weights_only=True)
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(f"The discriminator checkpoint {checkpoint_path} could not be read safely (weights_only): {type(e).__name__}: {e}") from e
    state_dict = checkpoint["model"] if isinstance(checkpoint, dict) and "model" in checkpoint else checkpoint
    mapped = {k.replace("conv_post", "final_conv"): v for k, v in state_dict.items()}
    want = set(discriminator.state_dict().keys())
    extra = {k for k in set(mapped) - want if not k.endswith(".attn.bias")}
    missing = {k for k in want - set(mapped) if not k.endswith(".attn.bias")}
    if extra or missing:
        raise RuntimeError(f"The discriminator checkpoint does not match the model (extra keys: {sorted(extra)[:5]}, missing keys: {sorted(missing)[:5]})")
    discriminator.load_state_dict(mapped, strict=False)
    for disc in discriminator.discriminators:
        disc.remove_weight_norm()
    return discriminator


def build_train_base(source: str, language: str, cache_root: str, log: Callable[[str], None] = _noop) -> str:
    """A `VitsModelForPreTraining` folder (generator + discriminator, tokenizer, feature extractor) for `source`
    (`facebook/mms-tts-ind`, another VITS id or a saved model folder), cached under `cache_root` so the next job does
    not convert again. Returns the folder."""
    dest = os.path.join(cache_root, f"{_safe_name(source)}-{language}-train")
    if os.path.isfile(os.path.join(dest, BASE_COMPLETE_FLAG)):
        log(f"Training base found in the cache: {dest}")
        return dest
    log(f"Building the training base from {source} + the {language} discriminator (first time only)...")
    generator = VitsModel.from_pretrained(source)
    if getattr(generator.config, "model_type", None) != "vits":
        raise RuntimeError(f"{source} is a {getattr(generator.config, 'model_type', None)!r} model, not VITS")
    if generator.config.sampling_rate != SAMPLE_RATE:
        raise RuntimeError(f"{source} works at {generator.config.sampling_rate} Hz; this trainer handles {SAMPLE_RATE} Hz models")
    config = VitsConfig.from_pretrained(source)
    discriminator = convert_discriminator(download_discriminator(language, log), config)
    model = VitsModelForPreTraining(config)
    model.text_encoder = generator.text_encoder
    model.flow = generator.flow
    model.decoder = generator.decoder
    model.duration_predictor = generator.duration_predictor
    model.posterior_encoder = generator.posterior_encoder
    if config.num_speakers > 1:
        model.embed_speaker = generator.embed_speaker
    model.discriminator = discriminator
    tmp = dest + ".tmp"
    shutil.rmtree(tmp, ignore_errors=True)
    os.makedirs(tmp, exist_ok=True)
    model.save_pretrained(tmp)
    VitsTokenizer.from_pretrained(source).save_pretrained(tmp)
    VitsFeatureExtractor(sampling_rate=config.sampling_rate, feature_size=80).save_pretrained(tmp)
    open(os.path.join(tmp, BASE_COMPLETE_FLAG), "w").write("ok\n")
    shutil.rmtree(dest, ignore_errors=True)
    os.rename(tmp, dest)
    log(f"Training base saved: {dest}")
    return dest


@dataclass
class Loaded:
    model: Any
    discriminator: Any
    feature_extractor: Any
    tokenizer: Any
    vocab: set


def load_for_training(base_dir: str, device: str) -> Loaded:
    """Generator and discriminator on `device`, with weight norm applied the way upstream trains (the generator's
    decoder and flow convolutions, the discriminator's blocks)."""
    model = VitsModelForPreTraining.from_pretrained(base_dir)
    model.decoder.apply_weight_norm()
    for flow in model.flow.flows:
        torch.nn.utils.weight_norm(flow.conv_pre)
        torch.nn.utils.weight_norm(flow.conv_post)
    # upstream moves the discriminator into its own module (saved and reloaded) so it can be optimised separately;
    # detaching the submodule is the same thing and needs no reload (a bare VitsDiscriminator cannot be reloaded in Transformers 5)
    discriminator = model.discriminator
    for disc in discriminator.discriminators:
        disc.apply_weight_norm()
    del model.discriminator
    tokenizer = VitsTokenizer.from_pretrained(base_dir)
    feature_extractor = VitsFeatureExtractor.from_pretrained(base_dir)
    vocab = set(tokenizer.get_vocab().keys())
    return Loaded(model.to(device), discriminator.to(device), feature_extractor, tokenizer, vocab)


# ───────────────────────────── data → tensors ─────────────────────────────


class Examples(torch.utils.data.Dataset):
    """Decoded clips (16 kHz mono float32) and their normalised texts. The spectrogram and tokens of a clip are built
    when it is asked for, so a thousand clips never sit in memory as 513-bin spectrograms."""

    def __init__(self, waveforms: list, texts: list, feature_extractor, tokenizer, max_tokens: int = 450):
        self.waveforms = waveforms
        self.texts = texts
        self.fe = feature_extractor
        self.tokenizer = tokenizer
        self.max_tokens = max_tokens

    def __len__(self) -> int:
        return len(self.waveforms)

    def __getitem__(self, i: int) -> dict:
        samples = np.asarray(self.waveforms[i], dtype=np.float32)
        audio_inputs = self.fe(samples, sampling_rate=SAMPLE_RATE, return_attention_mask=False, do_normalize=False)
        ids = self.tokenizer(self.texts[i], return_attention_mask=False)["input_ids"][: self.max_tokens + 1]
        return {
            "input_ids": ids,
            "labels": audio_inputs.get("input_features")[0],
            "mel_scaled_input_features": audio_inputs.get("mel_scaled_input_features")[0],
            "waveform": samples,
        }


@dataclass
class Collator:
    """Pads a batch (tokens, waveform, linear spectrogram, mel spectrogram); upstream DataCollatorTTSWithPadding."""

    tokenizer: Any
    feature_extractor: Any

    def _pad_waveform(self, waveforms: list):
        raw = [np.asarray([w], dtype=np.float32).T for w in waveforms]
        return self.feature_extractor.pad(BatchFeature({"input_features": raw}), padding=True, return_attention_mask=False, return_tensors="pt")["input_features"]

    def __call__(self, features: list) -> dict:
        batch = self.tokenizer.pad([{"input_ids": f["input_ids"]} for f in features], return_tensors="pt", return_attention_mask=True)
        batch["waveform"] = self._pad_waveform([np.array(f["waveform"]) for f in features])
        label_features = [np.array(f["labels"]) for f in features]
        labels_batch = self.feature_extractor.pad({"input_features": [i.T for i in label_features]}, return_tensors="pt", return_attention_mask=True)
        batch["labels"] = labels_batch["input_features"].transpose(1, 2)
        batch["labels_attention_mask"] = labels_batch["attention_mask"]
        mel = {"input_features": [np.array(f["mel_scaled_input_features"]).squeeze().T for f in features]}
        batch["mel_scaled_input_features"] = self.feature_extractor.pad(mel, return_tensors="pt", return_attention_mask=True)["input_features"].transpose(1, 2)
        return batch


# ───────────────────────────── losses (upstream) ─────────────────────────────


def discriminator_loss(disc_real_outputs, disc_generated_outputs):
    loss = 0
    real_losses = 0
    generated_losses = 0
    for disc_real, disc_generated in zip(disc_real_outputs, disc_generated_outputs):
        real_loss = torch.mean((1 - disc_real) ** 2)
        generated_loss = torch.mean(disc_generated**2)
        loss += real_loss + generated_loss
        real_losses += real_loss
        generated_losses += generated_loss
    return loss, real_losses, generated_losses


def feature_loss(feature_maps_real, feature_maps_generated):
    loss = 0
    for feature_map_real, feature_map_generated in zip(feature_maps_real, feature_maps_generated):
        for real, generated in zip(feature_map_real, feature_map_generated):
            real = real.detach()
            loss += torch.mean(torch.abs(real - generated))
    return loss * 2


def generator_loss(disc_outputs):
    total_loss = 0
    gen_losses = []
    for disc_output in disc_outputs:
        loss = torch.mean((1 - disc_output) ** 2)
        gen_losses.append(loss)
        total_loss += loss
    return total_loss, gen_losses


def kl_loss(prior_latents, posterior_log_variance, prior_means, prior_log_variance, labels_mask):
    """z_p, logs_q: [b, h, t_t]; prior_means, prior_log_variance: [b, h, t_t]"""
    kl = prior_log_variance - posterior_log_variance - 0.5
    kl += 0.5 * ((prior_latents - prior_means) ** 2) * torch.exp(-2.0 * prior_log_variance)
    kl = torch.sum(kl * labels_mask)
    return kl / torch.sum(labels_mask)


# ───────────────────────────── the loop ─────────────────────────────


def _forward(loaded: Loaded, batch: dict, device: str):
    model = loaded.model
    out = model(
        input_ids=batch["input_ids"].to(device),
        attention_mask=batch["attention_mask"].to(device),
        labels=batch["labels"].to(device),
        labels_attention_mask=batch["labels_attention_mask"].to(device),
        speaker_id=None,
        return_dict=True,
        monotonic_alignment_function=maximum_path,
    )
    mel_target = slice_segments(batch["mel_scaled_input_features"].to(device), out.ids_slice, model.segment_size)
    mel_generated = loaded.feature_extractor._torch_extract_fbank_features(out.waveform.squeeze(1))[1]
    return out, mel_target, mel_generated


def evaluate_losses(loaded: Loaded, dataset, device: str, batch_size: int = 8) -> dict:
    """Mean held-out mel L1 and KL (the generator's training objective on clips it did not train on). The loss
    uses a random segment of each clip, so the numbers are close to, not exactly, repeatable."""
    loaded.model.eval()
    collate = Collator(loaded.tokenizer, loaded.feature_extractor)
    mels, kls, n = 0.0, 0.0, 0
    with torch.no_grad():
        for i in range(0, len(dataset), batch_size):
            batch = collate([dataset[j] for j in range(i, min(len(dataset), i + batch_size))])
            out, mel_t, mel_g = _forward(loaded, batch, device)
            k = len(batch["input_ids"])
            mels += torch.nn.functional.l1_loss(mel_t, mel_g).item() * k
            kls += kl_loss(out.prior_latents, out.posterior_log_variances, out.prior_means, out.prior_log_variances, out.labels_padding_mask).item() * k
            n += k
    loaded.model.train()
    return {"mel": mels / max(1, n), "kl": kls / max(1, n)}


@dataclass
class TrainSettings:
    epochs: int
    max_steps: int
    batch_size: int
    grad_accum: int
    lr: float
    beta1: float
    beta2: float
    warmup_ratio: float
    lr_decay: float
    w_mel: float
    w_kl: float
    w_dur: float
    w_disc: float
    w_fmaps: float
    w_gen: float
    logging_steps: int
    seed: int
    max_grad_norm: float = 1.0


def settings_from_params(p: "tu.TtsParams") -> TrainSettings:
    return TrainSettings(
        epochs=p.num_train_epochs, max_steps=p.max_steps, batch_size=p.batch_size, grad_accum=p.gradient_accumulation_steps,
        lr=p.learning_rate, beta1=p.adam_beta1, beta2=p.adam_beta2, warmup_ratio=p.warmup_ratio, lr_decay=p.lr_decay,
        w_mel=p.weight_mel, w_kl=p.weight_kl, w_dur=p.weight_duration, w_disc=p.weight_disc, w_fmaps=p.weight_fmaps,
        w_gen=p.weight_gen, logging_steps=p.logging_steps, seed=p.seed,
    )


def plan_steps(n_examples: int, s: TrainSettings) -> "tuple[int, int]":
    """(optimisation steps per epoch, total steps): `max_steps` when given, else epochs x steps per epoch."""
    per_epoch = max(1, math.ceil(math.ceil(n_examples / s.batch_size) / s.grad_accum))
    total = s.max_steps if s.max_steps > 0 else s.epochs * per_epoch
    return per_epoch, total


def train(
    loaded: Loaded,
    dataset,
    s: TrainSettings,
    device: str,
    log: Callable[[str], None] = _noop,
    on_step: Optional[Callable[[int, int, dict], None]] = None,
    loss_print: Optional[Callable[[int, float], None]] = None,
) -> dict:
    """GAN training of the generator against the discriminator (upstream `run_vits_finetuning.py`, without
    accelerate). Returns `{"steps", "epochs", "losses": [first logged, last logged]}`.

    Changes from upstream: the discriminator gradients are cleared BEFORE the discriminator loss (upstream cleared
    them after its step, so the gradients the generator loss leaves on the discriminator leaked into the next
    discriminator step); the learning rate is the upstream per-epoch exponential decay times a short linear warm-up;
    no mixed precision (fp32, TF32 matmuls allowed)."""
    random.seed(s.seed)
    np.random.seed(s.seed)
    torch.manual_seed(s.seed)
    torch.backends.cuda.matmul.allow_tf32 = True
    model, disc, fe = loaded.model, loaded.discriminator, loaded.feature_extractor
    model.train()
    disc.train()
    cfg_segment = model.config.segment_size
    segment = model.segment_size
    hop = fe.hop_length

    gen_opt = torch.optim.AdamW(model.parameters(), s.lr, betas=[s.beta1, s.beta2], eps=1e-8)
    disc_opt = torch.optim.AdamW(disc.parameters(), s.lr, betas=[s.beta1, s.beta2], eps=1e-8)
    loader = torch.utils.data.DataLoader(
        dataset, batch_size=s.batch_size, shuffle=True, collate_fn=Collator(loaded.tokenizer, loaded.feature_extractor),
        num_workers=0, generator=torch.Generator().manual_seed(s.seed), drop_last=len(dataset) > s.batch_size,
    )
    per_epoch, total = plan_steps(len(dataset), s)
    warmup = max(0, int(round(s.warmup_ratio * total)))
    log(f"VITS training: {len(dataset)} clips, batch {s.batch_size} x {s.grad_accum}, {per_epoch} steps per epoch, {total} steps in total, lr {s.lr:g}")

    def set_lr(step: int, epoch: int) -> float:
        lr = s.lr * (s.lr_decay**epoch) * (min(1.0, (step + 1) / warmup) if warmup else 1.0)
        for opt in (gen_opt, disc_opt):
            for group in opt.param_groups:
                group["lr"] = lr
        return lr

    step = 0
    micro = 0
    acc: dict = {}
    first_logged: Optional[float] = None
    last_logged: Optional[float] = None
    epoch = 0
    done = False
    while not done:
        for batch in loader:
            lr = set_lr(step, epoch)
            out, mel_target, mel_generated = _forward(loaded, batch, device)
            target_waveform = batch["waveform"].to(device).transpose(1, 2)
            target_waveform = slice_segments(target_waveform, out.ids_slice * hop, cfg_segment)

            # discriminator
            if micro % s.grad_accum == 0:
                disc_opt.zero_grad(set_to_none=True)
            d_target, _ = disc(target_waveform)
            d_candidate, _ = disc(out.waveform.detach())
            loss_disc, loss_real, loss_fake = discriminator_loss(d_target, d_candidate)
            (loss_disc * s.w_disc / s.grad_accum).backward()
            sync = (micro + 1) % s.grad_accum == 0
            if sync:
                torch.nn.utils.clip_grad_norm_(disc.parameters(), s.max_grad_norm)
                disc_opt.step()

            # generator
            if micro % s.grad_accum == 0:
                gen_opt.zero_grad(set_to_none=True)
            _, fmaps_target = disc(target_waveform)
            d_candidate, fmaps_candidate = disc(out.waveform)
            loss_duration = torch.sum(out.log_duration)
            loss_mel = torch.nn.functional.l1_loss(mel_target, mel_generated)
            loss_kl = kl_loss(out.prior_latents, out.posterior_log_variances, out.prior_means, out.prior_log_variances, out.labels_padding_mask)
            loss_fmaps = feature_loss(fmaps_target, fmaps_candidate)
            loss_gen, _ = generator_loss(d_candidate)
            total_gen = loss_duration * s.w_dur + loss_mel * s.w_mel + loss_kl * s.w_kl + loss_fmaps * s.w_fmaps + loss_gen * s.w_gen
            if not torch.isfinite(total_gen):
                raise RuntimeError(f"The generator loss is {total_gen.item()} at step {step + 1} (mel {loss_mel.item():.3f}, kl {loss_kl.item():.3f}, duration {loss_duration.item():.3f}); training diverged")
            (total_gen / s.grad_accum).backward()
            if sync:
                torch.nn.utils.clip_grad_norm_(model.parameters(), s.max_grad_norm)
                gen_opt.step()
            micro += 1

            for k, v in (("loss", total_gen), ("mel", loss_mel), ("kl", loss_kl), ("duration", loss_duration), ("fmaps", loss_fmaps), ("gen", loss_gen), ("disc", loss_disc)):
                acc.setdefault(k, []).append(v.detach().item())
            if not sync:
                continue
            step += 1
            if on_step:
                on_step(step, total, {})
            if step == 1 or step % s.logging_steps == 0 or step == total:
                means = {k: sum(v) / len(v) for k, v in acc.items()}
                acc = {}
                if first_logged is None:
                    first_logged = means["loss"]
                last_logged = means["loss"]
                if loss_print:
                    loss_print(step, means["loss"])
                log(
                    f"step {step}/{total} epoch {epoch + 1} lr {lr:.2e}: loss {means['loss']:.3f} | mel {means['mel']:.3f} kl {means['kl']:.3f} "
                    f"duration {means['duration']:.3f} fmaps {means['fmaps']:.3f} gen {means['gen']:.3f} disc {means['disc']:.3f}"
                )
            if step >= total:
                done = True
                break
        epoch += 1
    return {"steps": step, "epochs": epoch, "losses": [first_logged, last_logged]}


# ───────────────────────────── saving ─────────────────────────────


def save_generator(loaded: Loaded, final_dir: str, tokenizer_source: str, log: Callable[[str], None] = _noop) -> str:
    """Remove the weight norms, save the training model, reload it as a plain `VitsModel` (generator only: that is what
    the TTS server loads) and save that, with the tokenizer, into `final_dir`. Returns the weights dtype."""
    model, disc = loaded.model, loaded.discriminator
    for d in disc.discriminators:
        d.remove_weight_norm()
    model.decoder.remove_weight_norm()
    for flow in model.flow.flows:
        torch.nn.utils.remove_weight_norm(flow.conv_pre)
        torch.nn.utils.remove_weight_norm(flow.conv_post)
    model.discriminator = disc
    os.makedirs(final_dir, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        model.cpu().save_pretrained(tmp)
        clean = VitsModel.from_pretrained(tmp)
    # tokenizer_config / vocab.json of the base (the training model's own copy is identical: it never changes)
    clean.save_pretrained(final_dir)
    loaded.tokenizer.save_pretrained(final_dir)
    return str(next(clean.parameters()).dtype).replace("torch.", "")


# ───────────────────────────── synthesis ─────────────────────────────


def synth_text(model, tokenizer, vocab, text: str, seed: int = 0, device: str = "cpu") -> "tuple[np.ndarray, int]":
    """Speak `text` with a plain `VitsModel`: split into sentences, normalise each (numbers become words), synthesise
    with the same seed, join with GAP_SECONDS of silence. Returns (float32 samples, dropped characters). Mirrors the
    TTS server (docker/speech/tts_server.py)."""
    model.eval()
    pieces: list = []
    dropped_total = 0
    for chunk in tu.split_sentences(text):
        norm, dropped = tu.normalize_text_id(chunk, vocab)
        dropped_total += dropped
        if not norm:
            continue
        inputs = tokenizer(norm, return_tensors="pt").to(device)
        torch.manual_seed(seed)
        with torch.inference_mode():
            wav = model(**inputs).waveform[0].float().cpu().numpy()
        if pieces:
            pieces.append(np.zeros(int(GAP_SECONDS * SAMPLE_RATE), dtype=np.float32))
        pieces.append(wav)
    if not pieces:
        raise RuntimeError(f"Nothing to say: {text!r} has no speakable characters")
    return np.concatenate(pieces).astype(np.float32), dropped_total


def write_wav(path: str, samples: np.ndarray, rate: int = SAMPLE_RATE) -> float:
    """PCM16 mono WAV (clipped to +-1); returns the duration in seconds."""
    import soundfile as sf

    sf.write(path, np.clip(samples, -1.0, 1.0), rate, subtype="PCM_16")
    return len(samples) / rate


def transformers_version() -> str:
    return transformers.__version__


def memory_line(tag: str, device: str) -> str:
    peak = 0.0
    if device.startswith("cuda"):
        try:
            peak = round(torch.cuda.max_memory_allocated() / 1024**3, 2)
        except Exception:  # noqa: BLE001
            pass
    avail = tu.read_mem_available_gib()
    return f"memory[{tag}]: GPU peak {peak} GiB, host MemAvailable {avail if avail is not None else '?'} GiB, cython alignment {'on' if HAS_CYTHON else 'off (numpy fallback)'}"


def timer() -> Callable[[], float]:
    t0 = time.time()
    return lambda: time.time() - t0
