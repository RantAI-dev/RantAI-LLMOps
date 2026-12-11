// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const launch = vi.hoisted(() => vi.fn(async () => "job-1"));
vi.mock("@/lib/tl-provider", () => ({ launchProviderTask: launch }));
vi.mock("@/lib/tasks-server", () => ({
  allExperimentIds: vi.fn(async () => []),
  createTlExperiment: vi.fn(async () => "exp-1"),
  resolveJobExperiment: vi.fn(async () => "exp-1"),
}));

import {
  buildTtsParameters,
  isAsrJob,
  isTrainJob,
  isTtsJob,
  submitFinetune,
  TTS_SUBTYPE,
  VITS_TTS_DIR,
  VITS_TTS_RUN,
  VITS_TTS_SETUP,
  type SubmitFinetuneParams,
} from "@/lib/finetune";

const base: SubmitFinetuneParams = {
  baseModel: "facebook/mms-tts-ind",
  dataset: "indspeech-tts-150",
  adaptorName: "voice-id",
  method: "tts",
};

describe("VITS_TTS_SETUP", () => {
  it("uses the proven stack and none of the packages that break on aarch64 + torch 2.10", () => {
    expect(VITS_TTS_SETUP).toContain('"torch==2.10.0+cu130" "torchvision==0.25.0+cu130"');
    expect(VITS_TTS_SETUP).toContain('"transformers==5.17.0"');
    expect(VITS_TTS_SETUP).toContain('"datasets==3.6.0"');
    expect(VITS_TTS_SETUP).toMatch(/uv pip uninstall torchaudio/);
    expect(VITS_TTS_SETUP).toMatch(/Cython/);
    expect(VITS_TTS_SETUP).not.toMatch(/torchcodec|librosa|evaluate|phonemizer|wandb|tensorboard|matplotlib/);
    expect(VITS_TTS_RUN).toBe("python vits-tts-train/train.py");
    expect(VITS_TTS_DIR).toBe("trainers/vits-tts-train");
  });
});

describe("buildTtsParameters", () => {
  it("maps the defaults", () => {
    expect(buildTtsParameters(base)).toEqual({
      model_name: "facebook/mms-tts-ind",
      dataset: "indspeech-tts-150",
      language: "ind",
      num_train_epochs: 200,
      max_steps: -1,
      batch_size: 16,
      gradient_accumulation_steps: 1,
      learning_rate: 0.00002,
      max_train_rows: 0,
      logging_steps: 10,
      seed: 3407,
    });
  });

  it("sends the Hugging Face keys only when given", () => {
    expect(
      buildTtsParameters({
        ...base,
        dataset: "SEACrowd/indspeech_news_tts",
        audioColumn: "audio",
        textColumn: "text",
        speakerColumn: "speaker_id",
        speakerValue: "SPK00_F",
        hfConfig: "default",
        hfSplit: "train",
        epochs: 100,
        batchSize: 8,
        maxSteps: 50,
      })
    ).toMatchObject({
      audio_column: "audio",
      text_column: "text",
      speaker_column: "speaker_id",
      speaker_value: "SPK00_F",
      hf_config: "default",
      hf_split: "train",
      num_train_epochs: 100,
      batch_size: 8,
      max_steps: 50,
    });
    const plain = buildTtsParameters(base);
    for (const k of ["audio_column", "text_column", "speaker_column", "speaker_value", "hf_config", "hf_split"]) {
      expect(plain).not.toHaveProperty(k);
    }
  });
});

describe("submitFinetune for tts", () => {
  beforeEach(() => launch.mockClear());
  afterEach(() => vi.unstubAllEnvs());

  it("tts with an MMS base uses the RantAI VITS trainer, subtype TTS and TTS_TRAINER_BRANCH", async () => {
    vi.stubEnv("TTS_TRAINER_BRANCH", "feature/tts");
    await expect(submitFinetune(base)).resolves.toBe("job-1");
    const arg = (launch.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg).toMatchObject({
      githubRepoDir: VITS_TTS_DIR,
      githubRepoBranch: "feature/tts",
      run: VITS_TTS_RUN,
      setup: VITS_TTS_SETUP,
      subtype: TTS_SUBTYPE,
      accelerators: "NVIDIA:1",
    });
    expect(arg.githubRepoUrl).not.toMatch(/transformerlab/i);
  });

  it("follows the default branch when no override is set", async () => {
    vi.stubEnv("TTS_TRAINER_BRANCH", "");
    await submitFinetune(base);
    const arg = (launch.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg.githubRepoBranch).toBeUndefined();
  });

  it("tts with an Orpheus base still uses the gallery trainer", async () => {
    await submitFinetune({ ...base, baseModel: "unsloth/orpheus-3b-0.1-ft", baseModelArchitecture: "OrpheusForConditionalGeneration" });
    const arg = (launch.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg).toMatchObject({
      githubRepoDir: "api/transformerlab/galleries/examples/unsloth-text-to-speech-train",
      run: "python unsloth-text-to-speech-train/train.py",
      subtype: "TRAIN",
    });
  });
});

describe("isTtsJob", () => {
  it("isTtsJob recognises both trainers", () => {
    expect(isTtsJob({ job_data: { run: "python unsloth-text-to-speech-train/train.py" } })).toBe(true);
    expect(isTtsJob({ job_data: { run: "python vits-tts-train/train.py" } })).toBe(true);
    expect(isTtsJob({ job_data: { subtype: "TTS" } })).toBe(true);
    expect(isTtsJob({ job_data: { run: "python whisper-asr-train/train.py", subtype: "ASR" } })).toBe(false);
    expect(isTtsJob({})).toBe(false);
  });

  it("is never a chat adapter or ASR job", () => {
    const j = { job_data: { subtype: "TTS", run: "python vits-tts-train/train.py" } };
    expect(isTrainJob(j)).toBe(false);
    expect(isTrainJob({ job_data: { subtype: "TRAIN", run: "python vits-tts-train/train.py" } })).toBe(false);
    expect(isAsrJob(j)).toBe(false);
  });
});
