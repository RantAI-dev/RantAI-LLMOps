"use client";

import { useEffect, useState } from "react";

import { DemoAudio } from "@/components/demo-audio";
import { DEMO_MODE } from "@/lib/demo";
import type { TtsSample } from "@/lib/finetune-artifacts";

const sampleUrl = (jobId: string, name: string) => `/api/finetune/${encodeURIComponent(jobId)}/artifacts/${encodeURIComponent(name)}`;

/**
 * The before and after audio samples a text-to-speech fine-tune saves, so a person can hear what the training
 * changed. Nothing is loaded until a player is pressed; the list itself is one small request.
 */
export function TtsSamples({ jobId }: { jobId: string }) {
  const [samples, setSamples] = useState<TtsSample[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/finetune/${encodeURIComponent(jobId)}/artifacts`, { cache: "no-store" })
      .then((r) => r.json() as Promise<{ samples?: TtsSample[] }>)
      .then((d) => !cancelled && setSamples(d.samples ?? []))
      .catch(() => !cancelled && setSamples([]));
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  if (samples === null) return null;
  const before = samples.find((s) => s.stage === "before");
  const after = samples.find((s) => s.stage === "after");
  return (
    <div className="mt-2 rounded-md border border-hairline-2 bg-background p-2.5">
      {!before && !after ? (
        <p className="text-[12px] text-ink-soft">No audio samples were saved by this run.</p>
      ) : (
        <>
          <p className="mb-1.5 text-[11px] text-ink-soft">The same sentence, before and after training</p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {[
              { label: "Before", sample: before },
              { label: "After", sample: after },
            ].map(({ label, sample }) => (
              <div key={label}>
                <p className="mb-1 text-[11px] font-medium text-ink">{label}</p>
                {sample && DEMO_MODE ? (
                  <DemoAudio label={`${label} training sample`} />
                ) : sample ? (
                  <audio controls preload="none" src={sampleUrl(jobId, sample.name)} aria-label={`${label} training sample`} className="h-9 w-full" />
                ) : (
                  <p className="text-[11px] text-ink-faint">Not saved.</p>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
