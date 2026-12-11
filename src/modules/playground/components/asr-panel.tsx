"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { AudioLines, Copy, Loader2, Mic, Square, Upload } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { DEMO_MODE } from "@/lib/demo";
import { MicError, micSupported, normalizeClip, recordMic, type MicRecording } from "@/lib/audio-browser";
import { cn } from "@/lib/utils";
import { useSpeechEngines } from "@/modules/playground/hooks/use-speech-engines";

const ASR_RATE = 16_000;
/** A recording stops by itself here; the server accepts up to SPEECH_MAX_SECONDS (600 by default). */
const MAX_RECORD_SECONDS = 300;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const LANGUAGES = [
  { id: "id", label: "Indonesian (id)" },
  { id: "en", label: "English (en)" },
  { id: "auto", label: "Auto-detect" },
];

type Clip = { wav: Uint8Array; url: string; durationSec: number; label: string };
type Result = { text: string; audioSeconds: number; latencyMs: number; rtf: number; demo?: boolean };

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/**
 * Speech recognition in the Playground: pick a served Whisper model, record or upload audio, get the text. The
 * browser converts any audio to 16 kHz mono WAV first (what the server accepts) and plays back exactly what is
 * sent. Nothing is kept on the server.
 */
export function AsrPanel() {
  const { engines, loading, error: loadError, reload } = useSpeechEngines();
  const models = engines?.asr.models ?? [];
  const [model, setModel] = useState("");
  const [language, setLanguage] = useState("id");
  const [clip, setClip] = useState<Clip | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [recording, setRecording] = useState<{ seconds: number } | null>(null);
  const [transcribing, setTranscribing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const recorder = useRef<MicRecording | null>(null);
  const abort = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  // The model in use: the one picked, else the first the engine serves.
  const activeModel = models.some((m) => m.id === model) ? model : (models[0]?.id ?? "");

  // Release the microphone, the in-flight request and the audio URL when the panel goes away.
  const urlRef = useRef<string | null>(null);
  useEffect(
    () => () => {
      recorder.current?.cancel();
      abort.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    []
  );

  const setNewClip = useCallback((wav: Uint8Array, durationSec: number, label: string) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    const url = URL.createObjectURL(new Blob([wav as BlobPart], { type: "audio/wav" }));
    urlRef.current = url;
    setClip({ wav, url, durationSec, label });
    setResult(null);
  }, []);

  async function prepare(bytes: Uint8Array, label: string) {
    setPreparing(true);
    setError(null);
    try {
      const out = await normalizeClip(bytes, ASR_RATE);
      if (out.durationSec < 0.3) throw new Error("The audio is shorter than 0.3 s.");
      setNewClip(out.wav, out.durationSec, label);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "This audio could not be read. Try another file or format.");
    } finally {
      setPreparing(false);
    }
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (file.size > MAX_UPLOAD_BYTES * 4) {
      setError(`That file is ${Math.round(file.size / 1024 / 1024)} MB. Upload a shorter recording.`);
      return;
    }
    await prepare(new Uint8Array(await file.arrayBuffer()), file.name);
    if (fileInput.current) fileInput.current.value = "";
  }

  async function startRecording() {
    setError(null);
    try {
      recorder.current = await recordMic({
        maxSeconds: MAX_RECORD_SECONDS,
        onTick: (s) => setRecording({ seconds: s }),
        onAutoStop: () => void finishRecording(),
      });
      setRecording({ seconds: 0 });
    } catch (err) {
      setError(err instanceof MicError ? err.message : "The microphone could not be opened.");
    }
  }

  async function finishRecording() {
    const rec = recorder.current;
    if (!rec) return;
    recorder.current = null;
    setRecording(null);
    try {
      const bytes = await rec.stop();
      if (bytes.length === 0) throw new Error("Nothing was recorded.");
      await prepare(bytes, "Recording");
    } catch (err) {
      setError(err instanceof Error ? err.message : "The recording could not be read.");
    }
  }

  async function run() {
    if (!clip || !activeModel) return;
    setTranscribing(true);
    setError(null);
    setResult(null);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const form = new FormData();
      form.set("file", new Blob([clip.wav as BlobPart], { type: "audio/wav" }), "audio.wav");
      form.set("model", activeModel);
      form.set("language", language);
      const res = await fetch("/api/speech/transcribe", { method: "POST", body: form, signal: ctl.signal });
      const data = (await res.json().catch(() => null)) as (Result & { error?: string }) | null;
      if (!res.ok || !data || typeof data.text !== "string") {
        setError(data?.error ?? `The server answered ${res.status}.`);
        return;
      }
      setResult(data);
    } catch (err) {
      if ((err as { name?: string }).name !== "AbortError") setError("Network error while contacting the server.");
    } finally {
      setTranscribing(false);
    }
  }

  // Demo only: no microphone and no upload. One click asks the server for its fixed sample transcript.
  async function runDemoSample() {
    setTranscribing(true);
    setError(null);
    setResult(null);
    try {
      const res = await fetch("/api/speech/transcribe", { method: "POST", body: new FormData() });
      const data = (await res.json().catch(() => null)) as (Result & { error?: string }) | null;
      if (!res.ok || !data || typeof data.text !== "string") {
        setError(data?.error ?? `The server answered ${res.status}.`);
        return;
      }
      setResult(data);
    } catch {
      setError("Network error while contacting the server.");
    } finally {
      setTranscribing(false);
    }
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.text);
      toast.success("Transcript copied");
    } catch {
      toast.error("Could not copy. Select the text and copy it.");
    }
  }

  if (loading && !engines) {
    return (
      <div role="status" className="flex flex-1 items-center justify-center gap-2 text-[13px] text-ink-soft">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Loading speech engines…
      </div>
    );
  }
  if (loadError && !engines) {
    return (
      <div className="m-auto max-w-md space-y-2 text-center text-[13px] text-ink-soft">
        <p>{loadError}</p>
        <Button size="sm" variant="outline" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    );
  }
  if (!engines?.asr.configured) {
    return (
      <EmptyState title="Speech recognition is not set up">
        Deploy a Whisper model in{" "}
        <Link href="/deploy?tab=speech" className="text-primary underline-offset-2 hover:underline">
          Deploy → Speech
        </Link>{" "}
        to transcribe audio here.
      </EmptyState>
    );
  }
  if (!engines.asr.available || models.length === 0) {
    return (
      <EmptyState title={engines.asr.available ? "No speech model is being served" : "The speech engine is not answering"}>
        {engines.asr.error ?? "It may still be starting."} Check or deploy a model in{" "}
        <Link href="/deploy?tab=speech" className="text-primary underline-offset-2 hover:underline">
          Deploy → Speech
        </Link>
        .
        <div className="mt-2">
          <Button size="sm" variant="outline" onClick={() => void reload()}>
            Check again
          </Button>
        </div>
      </EmptyState>
    );
  }

  const busy = preparing || transcribing || recording !== null;
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 overflow-y-auto p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-ink-soft">Model</span>
          <select
            value={activeModel}
            onChange={(e) => setModel(e.target.value)}
            disabled={transcribing}
            aria-label="Speech model"
            className="h-9 w-full rounded-md border border-border bg-background px-2 text-[13px] text-ink"
          >
            {models.map((m) => (
              <option key={m.id} value={m.id}>
                {m.id}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[11px] font-medium text-ink-soft">Spoken language</span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            disabled={transcribing}
            aria-label="Spoken language"
            className="h-9 w-full rounded-md border border-border bg-background px-2 text-[13px] text-ink"
          >
            {LANGUAGES.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="rounded-xl border border-border bg-surface p-4">
        {DEMO_MODE ? (
          <div className="space-y-2">
            <p className="text-[12px] text-ink-soft">
              Recording and uploading are off in the online demo, and no audio is sent anywhere. Try a built-in sample clip to see what a result looks like;
              on your own server you record or upload audio here and hear it played back.
            </p>
            <Button size="sm" variant="default" disabled={transcribing} onClick={() => void runDemoSample()}>
              {transcribing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <AudioLines className="size-3.5" aria-hidden />}
              Try a sample clip
            </Button>
          </div>
        ) : null}
        <div className={cn("flex flex-wrap items-center gap-2", DEMO_MODE && "hidden")}>
          {recording ? (
            <Button size="sm" variant="default" onClick={() => void finishRecording()}>
              <Square className="size-3.5" aria-hidden /> Stop · {clock(recording.seconds)}
            </Button>
          ) : micSupported() ? (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void startRecording()}>
              <Mic className="size-3.5" aria-hidden /> Record
            </Button>
          ) : null}
          <Button size="sm" variant="outline" disabled={busy} onClick={() => fileInput.current?.click()}>
            <Upload className="size-3.5" aria-hidden /> Upload file
          </Button>
          <input ref={fileInput} type="file" accept="audio/*" className="hidden" aria-label="Audio file" onChange={(e) => void onFile(e.target.files?.[0])} />
          {preparing ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-ink-soft">
              <Loader2 className="size-3.5 animate-spin" aria-hidden /> Preparing audio…
            </span>
          ) : null}
        </div>
        {!DEMO_MODE && !micSupported() ? <p className="mt-2 text-[11px] text-ink-soft">This browser cannot record; upload a file instead.</p> : null}
        {!DEMO_MODE ? (
          <p className="mt-2 text-[11px] text-ink-soft">
            Recordings stop after {MAX_RECORD_SECONDS / 60} minutes. Any audio format your browser can play works; it is converted to 16 kHz mono WAV here
            before it is sent. Audio is not stored.
          </p>
        ) : null}

        {clip ? (
          <div className="mt-3 space-y-1.5">
            <p className="text-[12px] text-ink-soft">
              {clip.label} · {clip.durationSec.toFixed(1)} s (this is what will be sent)
            </p>
            <audio controls src={clip.url} className="w-full" aria-label="Audio to transcribe" />
          </div>
        ) : null}

        <div className={cn("mt-3", DEMO_MODE && "hidden")}>
          <Button size="sm" variant="default" disabled={!clip || busy} onClick={() => void run()}>
            {transcribing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <AudioLines className="size-3.5" aria-hidden />}
            Transcribe
          </Button>
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
          {error}
        </div>
      ) : null}

      {result ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink">{result.demo ? "Transcript (demo sample)" : "Transcript"}</span>
            <Button size="sm" variant="outline" onClick={() => void copy()}>
              <Copy className="size-3.5" aria-hidden /> Copy
            </Button>
          </div>
          <textarea
            readOnly
            value={result.text}
            rows={Math.min(12, Math.max(3, Math.ceil(result.text.length / 70)))}
            aria-label="Transcript"
            placeholder="(no speech found)"
            className={cn("w-full resize-y rounded-md border border-border bg-background p-2.5 text-[13px] leading-5 text-ink outline-none", !result.text && "text-ink-soft")}
          />
          <p className="mt-1.5 text-[11px] tabular-nums text-ink-soft">
            {result.audioSeconds.toFixed(1)} s audio · {(result.latencyMs / 1000).toFixed(1)} s · RTF {result.rtf.toFixed(2)}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function EmptyState({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="m-auto max-w-md space-y-1.5 px-4 text-center text-[13px] text-ink-soft">
      <p className="text-sm font-medium text-ink">{title}</p>
      <div>{children}</div>
    </div>
  );
}
