"use client";

import { useMemo, useState } from "react";
import { Copy, Loader2, ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { copyText } from "@/lib/copy-text";
import { buildInstallCommands, type InstallCommands, type InstallMethod, type InstallModel } from "@/lib/edge-install";
import type { EdgeMachinePublic } from "@/lib/edge-machine-store";
import { peregrineVersionFromImage } from "@/lib/engine-deployer-types";
import { cn } from "@/lib/utils";
import { FineTuneExportPicker, HfGgufPicker, type ExportSelection, type HfSelection } from "@/modules/serve/components/model-pickers";

type Kind = "hf" | "export";
type Link = { url: string; expiresAt: number };

const fieldCls = "h-8 w-full rounded-md border border-border bg-background px-2 tabular-nums text-[12px] text-ink outline-none focus:border-ring";

function CommandBlock({ title, text, hint }: { title: string; text: string; hint?: string }) {
  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-ink-soft">{title}</p>
        <Button
          variant="ghost"
          size="xs"
          aria-label={`Copy ${title.toLowerCase()}`}
          onClick={async () => {
            if (await copyText(text)) toast.success("Copied");
            else toast.error("Could not copy: select the text and copy it by hand");
          }}
        >
          <Copy className="size-3" aria-hidden />
          Copy
        </Button>
      </div>
      <pre className="max-h-48 overflow-auto rounded-md border border-border bg-surface-2/60 p-2.5 font-mono text-[11px] leading-5 whitespace-pre text-ink" tabIndex={0}>
        {text}
      </pre>
      {hint ? <p className="mt-1 text-[11px] text-ink-faint">{hint}</p> : null}
    </div>
  );
}

type Props = { open: boolean; onOpenChange: (open: boolean) => void; machine: EdgeMachinePublic; peregrineImage: string | null };

/**
 * The commands to put a model on another machine and run it with Peregrine: the binary or the Docker image, for a
 * Hugging Face GGUF or a fine-tune export. An export is fetched through a one-hour signed link made here.
 */
export function EdgeInstallDialog({ open, onOpenChange, machine, peregrineImage }: Props) {
  const [kind, setKind] = useState<Kind>("hf");
  const [method, setMethod] = useState<InstallMethod>("binary");
  const [threads, setThreads] = useState(4);
  const [port, setPort] = useState(8201);
  const [hf, setHf] = useState<HfSelection | null>(null);
  const [ft, setFt] = useState<ExportSelection | null>(null);
  const [link, setLink] = useState<(Link & { forKey: string }) | null>(null);
  const [signing, setSigning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const version = peregrineVersionFromImage(peregrineImage);
  const ftKey = ft ? `${ft.jobId}:${ft.quant}` : "";
  // The link is for the export picked when it was made; its expiry time is shown beside it (a link past it answers 401).
  const activeLink = link && link.forKey === ftKey ? link : null;

  const built = useMemo((): { cmds: InstallCommands } | { problem: string } | null => {
    let model: InstallModel | null = null;
    if (kind === "hf") {
      if (hf) model = { kind: "hf", repo: hf.repo, file: hf.file };
    } else if (ft && activeLink) {
      const u = new URL(activeLink.url);
      model = { kind: "export", url: activeLink.url, tag: u.searchParams.get("tag") ?? "", quant: ft.quant };
    }
    if (!model) return null;
    try {
      return { cmds: buildInstallCommands({ model, method, threads, port, version }) };
    } catch (err) {
      return { problem: err instanceof Error ? err.message : "Could not build the command" };
    }
  }, [kind, hf, ft, activeLink, method, threads, port, version]);

  async function makeLink() {
    if (!ft) return;
    setSigning(true);
    setError(null);
    try {
      const res = await fetch("/api/edge/artifacts/sign", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fineTuneJobId: ft.jobId, quant: ft.quant }),
      });
      const data = (await res.json().catch(() => null)) as { url?: string; expiresAt?: number; error?: string } | null;
      if (!res.ok || !data?.url || !data.expiresAt) {
        setError(data?.error ?? `Could not create the download link (${res.status})`);
        return;
      }
      setLink({ url: data.url, expiresAt: data.expiresAt, forKey: ftKey });
    } catch {
      setError("Network error while creating the link.");
    } finally {
      setSigning(false);
    }
  }

  let host = "<host>";
  try {
    host = new URL(machine.url).hostname;
  } catch {
    /* keep the placeholder */
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Install a model on {machine.name}</DialogTitle>
          <DialogDescription>
            Peregrine has no remote control, so run these commands on that machine. They install Peregrine (or pull its Docker image) and serve the model on port {port}.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[calc(100dvh-14rem)] space-y-3.5 overflow-y-auto pr-1 text-[12px]">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2">
              <p className="mb-1 text-[11px] font-medium text-ink-soft">Install with</p>
              <div role="radiogroup" aria-label="Install with" className="flex gap-1 rounded-lg border border-border bg-surface-2 p-1">
                {(["binary", "docker"] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={method === m}
                    onClick={() => setMethod(m)}
                    className={cn("flex-1 rounded-md px-2 py-1 text-[12px] font-medium", method === m ? "bg-surface text-primary shadow-sm" : "text-ink-soft hover:text-ink")}
                  >
                    {m === "binary" ? "Program (Linux / macOS)" : "Docker"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="inst-threads" className="mb-1 block text-[11px] font-medium text-ink-soft" title="Worker threads: set it to the cores you want Peregrine to use">
                CPU threads
              </label>
              <input id="inst-threads" type="number" min={1} max={256} value={threads} onChange={(e) => setThreads(Number(e.target.value))} className={fieldCls} />
            </div>
            <div>
              <label htmlFor="inst-port" className="mb-1 block text-[11px] font-medium text-ink-soft">
                Port
              </label>
              <input id="inst-port" type="number" min={1} max={65535} value={port} onChange={(e) => setPort(Number(e.target.value))} className={fieldCls} />
            </div>
          </div>

          <div>
            <p className="mb-1 text-[11px] font-medium text-ink-soft">Model</p>
            <div role="radiogroup" aria-label="Model source" className="mb-2 flex gap-1 rounded-lg border border-border bg-surface-2 p-1">
              {(["hf", "export"] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  role="radio"
                  aria-checked={kind === k}
                  onClick={() => setKind(k)}
                  className={cn("flex-1 rounded-md px-2 py-1 text-[12px] font-medium", kind === k ? "bg-surface text-primary shadow-sm" : "text-ink-soft hover:text-ink")}
                >
                  {k === "hf" ? "Hugging Face GGUF" : "Fine-tune export"}
                </button>
              ))}
            </div>
            {kind === "hf" ? <HfGgufPicker onChange={setHf} /> : <FineTuneExportPicker onChange={setFt} />}
            {kind === "export" && ft ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <Button size="sm" variant="outline" disabled={signing} onClick={() => void makeLink()}>
                  {signing ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                  {activeLink ? "Create a new download link" : "Create download link"}
                </Button>
                <span className="text-[11px] text-ink-faint">
                  {activeLink ? `Valid until ${new Date(activeLink.expiresAt).toLocaleTimeString()} (one hour). Anyone who has the link can download this file until then.` : "The file is downloaded through a one-hour link; the machine needs no login."}
                </span>
              </div>
            ) : null}
            {error ? <p className="mt-2 rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-destructive">{error}</p> : null}
          </div>

          {built && "problem" in built ? <p className="rounded-lg border border-destructive/40 bg-destructive/10 p-2 text-destructive">{built.problem}</p> : null}
          {built && "cmds" in built ? (
            <div className="space-y-3">
              <CommandBlock title="Install and start" text={built.cmds.commands} />
              <CommandBlock title="Check that it is up" text={built.cmds.verify.replace("<host>", host)} />
              <CommandBlock title="Measure it on that machine" text={built.cmds.bench} hint="Paste the JSON it prints with “Paste result from another machine” to compare it with the other results." />
              <p className="flex items-start gap-1.5 rounded-md bg-warning-soft px-2.5 py-1.5 text-[11px] leading-4 text-warning">
                <ShieldAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                <span>{built.cmds.warning}</span>
              </p>
              <p className="text-[11px] text-ink-faint">Peregrine version {built.cmds.version}.</p>
            </div>
          ) : (
            <p className="rounded-lg border border-dashed border-border px-3 py-4 text-center text-ink-soft">
              {kind === "hf" ? "Pick a model to see the commands." : ft ? "Create the download link to see the commands." : "Pick a fine-tune to see the commands."}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
