import { Play } from "lucide-react";

import { cn } from "@/lib/utils";

export const DEMO_AUDIO_NOTE = "Audio playback is off in the online demo. On your server you hear the clip here.";

/** Stands in for an <audio> player in the online demo: there are no audio files behind the rows, so it is disabled. */
export function DemoAudio({ label, className }: { label: string; className?: string }) {
  return (
    <div
      role="group"
      aria-label={`${label} (audio off in the demo)`}
      title={DEMO_AUDIO_NOTE}
      className={cn("inline-flex h-8 items-center gap-2 rounded-full border border-border bg-surface-2 px-3 text-[11px] text-ink-soft", className)}
    >
      <button type="button" disabled aria-label="Play (off in the demo)" className="inline-flex size-5 items-center justify-center rounded-full bg-background text-ink-soft opacity-60">
        <Play className="size-3" aria-hidden />
      </button>
      <span>Audio off in the demo</span>
    </div>
  );
}

/** One line to put once above a list of clips. */
export function DemoAudioNotice({ className }: { className?: string }) {
  return (
    <p role="note" className={cn("rounded-md border border-border bg-surface-2 px-2.5 py-1.5 text-[11px] text-ink-soft", className)}>
      {DEMO_AUDIO_NOTE}
    </p>
  );
}
