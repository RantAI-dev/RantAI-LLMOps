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
  ASR_GITHUB_DIR,
  ASR_RUN,
  ASR_SETUP,
  ASR_SUBTYPE,
  buildAsrParameters,
  isAsrJob,
  isTrainJob,
  submitFinetune,
  type SubmitFinetuneParams,
} from "@/lib/finetune";

const base: SubmitFinetuneParams = {
  baseModel: "openai/whisper-small",
  dataset: "fleurs-id-train",
  adaptorName: "whisper-id",
  method: "asr",
};

describe("ASR_SETUP", () => {
  it("installs torchvision from the cu130 index and removes the CPU torchaudio (both break transformers next to torch 2.10+cu130)", () => {
    expect(ASR_SETUP).toContain('"torch==2.10.0+cu130" "torchvision==0.25.0+cu130"');
    expect(ASR_SETUP).toMatch(/uv pip uninstall torchaudio/);
    expect(ASR_SETUP).not.toMatch(/torchcodec|librosa|evaluate/);
    expect(ASR_SETUP).toContain('"datasets==3.6.0"');
  });
});

describe("buildAsrParameters", () => {
  it("maps the defaults", () => {
    expect(buildAsrParameters(base)).toEqual({
      model_name: "openai/whisper-small",
      dataset: "fleurs-id-train",
      language: "id",
      task: "transcribe",
      use_lora: true,
      lora_r: 32,
      lora_alpha: 64,
      lora_dropout: 0.05,
      lora_targets: expect.any(String),
      freeze_encoder: expect.any(Boolean),
      lr: 0.0001,
      num_train_epochs: 2,
      max_steps: -1,
      batch_size: 8,
      gradient_accumulation_steps: 2,
      warmup_steps: 20,
      max_train_rows: 0,
      max_eval_rows: 100,
      eval_wer_rows: 50,
      max_label_tokens: 440,
      max_audio_seconds: 30,
      logging_steps: 5,
      save_steps: 200,
      seed: 3407,
    });
  });

  it("uses a lower learning rate for a full fine-tune", () => {
    expect(buildAsrParameters({ ...base, useLora: false })).toMatchObject({ use_lora: false, lr: 0.00001 });
    expect(buildAsrParameters({ ...base, useLora: false, learningRate: 0.00002 })).toMatchObject({ lr: 0.00002 });
  });

  it("sends the Hugging Face keys only when given", () => {
    const hf = buildAsrParameters({
      ...base,
      dataset: "google/fleurs",
      audioColumn: "audio",
      textColumn: "raw_transcription",
      hfConfig: "id_id",
      hfTrustRemoteCode: true,
    });
    expect(hf).toMatchObject({ audio_column: "audio", text_column: "raw_transcription", hf_config: "id_id", hf_trust_remote_code: true });
    expect(buildAsrParameters(base)).not.toHaveProperty("hf_trust_remote_code");
    expect(buildAsrParameters(base)).not.toHaveProperty("hf_config");
  });

  it("passes the speed knobs through", () => {
    expect(buildAsrParameters({ ...base, maxSteps: 5, maxTrainRows: 40, maxEvalRows: 10, evalWerRows: 10, language: "en" })).toMatchObject({
      max_steps: 5,
      max_train_rows: 40,
      max_eval_rows: 10,
      eval_wer_rows: 10,
      language: "en",
    });
  });
});

describe("submitFinetune for asr", () => {
  beforeEach(() => launch.mockClear());
  afterEach(() => vi.unstubAllEnvs());

  it("sends the ASR trainer dir, subtype ASR and the branch override", async () => {
    vi.stubEnv("ASR_TRAINER_BRANCH", "feature/asr");
    await expect(submitFinetune(base)).resolves.toBe("job-1");
    expect(launch).toHaveBeenCalledOnce();
    const arg = (launch.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg).toMatchObject({
      githubRepoDir: ASR_GITHUB_DIR,
      githubRepoBranch: "feature/asr",
      run: ASR_RUN,
      setup: ASR_SETUP,
      subtype: ASR_SUBTYPE,
      accelerators: "NVIDIA:1",
    });
  });

  it("follows the default branch when no override is set", async () => {
    vi.stubEnv("ASR_TRAINER_BRANCH", "");
    await submitFinetune(base);
    const arg = (launch.mock.calls[0] as unknown as [Record<string, unknown>])[0];
    expect(arg.githubRepoBranch).toBeUndefined();
  });

  it("refuses a base that is not Whisper", async () => {
    await expect(submitFinetune({ ...base, baseModel: "meta-llama/Llama-3.2-1B" })).rejects.toThrow(/Whisper/);
    expect(launch).not.toHaveBeenCalled();
  });
});

describe("isAsrJob", () => {
  it("recognises the ASR subtype and the Whisper trainer command", () => {
    expect(isAsrJob({ job_data: { subtype: "ASR" } })).toBe(true);
    expect(isAsrJob({ job_data: { run: "python whisper-asr-train/train.py" } })).toBe(true);
    expect(isAsrJob({ job_data: { subtype: "TRAIN", run: "python unsloth-llm-train/train.py" } })).toBe(false);
    expect(isAsrJob({})).toBe(false);
  });

  it("is never a chat adapter job", () => {
    expect(isTrainJob({ job_data: { subtype: "TRAIN", run: "python whisper-asr-train/train.py" } })).toBe(false);
    expect(isTrainJob({ job_data: { subtype: "ASR" } })).toBe(false);
  });
});
