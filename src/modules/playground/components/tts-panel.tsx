"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AudioLines, Download, Loader2, Volume2 } from "lucide-react";

import { DemoAudio, DemoAudioNotice } from "@/components/demo-audio";
import { Button } from "@/components/ui/button";
import { DEMO_MODE } from "@/lib/demo";
import { DEMO_SPEAK_HEARD, DEMO_SPEAK_TEXT } from "@/lib/demo/speech";
import { scoreUtterance } from "@/lib/speech-metrics";
import { cn } from "@/lib/utils";
import { useSpeechEngines } from "@/modules/playground/hooks/use-speech-engines";

const MAX_CHARS = 1000;
const SAMPLE_TEXT = "Selamat pagi, hari ini cuaca cerah dan saya akan pergi ke pasar.";

type Spoken = { wav: Uint8Array; url: string; audioSeconds: number; latencyMs: number; droppedChars: number; text: string };
type Check = { transcript: string; cer: number; asrModel: string };

/**
 * Text to speech in the Playground: pick a served voice, type up to 1000 characters, press Speak and listen. The
 * audio comes straight from the engine (16-bit mono WAV) and is not stored. When speech recognition is also served,
 * "Check with speech recognition" transcribes what was spoken and shows how far it is from the text.
 */
export function TtsPanel() {
  const { engines, loading, error: loadError, reload } = useSpeechEngines();
  const models = engines?.tts.models ?? [];
  const asrModels = engines?.asr.available ? engines.asr.models : [];
  const [model, setModel] = useState("");
  const [text, setText] = useState(DEMO_MODE ? DEMO_SPEAK_TEXT : SAMPLE_TEXT);
  const [speed, setSpeed] = useState(1);
  const [seed, setSeed] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [spoken, setSpoken] = useState<Spoken | null>(null);
  const [check, setCheck] = useState<Check | null>(null);
  const abort = useRef<AbortController | null>(null);
  const urlRef = useRef<string | null>(null);

  const activeModel = models.some((m) => m.id === model) ? model : (models[0]?.id ?? "");
  const trimmed = text.trim();
  const seedOk = seed.trim() === "" || (/^\d{1,10}$/.test(seed.trim()) && Number(seed.trim()) <= 2 ** 31 - 1);
  const tooLong = trimmed.length > MAX_CHARS;

  useEffect(
    () => () => {
      abort.current?.abort();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    },
    []
  );

  async function speak() {
    if (!activeModel || !trimmed || tooLong || !seedOk) return;
    if (DEMO_MODE) {
      // No audio is made online: show the result card with a disabled player and the one sentence pair that was measured.
      setCheck(null);
      setError(null);
      setSpoken({ wav: new Uint8Array(0), url: "", audioSeconds: 0, latencyMs: 0, droppedChars: 0, text: trimmed });
      return;
    }
    setSpeaking(true);
    setError(null);
    setCheck(null);
    const ctl = new AbortController();
    abort.current = ctl;
    try {
      const res = await fetch("/api/speech/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: activeModel, input: trimmed, speed, ...(seed.trim() ? { seed: Number(seed.trim()) } : {}) }),
        signal: ctl.signal,
      });
      if (!res.ok) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(data?.error ?? `The server answered ${res.status}.`);
        return;
      }
      const wav = new Uint8Array(await res.arrayBuffer());
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(new Blob([wav as BlobPart], { type: "audio/wav" }));
      urlRef.current = url;
      const num = (h: string) => {
        const n = Number(res.headers.get(h));
        return Number.isFinite(n) ? n : 0;
      };
      setSpoken({ wav, url, audioSeconds: num("X-Audio-Seconds"), latencyMs: num("X-Synth-Ms"), droppedChars: num("X-Dropped-Chars"), text: trimmed });
    } catch (err) {
      if ((err as { name?: string }).name !== "AbortError") setError("Network error while contacting the server.");
    } finally {
      setSpeaking(false);
    }
  }

  async function runCheck() {
    if (!spoken || asrModels.length === 0) return;
    if (DEMO_MODE) {
      setCheck({ transcript: DEMO_SPEAK_HEARD, cer: scoreUtterance(spoken.text, DEMO_SPEAK_HEARD).cer, asrModel: asrModels[0]!.id });
      return;
    }
    setChecking(true);
    setError(null);
    try {
      const asrModel = asrModels[0]!.id;
      const form = new FormData();
      form.set("file", new Blob([spoken.wav as BlobPart], { type: "audio/wav" }), "speech.wav");
      form.set("model", asrModel);
      form.set("language", "id");
      const res = await fetch("/api/speech/transcribe", { method: "POST", body: form });
      const data = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (!res.ok || typeof data?.text !== "string") {
        setError(data?.error ?? `The server answered ${res.status}.`);
        return;
      }
      setCheck({ transcript: data.text, cer: scoreUtterance(spoken.text, data.text).cer, asrModel });
    } catch {
      setError("Network error while contacting the server.");
    } finally {
      setChecking(false);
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
  if (!engines?.tts.configured) {
    return (
      <EmptyState title="Text to speech is not set up">
        Deploy a voice in{" "}
        <Link href="/deploy?tab=speech" className="text-primary underline-offset-2 hover:underline">
          Deploy → Speech
        </Link>{" "}
        to hear text read aloud here.
      </EmptyState>
    );
  }
  if (!engines.tts.available || models.length === 0) {
    return (
      <EmptyState title={engines.tts.available ? "No voice is being served" : "The text-to-speech engine is not answering"}>
        {engines.tts.error ?? "It may still be starting."} Check or deploy a voice in{" "}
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

  const busy = speaking || checking;
  return (
    <div className="mx-auto w-full max-w-2xl space-y-4 overflow-y-auto p-4">
      <label className="block">
        <span className="mb-1 block text-[11px] font-medium text-ink-soft">Voice</span>
        <select
          value={activeModel}
          onChange={(e) => setModel(e.target.value)}
          disabled={speaking}
          aria-label="Voice model"
          className="h-9 w-full rounded-md border border-border bg-background px-2 text-[13px] text-ink sm:max-w-xs"
        >
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.id}
            </option>
          ))}
        </select>
      </label>

      <div className="rounded-xl border border-border bg-surface p-4">
        <label htmlFor="tts-text" className="mb-1 flex items-baseline justify-between text-[11px] font-medium text-ink-soft">
          <span>Text to speak</span>
          <span className={cn("tabular-nums", tooLong && "text-destructive")}>
            {trimmed.length} / {MAX_CHARS}
          </span>
        </label>
        <textarea
          id="tts-text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          readOnly={DEMO_MODE}
          rows={4}
          aria-label="Text to speak"
          className="w-full resize-y rounded-md border border-border bg-background p-2.5 text-[13px] leading-5 text-ink outline-none focus:border-ring"
        />
        <p className="mt-1 text-[11px] text-ink-soft">
          {DEMO_MODE
            ? "The text is fixed in the online demo. Speak shows the result card without sound; on your server you type your own text and hear it."
            : "Indonesian. Numbers are read as words; characters the voice does not know are skipped."}
        </p>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-ink-soft">Speed · {speed.toFixed(2)}×</span>
            <input type="range" min={0.5} max={2} step={0.05} value={speed} onChange={(e) => setSpeed(Math.round(Number(e.target.value) * 100) / 100)} aria-label="Speed" className="w-full accent-primary" />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] font-medium text-ink-soft">Seed (optional)</span>
            <input
              type="text"
              inputMode="numeric"
              value={seed}
              onChange={(e) => setSeed(e.target.value)}
              placeholder="0"
              aria-label="Seed"
              className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-[12px] text-ink outline-none focus:border-ring"
            />
            {!seedOk ? <span className="mt-0.5 block text-[11px] text-destructive">A whole number from 0 up.</span> : null}
          </label>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button size="sm" variant="default" disabled={busy || !trimmed || tooLong || !seedOk} onClick={() => void speak()}>
            {speaking ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Volume2 className="size-3.5" aria-hidden />}
            Speak
          </Button>
          <span className="text-[11px] text-ink-soft">The text is not stored.</span>
        </div>
      </div>

      {error ? (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[12px] text-destructive">
          {error}
        </div>
      ) : null}

      {spoken ? (
        <div className="rounded-xl border border-border bg-surface p-4">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-ink">Audio</span>
            {DEMO_MODE ? null : (
              <a
                href={spoken.url}
                download="speech.wav"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-border bg-background px-2 text-[12px] text-ink hover:bg-surface-2"
              >
                <Download className="size-3.5" aria-hidden /> Download
              </a>
            )}
          </div>
          {DEMO_MODE ? (
            <div className="space-y-1.5">
              <DemoAudio label="Spoken audio" />
              <DemoAudioNotice />
            </div>
          ) : (
            <audio controls src={spoken.url} className="w-full" aria-label="Spoken audio" />
          )}
          {DEMO_MODE ? null : (
            <p className="mt-1.5 text-[11px] tabular-nums text-ink-soft">
              Took {(spoken.latencyMs / 1000).toFixed(1)} s for {spoken.audioSeconds.toFixed(1)} s of audio (RTF{" "}
              {spoken.audioSeconds > 0 ? (spoken.latencyMs / 1000 / spoken.audioSeconds).toFixed(2) : "—"})
            </p>
          )}
          {spoken.droppedChars > 0 ? (
            <p role="status" className="mt-1.5 rounded-md border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-[11px] text-ink">
              {spoken.droppedChars} {spoken.droppedChars === 1 ? "character was" : "characters were"} skipped because this voice cannot say {spoken.droppedChars === 1 ? "it" : "them"}.
            </p>
          ) : null}

          {asrModels.length > 0 ? (
            <div className="mt-3 border-t border-border pt-3">
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void runCheck()}>
                {checking ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <AudioLines className="size-3.5" aria-hidden />}
                Check with speech recognition
              </Button>
              {check ? (
                <div className="mt-2 space-y-1 text-[12px]">
                  <p className="text-ink-soft">
                    <span className="font-medium text-ink">Heard:</span> {check.transcript || "(nothing)"}
                  </p>
                  <p className="tabular-nums text-ink-soft">
                    Character error rate <strong className="text-ink">{(check.cer * 100).toFixed(1)}%</strong> against your text, heard by <span className="font-mono">{check.asrModel}</span>. Lower is clearer. It
                    does not say how natural the voice sounds, and numbers are spoken as words but scored as written.
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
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
