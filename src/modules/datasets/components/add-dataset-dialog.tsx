"use client";

import { useEffect, useRef, useState } from "react";
import { FileUp, Loader2, Plus } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";
import { DEMO_MODE } from "@/lib/demo";
import { notifyDemoWrite } from "@/lib/demo-notice";
import { MAX_DATASET_BYTES, PREVIEW_BYTES } from "@/lib/dataset-ingest";
import { DEFAULT_VISION_DATASET_MAX_BYTES } from "@/lib/vision-limits";
import { DecisionReviewView, SpeechReviewView, TextReviewView, VisionReviewView } from "@/modules/datasets/components/dataset-review";
import { useSpeechZip } from "@/modules/datasets/hooks/use-speech-zip";
import { SPEECH_PURPOSE_RATE, type SpeechPurpose } from "@/lib/speech-schema";
import { SpeechClientError, uploadSpeechDataset } from "@/modules/datasets/lib/speech-upload";
import { renderSpeechClips } from "@/modules/datasets/lib/speech-zip";
import {
  reviewDecision,
  reviewText,
  reviewVision,
  type DecisionReview,
  type Review,
  type VisionReview,
} from "@/modules/datasets/lib/review";
import { VisionClientError, uploadVisionDataset } from "@/modules/datasets/lib/vision-upload";
import { extractZip, imageDataUrl, listZip, normalizeZipListing, type VisionZipLayout } from "@/modules/datasets/lib/vision-zip";

type Kind = "text" | "decision" | "vision" | "speech";
type Source = "file" | "paste" | "hf";
type S3Config = { configured: boolean; buckets: string[]; defaultBucket: string; defaultPrefix: string };
type AddResponse = { demo?: boolean; note?: string; id?: string; ref?: string; error?: string; evalSetId?: string; evalSetError?: string };

const MAX_MB = MAX_DATASET_BYTES / 1024 / 1024;
const VISION_MAX_GB = DEFAULT_VISION_DATASET_MAX_BYTES / 1024 / 1024 / 1024;

/** A ZIP that has been opened in the browser: kept so the upload can read the images out of it, batch by batch. */
type OpenZip = { bytes: Uint8Array; layout: VisionZipLayout; trainText: string; evalText: string | null };

/** POST a form and report the upload progress (fetch cannot), so a 100 MB file does not look frozen. */
export function postForm(url: string, form: FormData, onProgress: (pct: number) => void): Promise<{ status: number; body: AddResponse }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", url);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: AddResponse = {};
      try {
        body = JSON.parse(xhr.responseText) as AddResponse;
      } catch {
        /* keep {} */
      }
      // The online demo answers a write with `demo: true` and stores nothing. The fetch wrapper that says so
      // (DemoWriteNotice) cannot see an XMLHttpRequest, so the notice is raised here.
      if (DEMO_MODE && body.demo === true) notifyDemoWrite(body.note);
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () => reject(new Error("Network error while uploading"));
    xhr.send(form);
  });
}

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
}: {
  label: string;
  value: T;
  options: Array<{ id: T; label: string }>;
  onChange: (v: T) => void;
  disabled?: boolean;
}) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md bg-surface-2 p-0.5">
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={value === o.id}
          disabled={disabled}
          onClick={() => onChange(o.id)}
          className={`rounded px-2.5 py-1 text-[12px] font-medium transition disabled:opacity-60 ${
            value === o.id ? "bg-surface text-primary shadow-sm" : "text-ink-soft hover:text-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** A file picker that also takes a dropped file. */
function FileDrop({
  id,
  file,
  accept,
  hint,
  disabled,
  onFile,
}: {
  id: string;
  file: File | null;
  accept: string;
  hint: string;
  disabled?: boolean;
  onFile: (f: File | null) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) onFile(e.dataTransfer.files?.[0] ?? null);
      }}
      className={`flex cursor-pointer flex-col items-center gap-1 rounded-md border border-dashed px-3 py-4 text-center transition ${
        over ? "border-primary bg-primary-soft" : "border-border hover:bg-surface-2"
      } ${disabled ? "pointer-events-none opacity-60" : ""}`}
    >
      <FileUp className="size-5 text-ink-soft" aria-hidden />
      <span className="text-[13px] font-medium text-ink">
        {file ? file.name : "Drop a file here, or click to choose"}
      </span>
      <span className="text-[11px] text-ink-soft">
        {file ? formatSize(file.size) : hint}
      </span>
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
      />
    </label>
  );
}

const formatSize = (bytes: number): string =>
  bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

const slugFromFile = (filename: string): string =>
  filename
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

/**
 * The one way to add a dataset (Datasets and Fine-tune both open this). Pick a file (or paste text, or
 * import a Hugging Face split), see what will be stored BEFORE it is saved (format, columns, the layout
 * training will use, a few rows; for decision data the same checks the trainer runs), then add it. The
 * server validates the whole file again and stores nothing when it refuses.
 *
 * Three kinds: "Text" (SFT / GRPO: JSONL, CSV, JSON, or `prompt | completion` lines), "Decision"
 * (System One: JSONL rows of {state, questions, gold}, with an optional separate test file) and "Vision"
 * (a ZIP of train.jsonl, optional eval.jsonl and images/: opened and validated here in the browser, the images
 * uploaded in batches, every row validated again by the server).
 */
export function AddDatasetDialog({
  open,
  onClose,
  onAdded,
  defaultKind = "text",
}: {
  open: boolean;
  onClose: () => void;
  /** `ref` is what to pick in Fine-tune (the workspace id, or the s3:// prefix); `id` is the dataset name. */
  onAdded: (ref: string, id: string) => void;
  defaultKind?: Kind;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <DialogContent className="max-w-2xl">
        {open ? <AddDatasetBody defaultKind={defaultKind} onClose={onClose} onAdded={onAdded} onBusy={setBusy} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function AddDatasetBody({
  defaultKind,
  onClose,
  onAdded,
  onBusy,
}: {
  defaultKind: Kind;
  onClose: () => void;
  onAdded: (ref: string, id: string) => void;
  onBusy: (busy: boolean) => void;
}) {
  const [kind, setKind] = useState<Kind>(defaultKind);
  const [source, setSource] = useState<Source>("file");
  const [name, setName] = useState("");
  const nameTouched = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [evalFile, setEvalFile] = useState<File | null>(null);
  const [pasted, setPasted] = useState("");
  const [review, setReview] = useState<Exclude<Review, VisionReview> | null>(null);
  const [evalReview, setEvalReview] = useState<DecisionReview | null>(null);
  const [visionReview, setVisionReview] = useState<VisionReview | null>(null);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [readingZip, setReadingZip] = useState(false);
  const [zipError, setZipError] = useState<string | null>(null);
  const [zip, setZip] = useState<OpenZip | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const [purpose, setPurpose] = useState<SpeechPurpose>("asr");
  const [phase, setPhase] = useState("");
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [s3, setS3] = useState<S3Config | null>(null);
  const [dest, setDest] = useState<"workspace" | "s3">("workspace");
  const [bucket, setBucket] = useState("");
  const [prefix, setPrefix] = useState("datasets");
  const [hfId, setHfId] = useState("LocalLLaMA/typed-decisions");
  const [hfConfig, setHfConfig] = useState("all");
  const [hfSplit, setHfSplit] = useState("train");
  const [hfEval, setHfEval] = useState("test");
  const [hfRows, setHfRows] = useState("2000");

  const setBusyBoth = (b: boolean) => {
    setBusy(b);
    onBusy(b);
  };

  // Where the dataset may be saved besides the workspace (fetched once).
  useEffect(() => {
    let cancelled = false;
    fetch("/api/datasets/s3-config")
      .then((r) => r.json() as Promise<S3Config>)
      .then((cfg) => {
        if (cancelled) return;
        setS3(cfg);
        setBucket((b) => b || cfg.defaultBucket || cfg.buckets[0] || "");
        setPrefix(cfg.defaultPrefix || "datasets");
      })
      .catch(() => !cancelled && setS3({ configured: false, buckets: [], defaultBucket: "", defaultPrefix: "datasets" }));
    return () => {
      cancelled = true;
    };
  }, []);

  // Review the file (its first megabyte) or the pasted text. A stale result must never overwrite a newer one.
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the previous review before the async re-check
    setReview(null);
    const run = async (): Promise<Exclude<Review, VisionReview> | null> => {
      if (kind === "vision" || kind === "speech") return null; // a ZIP is read by its own effect / hook
      let text: string;
      let filename = "";
      let partial = false;
      if (source === "file" && file) {
        partial = file.size > PREVIEW_BYTES;
        text = await file.slice(0, PREVIEW_BYTES).text();
        filename = file.name;
      } else if (source === "paste" && pasted.trim()) {
        partial = pasted.length > PREVIEW_BYTES;
        text = partial ? pasted.slice(0, PREVIEW_BYTES) : pasted;
      } else return null;
      return kind === "decision" ? reviewDecision(text, filename, partial) : reviewText(text, filename, partial);
    };
    run()
      .then((r) => !cancelled && setReview(r))
      .catch(() => !cancelled && setReview(null));
    return () => {
      cancelled = true;
    };
  }, [kind, source, file, pasted]);

  // Open the ZIP of an image dataset: list it, read train.jsonl / eval.jsonl, validate every row against the ZIP's own
  // image list, and decode a few thumbnails for the review. Nothing is uploaded here.
  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the previous ZIP before reading the next
    setZip(null);
    setVisionReview(null);
    setThumbs({});
    setZipError(null);
    if (kind !== "vision" || !file) return;
    setReadingZip(true);
    (async () => {
      if (file.size > DEFAULT_VISION_DATASET_MAX_BYTES) throw new Error(`That ZIP is over the ${VISION_MAX_GB} GB limit.`);
      const bytes = new Uint8Array(await file.arrayBuffer());
      let layout: VisionZipLayout;
      try {
        layout = normalizeZipListing(listZip(bytes));
      } catch {
        throw new Error("That file is not a readable ZIP archive.");
      }
      const wanted = [layout.train?.name, layout.eval?.name].filter((n): n is string => !!n);
      const files = extractZip(bytes, wanted);
      const decoder = new TextDecoder();
      const trainText = layout.train ? decoder.decode(files[layout.train.name]) : null;
      const evalText = layout.eval ? decoder.decode(files[layout.eval.name]) : null;
      const rev = reviewVision({ layout, trainText, evalText, zipBytes: file.size });
      // Thumbnails for the rows shown (at most 12 small images), as data: URLs: the CSP has no blob: for images.
      const byPath = new Map(layout.images.map((i) => [i.path, i]));
      const want = [...new Set(rev.sample.flatMap((r) => r.images.map((p) => p.replace(/^(\.\/)+/, ""))))]
        .filter((p) => (byPath.get(p)?.size ?? Infinity) <= 1.5 * 1024 * 1024)
        .slice(0, 12);
      const raw = extractZip(bytes, want.map((p) => byPath.get(p)!.zipName));
      const urls: Record<string, string> = {};
      for (const p of want) {
        const data = raw[byPath.get(p)!.zipName];
        if (data) urls[p] = imageDataUrl(p, data);
      }
      if (cancelled) return;
      setZip(trainText === null ? null : { bytes, layout, trainText, evalText });
      setVisionReview(rev);
      setThumbs(urls);
    })()
      .catch((err) => !cancelled && setZipError(err instanceof Error ? err.message : "The ZIP could not be read."))
      .finally(() => !cancelled && setReadingZip(false));
    return () => {
      cancelled = true;
    };
  }, [kind, file]);

  useEffect(() => {
    let cancelled = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- clear the previous review before the async re-check
    setEvalReview(null);
    if (kind === "decision" && evalFile) {
      evalFile
        .slice(0, PREVIEW_BYTES)
        .text()
        .then((t) => !cancelled && setEvalReview(reviewDecision(t, evalFile.name, evalFile.size > PREVIEW_BYTES, "eval")))
        .catch(() => !cancelled && setEvalReview(null));
    }
    return () => {
      cancelled = true;
    };
  }, [kind, evalFile]);

  const speechZip = useSpeechZip(file, purpose, kind === "speech");

  const chooseFile = (f: File | null) => {
    setFile(f);
    setError(null);
    if (f && !nameTouched.current) setName(slugFromFile(f.name));
  };

  const speech = kind === "speech";
  const vision = kind === "vision";
  // A ZIP picker (image or speech datasets) instead of a text file / paste / Hugging Face source.
  const zipKind = vision || speech;
  const hf = source === "hf" && !zipKind;
  const tooBig = zipKind
    ? !!file && file.size > DEFAULT_VISION_DATASET_MAX_BYTES
    : (file && file.size > MAX_DATASET_BYTES) || (evalFile && evalFile.size > MAX_DATASET_BYTES);
  const reviewOk = speech
    ? speechZip.status === "ready" && !speechZip.zip.result.report.blocked
    : vision
    ? visionReview !== null && !visionReview.blocked && zip !== null
    : review !== null && !review.blocked && !(kind === "decision" && evalFile && (!evalReview || evalReview.blocked));
  const hasInput = hf ? hfId.trim().length > 0 : zipKind ? file !== null : source === "file" ? file !== null : pasted.trim().length > 0;
  const canSubmit =
    !busy && !readingZip && speechZip.status !== "reading" && name.trim().length > 0 && hasInput && !tooBig && (hf || reviewOk) && !(dest === "s3" && !hf && !bucket.trim());

  const switchKind = (k: Kind) => {
    setKind(k);
    setError(null);
    // The picked file belongs to one kind (a ZIP is not a JSONL): start the other kind with an empty picker.
    if (((k === "vision" || k === "speech") !== zipKind) || (zipKind && k !== kind)) setFile(null);
    if (k === "vision" || k === "speech") {
      setSource("file");
      setEvalFile(null);
    }
    if (k === "text") {
      setEvalFile(null);
      if (source === "hf") setSource("file");
    }
  };

  const submitVision = async () => {
    if (!zip) return;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusyBoth(true);
    setError(null);
    setPct(0);
    setPhase("Starting…");
    try {
      const byPath = new Map(zip.layout.images.map((i) => [i.path, i]));
      const result = await uploadVisionDataset({
        name: name.trim(),
        destination: dest === "s3" ? { kind: "s3", bucket: bucket.trim(), prefix: prefix.trim() } : { kind: "workspace" },
        images: zip.layout.images.map((i) => ({ path: i.path, size: i.size })),
        readImages: (paths) => {
          const raw = extractZip(zip.bytes, paths.map((p) => byPath.get(p)!.zipName));
          return Object.fromEntries(paths.map((p) => [p, raw[byPath.get(p)!.zipName]!]));
        },
        trainText: zip.trainText,
        evalText: zip.evalText,
        signal: ctl.signal,
        onProgress: (p) => {
          setPct(p.pct);
          setPhase(
            p.phase === "init"
              ? "Starting…"
              : p.phase === "images"
                ? `Uploading images… ${p.pct}%`
                : "Validating every row against the stored images…"
          );
        },
      });
      toast.success(`Dataset "${result.id}" added (${visionReview?.train?.valid.toLocaleString() ?? ""} rows, ${result.images?.stored.toLocaleString() ?? visionReview?.imageCount} images).`);
      onAdded(result.ref, result.id);
      onClose();
    } catch (err) {
      setError(err instanceof VisionClientError || err instanceof Error ? err.message : "Could not add the dataset");
      setBusyBoth(false);
      setPct(null);
    } finally {
      abortRef.current = null;
    }
  };

  const submitSpeech = async () => {
    if (speechZip.status !== "ready") return;
    const { bytes, result } = speechZip.zip;
    const ctl = new AbortController();
    abortRef.current = ctl;
    setBusyBoth(true);
    setError(null);
    setPct(0);
    setPhase("Starting…");
    try {
      const bySrc = new Map(result.clips.map((c) => [c.relpath, c]));
      const uploaded = await uploadSpeechDataset({
        name: name.trim(),
        purpose,
        destination: dest === "s3" ? { kind: "s3", bucket: bucket.trim(), prefix: prefix.trim() } : { kind: "workspace" },
        clips: result.clips.map((c) => ({ relpath: c.relpath, bytes: c.bytes })),
        renderClips: (paths) => renderSpeechClips(bytes, paths.map((p) => bySrc.get(p)!), purpose),
        trainText: result.trainJsonl,
        evalText: result.evalJsonl ?? null,
        signal: ctl.signal,
        onProgress: (p) => {
          setPct(p.pct);
          setPhase(p.phase === "init" ? "Starting…" : p.phase === "audio" ? `Uploading audio… ${p.pct}%` : "Validating every row against the stored clips…");
        },
      });
      toast.success(`Dataset "${uploaded.id}" added (${(uploaded.rows ?? result.report.trainRows).toLocaleString()} rows, ${((uploaded.totalSeconds ?? result.report.totalSeconds) / 60).toFixed(1)} min of audio).`);
      onAdded(uploaded.ref, uploaded.id);
      onClose();
    } catch (err) {
      setError(err instanceof SpeechClientError || err instanceof Error ? err.message : "Could not add the dataset");
      setBusyBoth(false);
      setPct(null);
    } finally {
      abortRef.current = null;
    }
  };

  const submit = async () => {
    if (!canSubmit) return;
    if (speech) return submitSpeech();
    if (vision) return submitVision();
    setBusyBoth(true);
    setError(null);
    setPct(hf ? null : 0);
    try {
      let status: number;
      let body: AddResponse;
      if (hf) {
        const res = await fetch("/api/datasets/import-hf", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: name.trim(),
            dataset: hfId.trim(),
            config: hfConfig.trim(),
            split: hfSplit.trim(),
            evalSplit: hfEval.trim(),
            maxRows: Number(hfRows),
          }),
        });
        status = res.status;
        body = (await res.json().catch(() => ({}))) as AddResponse;
      } else {
        const form = new FormData();
        form.append("name", name.trim());
        form.append("kind", kind);
        if (source === "file" && file) form.append("file", file);
        else form.append("text", pasted);
        if (kind === "decision" && evalFile) form.append("eval_file", evalFile);
        if (dest === "s3") {
          form.append("destination", "s3");
          form.append("bucket", bucket.trim());
          form.append("prefix", prefix.trim());
        }
        ({ status, body } = await postForm("/api/datasets/upload", form, setPct));
      }
      // Demo: the server kept nothing, and the notice has been shown. Close without pretending a dataset was added.
      if (DEMO_MODE && body.demo === true) {
        onClose();
        return;
      }
      if (status < 200 || status >= 300 || !body.id) throw new Error(body.error || `Could not add the dataset (${status})`);
      toast.success(`Dataset "${body.id}" added${body.evalSetId ? ` (its test file is also the test set "${body.evalSetId}" in Evals)` : ""}.`);
      if (body.evalSetError) toast.warning(`The test file was not registered as a test set: ${body.evalSetError}`);
      onAdded(body.ref ?? body.id, body.id);
      onClose();
    } catch (err) {
      const message = (err as Error).message || "Could not add the dataset";
      setError(message);
      setBusyBoth(false);
      setPct(null);
    }
  };

  const placeholder =
    kind === "decision"
      ? '{"state": "Customer says…", "questions": {"team": {"type": "choice", "criteria": {"billing": "…", "technical": "…"}}}, "gold": {"team": "billing"}}'
      : "What is the capital of Indonesia? | Jakarta\nWhat is 5 + 7? | 12\n(or one JSON object per line)";

  return (
    <>
      <DialogHeader>
        <DialogTitle className="text-primary">Add dataset</DialogTitle>
        <DialogDescription>
          {speech ? (
            <>
              A ZIP with <code>train.jsonl</code> (required), <code>eval.jsonl</code> (optional) and an <code>audio/</code> folder. Each row is{" "}
              <code>{`{"audio": "audio/0001.wav", "text": "…"}`}</code>. Clips (wav, mp3, flac, ogg, m4a or webm) are converted to mono WAV in this
              browser, then checked, before anything is uploaded.
            </>
          ) : vision ? (
            <>
              A ZIP with <code>train.jsonl</code> (required), <code>eval.jsonl</code> (optional) and an <code>images/</code> folder. Each
              row is <code>{`{"messages": [...]}`}</code> with <code>{`{"type": "image", "image": "images/x.jpg"}`}</code> parts. It is checked
              here, before anything is uploaded.
            </>
          ) : kind === "decision" ? (
            <>
              Rows of <code>{`{"state", "questions", "gold"}`}</code>: each question is <code>noul</code> (yes/no),{" "}
              <code>choice</code> or <code>score</code>. A separate test file also becomes a test set in Evals.
            </>
          ) : (
            <>
              JSONL, CSV, a JSON array, or <code>prompt | completion</code> lines. You will see what will be
              stored before it is saved.
            </>
          )}
        </DialogDescription>
      </DialogHeader>

      <div className="max-h-[65vh] space-y-3 overflow-y-auto pr-1">
        <div className="space-y-3">
          <label className="block">
            <span className="mb-1 block text-[13px] font-medium text-ink">Dataset name</span>
            <Input
              value={name}
              onChange={(e) => {
                nameTouched.current = true;
                setName(e.target.value);
              }}
              placeholder="e.g. my-training-data"
              disabled={busy}
            />
          </label>
          <Segmented
            label="Dataset type"
            value={kind}
            onChange={switchKind}
            disabled={busy}
            options={[
              { id: "text", label: "Text (SFT / GRPO)" },
              { id: "decision", label: "Decision (System One)" },
              { id: "vision", label: "Vision (images)" },
              { id: "speech", label: "Speech (audio + text)" },
            ]}
          />
          {speech ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium text-ink">Purpose</span>
              <Segmented
                label="Purpose"
                value={purpose}
                onChange={setPurpose}
                disabled={busy}
                options={[
                  { id: "asr", label: `Speech recognition (${SPEECH_PURPOSE_RATE.asr / 1000} kHz)` },
                  { id: "tts", label: `Text-to-speech (${SPEECH_PURPOSE_RATE.tts / 1000} kHz)` },
                ]}
              />
            </div>
          ) : null}
        </div>

        {zipKind ? null : (
        <Segmented
          label="Source"
          value={source}
          onChange={(s) => {
            setSource(s);
            setError(null);
          }}
          disabled={busy}
          options={[
            { id: "file", label: "File" },
            { id: "paste", label: "Paste" },
            ...(kind === "decision" ? [{ id: "hf" as const, label: "Hugging Face" }] : []),
          ]}
        />
        )}

        {source === "file" ? (
          <>
            <FileDrop
              id="dataset-file"
              file={file}
              accept={zipKind ? ".zip,application/zip" : kind === "decision" ? ".jsonl,.ndjson,.json" : ".jsonl,.ndjson,.json,.csv"}
              hint={zipKind ? `.zip · up to ${VISION_MAX_GB} GB` : `${kind === "decision" ? ".jsonl or .json" : ".jsonl, .json or .csv"} · up to ${MAX_MB} MB`}
              disabled={busy}
              onFile={chooseFile}
            />
            {tooBig ? (
              <p role="alert" className="text-[12px] text-danger">
                That file is over the {zipKind ? `${VISION_MAX_GB} GB` : `${MAX_MB} MB`} limit.
              </p>
            ) : null}
            {kind === "decision" ? (
              <div>
                <span className="mb-1 block text-[12px] font-medium text-ink">Test file (optional)</span>
                <FileDrop
                  id="dataset-eval-file"
                  file={evalFile}
                  accept=".jsonl,.ndjson,.json"
                  hint="A separate test set: training reports accuracy on it, and Evals can grade a model with it"
                  disabled={busy}
                  onFile={(f) => {
                    setEvalFile(f);
                    setError(null);
                  }}
                />
              </div>
            ) : null}
          </>
        ) : source === "paste" ? (
          <label className="block">
            <span className="sr-only">Paste the dataset</span>
            <Textarea
              value={pasted}
              onChange={(e) => {
                setPasted(e.target.value);
                setError(null);
              }}
              rows={7}
              spellCheck={false}
              placeholder={placeholder}
              disabled={busy}
              className="font-mono text-[12px]"
            />
          </label>
        ) : (
          <div className="space-y-2 rounded-md border border-border p-3">
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink">Dataset id</span>
              <Input value={hfId} onChange={(e) => setHfId(e.target.value)} placeholder="owner/name" disabled={busy} />
            </label>
            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="mb-1 block text-[12px] font-medium text-ink">Subset</span>
                <Input value={hfConfig} onChange={(e) => setHfConfig(e.target.value)} disabled={busy} />
              </label>
              <label className="block">
                <span className="mb-1 block text-[12px] font-medium text-ink">Train split</span>
                <Input value={hfSplit} onChange={(e) => setHfSplit(e.target.value)} disabled={busy} />
              </label>
              <label className="block">
                <span className="mb-1 block text-[12px] font-medium text-ink">Test split</span>
                <Input value={hfEval} onChange={(e) => setHfEval(e.target.value)} placeholder="optional" disabled={busy} />
              </label>
            </div>
            <label className="block">
              <span className="mb-1 block text-[12px] font-medium text-ink">Max train rows</span>
              <Input
                value={hfRows}
                onChange={(e) => setHfRows(e.target.value.replace(/\D/g, ""))}
                inputMode="numeric"
                disabled={busy}
              />
            </label>
            <p className="text-[11px] leading-4 text-ink-soft">
              Rows whose questions and gold are JSON strings are converted. Try <code>LocalLLaMA/typed-decisions</code>{" "}
              (subset <code>all</code>, 1,200 train + 400 test rows, Apache-2.0).
            </p>
          </div>
        )}

        {speech && speechZip.status === "reading" ? (
          <p className="text-[11px] text-ink-soft">
            {speechZip.total > 0 ? `Converting audio ${speechZip.done.toLocaleString()} / ${speechZip.total.toLocaleString()}…` : "Reading the ZIP…"}
          </p>
        ) : null}
        {speech && speechZip.status === "error" ? (
          <p role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[12px] leading-4 text-danger">
            {speechZip.message}
          </p>
        ) : null}
        {speech && speechZip.status === "ready" ? <SpeechReviewView result={speechZip.zip.result} zipBytes={speechZip.zip.zipBytes} /> : null}
        {vision && readingZip ? <p className="text-[11px] text-ink-soft">Reading the ZIP and checking every row…</p> : null}
        {vision && zipError ? (
          <p role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[12px] leading-4 text-danger">
            {zipError}
          </p>
        ) : null}
        {vision && visionReview ? <VisionReviewView review={visionReview} thumbs={thumbs} /> : null}
        {!hf && review ? (
          review.kind === "text" ? (
            <TextReviewView review={review} />
          ) : review.kind === "decision" ? (
            <DecisionReviewView review={review} label="Train" />
          ) : null
        ) : null}
        {!hf && evalFile ? (
          evalReview ? (
            <DecisionReviewView review={evalReview} label="Test" />
          ) : (
            <p className="text-[11px] text-ink-soft">Checking the test file…</p>
          )
        ) : null}

        {!hf && s3?.configured ? (
          <div className="space-y-2 rounded-md border border-border p-3">
            <span className="block text-[12px] font-medium text-ink">Save to</span>
            <Segmented
              label="Destination"
              value={dest}
              onChange={setDest}
              disabled={busy}
              options={[
                { id: "workspace", label: "Workspace" },
                { id: "s3", label: "S3 bucket" },
              ]}
            />
            {dest === "s3" ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-ink">Bucket</span>
                  <Input value={bucket} onChange={(e) => setBucket(e.target.value)} list="dataset-buckets" disabled={busy} />
                  <datalist id="dataset-buckets">
                    {s3.buckets.map((b) => (
                      <option key={b} value={b} />
                    ))}
                  </datalist>
                </label>
                <label className="block">
                  <span className="mb-1 block text-[12px] font-medium text-ink">Folder</span>
                  <Input value={prefix} onChange={(e) => setPrefix(e.target.value)} disabled={busy} />
                </label>
              </div>
            ) : null}
          </div>
        ) : null}

        {pct !== null && busy ? (
          <div role="status" className="space-y-1">
            <Progress value={pct} className="h-1.5" />
            <p className="text-[11px] text-ink-soft">
              {zipKind ? phase : pct < 100 ? `Uploading… ${pct}%` : "Validating every row and saving…"}
            </p>
          </div>
        ) : null}
        {busy && hf ? (
          <p role="status" className="text-[11px] text-ink-soft">
            Downloading and converting from Hugging Face…
          </p>
        ) : null}

        {error ? (
          <div role="alert" className="rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[12px] leading-4 text-danger">
            {error}
          </div>
        ) : null}
      </div>

      <DialogFooter>
        {busy && zipKind ? (
          <Button type="button" variant="outline" onClick={() => abortRef.current?.abort()}>
            Cancel upload
          </Button>
        ) : (
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button type="button" onClick={submit} disabled={!canSubmit}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
          {busy ? (hf ? "Importing…" : "Adding…") : hf ? "Import" : "Add dataset"}
        </Button>
      </DialogFooter>
    </>
  );
}
