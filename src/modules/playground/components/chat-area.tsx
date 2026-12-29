"use client";

import { Bot, Download, FileSearch, Loader2, Send, Square, User } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { textOf } from "@/lib/chat-content";
import { DocumentButton, PendingDocuments, useDocumentAttachments } from "@/modules/playground/components/document-attach";
import { AttachButton, AttachmentThumbs, useImageAttachments } from "@/modules/playground/components/image-attach";
import { MessageActions } from "@/modules/playground/components/message-actions";
import { parseMarkdown } from "@/modules/playground/lib/markdown-ast";
import { MessageContentView } from "@/modules/playground/components/message-content-view";
import { EnginePicker } from "@/modules/playground/components/engine-picker";
import { ModelPicker } from "@/modules/playground/components/model-picker";
import { VllmModelPicker } from "@/modules/playground/components/vllm-model-picker";
import { clearPrompt, peekPrompt } from "@/modules/prompts/lib/handoff";
import { fitDocuments } from "@/modules/playground/lib/document-prep";
import { buildUserContent, capHistoryImages, contextOf, visionOf } from "@/modules/playground/lib/image-prep";
import { parseChatMetrics, parseChatSseError, parseChatSseLine } from "@/modules/playground/lib/sse";
import type { ChatMessage, ChatMetrics } from "@/modules/playground/types";
import { DEFAULT_CHAT_SELECTION, type ChatSelection } from "@/modules/playground/lib/chat-selection";
import { useEngines, type EngineInfo } from "@/modules/serve/hooks/use-engines";
import { downloadBlob, slug, stamp } from "@/lib/download-blob";
import { sessionTitle } from "@/modules/playground/lib/storage";
import { cn } from "@/lib/utils";

type SetMessages = (updater: (prev: ChatMessage[]) => ChatMessage[]) => void;

export function ChatArea({
  messages,
  setMessages,
  presetModel = "",
  presetEngine = "",
  onPresetApplied,
  initialSelection = DEFAULT_CHAT_SELECTION,
  onSelectionChange,
  onInspectSession,
  title,
}: {
  messages: ChatMessage[];
  setMessages: SetMessages;
  /** A model id to preselect (from `/playground?model=`), owned by the parent. */
  presetModel?: string;
  /** The engine serving `presetModel` (from `/playground?engine=`); Ollama when empty. */
  presetEngine?: string;
  onPresetApplied?: () => void;
  /** The engine + model to start with (the last pick, so a new chat doesn't fall back to the default model). */
  initialSelection?: ChatSelection;
  /** Told about every engine / model pick, so the parent can hand it to the next chat. */
  onSelectionChange?: (update: Partial<ChatSelection>) => void;
  /** Opens the Session Inspector drawer for the active session. */
  onInspectSession?: () => void;
  /** The chat's title, used to name the exported Word file; falls back to the first message. */
  title?: string;
}) {
  const [input, setInput] = useState("");
  const [model, setModelState] = useState(initialSelection.model);
  // Which engine serves this chat. Ollama by default; the picker only appears
  // when a second engine (vLLM, SGLang) is configured.
  const [engine, setEngineState] = useState<EngineInfo | null>(initialSelection.engine);
  const isOllama = !engine || engine.id === "ollama";
  // vLLM serves a base + its LoRA adapters (base / ask / learn / practice); the
  // client picks one per request via `model`. Default to the grounded `ask`
  // adapter (the base is a raw reasoning model that rambles). `effectiveVllmModel`
  // snaps to a served name so we never send one vLLM doesn't have.
  const [vllmModel, setVllmModelState] = useState(initialSelection.vllmModel);
  function setModel(m: string) {
    setModelState(m);
    onSelectionChange?.({ model: m });
  }
  function setEngine(e: EngineInfo | null) {
    setEngineState(e);
    onSelectionChange?.({ engine: e });
  }
  function setVllmModel(m: string) {
    setVllmModelState(m);
    onSelectionChange?.({ vllmModel: m });
  }
  const vllmModels = engine?.models ?? [];
  const effectiveVllmModel = vllmModels.some((m) => m.id === vllmModel)
    ? vllmModel
    : (vllmModels.find((m) => m.id === "ask")?.id ?? vllmModels[0]?.id ?? vllmModel);
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Image input. Attaching is off only when the model is KNOWN not to read images (Ollama reports
  // capabilities); vLLM / SGLang give no flag, so there the engine decides.
  const { engines: liveEngines } = useEngines();
  const selectedModel = isOllama ? model : effectiveVllmModel;
  const noVision = selectedModel ? visionOf(liveEngines, engine?.id ?? "ollama", selectedModel) === false : false;
  const attach = useImageAttachments({ disabled: isStreaming || noVision, onError: setError });
  // Documents are text, so a text-only model takes them too.
  const docsAttach = useDocumentAttachments({ disabled: isStreaming, onError: setError });
  const abortRef = useRef<AbortController | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // Keep the view pinned to the newest tokens only while the user is at (or near)
  // the bottom. Once they scroll up to read earlier text, stop auto-following so a
  // streaming reply doesn't yank them back down. Starts true (fresh view).
  const stickToBottomRef = useRef(true);

  function handleScroll() {
    const el = scrollRef.current;
    if (!el) return;
    stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  }

  useEffect(() => {
    if (stickToBottomRef.current) {
      scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
    }
  }, [messages]);

  // Abort any in-flight stream when this session's ChatArea unmounts (it's keyed
  // by session id, so switching sessions unmounts it). Without this, the read
  // loop keeps calling setMessages after unmount and leaks tokens into whatever
  // session becomes active. The catch treats AbortError as a clean stop.
  useEffect(() => () => abortRef.current?.abort(), []);

  // Prefill the input from a prompt handed off by the Prompt Registry ("Use in
  // Playground"). Consume it once, deferred to dodge the cascading-render lint;
  // clear only after applying so a StrictMode double-mount can't drop it.
  useEffect(() => {
    const handoff = peekPrompt();
    if (!handoff) return;
    const timer = setTimeout(() => {
      setInput(handoff);
      clearPrompt();
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // Apply a model preselected by the parent (from `/playground?model=`). Held in the
  // parent so a session-switch remount here doesn't drop it; we consume it once
  // (deferred to dodge the cascading-render lint) and tell the parent to clear it.
  useEffect(() => {
    if (!presetModel) return;
    if (presetEngine && presetEngine !== "ollama") {
      // Another engine: wait until the engine list has it, then pick it and its served model.
      const info = liveEngines.find((e) => e.id === presetEngine);
      if (!info) return;
      const t = setTimeout(() => {
        setEngineState(info);
        setVllmModelState(presetModel);
        onSelectionChange?.({ engine: info, vllmModel: presetModel });
        onPresetApplied?.();
      }, 0);
      return () => clearTimeout(t);
    }
    const t = setTimeout(() => {
      setModelState(presetModel);
      onSelectionChange?.({ model: presetModel });
      onPresetApplied?.();
    }, 0);
    return () => clearTimeout(t);
  }, [presetModel, presetEngine, liveEngines, onPresetApplied, onSelectionChange]);

  // Drop or paste: pictures go to the image flow, every other file to the document flow.
  function routeFiles(files: File[]) {
    const images = files.filter((f) => f.type.startsWith("image/"));
    const others = files.filter((f) => !f.type.startsWith("image/"));
    if (images.length > 0) void attach.addFiles(images);
    if (others.length > 0) void docsAttach.addFiles(others);
  }
  function handleDrop(e: DragEvent) {
    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;
    e.preventDefault();
    routeFiles(files);
  }
  function handlePaste(e: ClipboardEvent) {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length === 0) return; // plain text paste: leave it to the textarea
    e.preventDefault();
    routeFiles(files);
  }

  async function send() {
    const text = input.trim();
    const busy = attach.uploading || docsAttach.reading;
    if ((!text && attach.refs.length === 0 && docsAttach.docs.length === 0) || busy || isStreaming) return;

    setError(null);
    stickToBottomRef.current = true; // sending always jumps to the newest message
    // Text only stays a plain string; with images it carries stored references, never the pixels; with
    // documents it carries their extracted text.
    const userContent = buildUserContent(text, attach.refs, docsAttach.docs);
    // Fit the documents into the model's context: what is cut is said in the chat (sentChars), never silently.
    const ctx = contextOf(liveEngines, engine?.id ?? "ollama", selectedModel);
    const fit = fitDocuments([...messages, { role: "user", content: userContent }], ctx);
    let stored = userContent;
    if (Array.isArray(userContent) && fit.lastSent.length > 0) {
      let n = 0;
      stored = userContent.map((p) =>
        p.type === "document" ? { ...p, document: { ...p.document, sentChars: fit.lastSent[n++] } } : p,
      );
    }
    const history: ChatMessage[] = [...messages, { role: "user", content: stored }];
    setMessages(() => [...history, { role: "assistant", content: "" }]);
    setInput("");
    attach.clear();
    docsAttach.clear();
    setIsStreaming(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: capHistoryImages(fit.messages),
          ...(fit.maxTokens ? { max_tokens: fit.maxTokens } : {}),
          // Ollama: the picked model (or its hot default). vLLM: the picked
          // served name / adapter (`ask` by default).
          model: isOllama ? model || undefined : effectiveVllmModel || undefined,
          engine: engine?.id,
        }),
        signal: controller.signal,
      });

      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(data.error || `Request failed (${res.status})`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      // Process one SSE line. An `error` frame throws so the catch below surfaces
      // it and drops the empty assistant bubble — a mid-stream failure must not be
      // mistaken for a normal completion.
      const handleLine = (line: string) => {
        const streamErr = parseChatSseError(line);
        if (streamErr) throw new Error(streamErr);
        const delta = parseChatSseLine(line);
        if (delta) {
          setMessages((prev) => appendDelta(prev, delta));
          return;
        }
        const metrics = parseChatMetrics(line);
        if (metrics) {
          const enriched: ChatMetrics = {
            ...metrics,
            engine: engine?.id ?? "ollama",
            model: selectedModel || undefined,
          };
          setMessages((prev) => attachMetrics(prev, enriched));
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) handleLine(line);
      }
      // Flush a final frame that arrived without a trailing newline (notably the
      // `rantai_metrics` frame) — otherwise the leftover buffer is lost.
      if (buffer.trim()) handleLine(buffer);
    } catch (err) {
      if ((err as Error).name === "AbortError") return; // user stopped — keep partial
      setError((err as Error).message);
      setMessages((prev) =>
        prev.length && prev[prev.length - 1]?.role === "assistant" && !textOf(prev[prev.length - 1]?.content)
          ? prev.slice(0, -1)
          : prev
      );
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  }

  function stop() {
    abortRef.current?.abort();
  }

  const [exporting, setExporting] = useState(false);
  async function exportChat() {
    if (exporting) return;
    setExporting(true);
    try {
      const { chatDocument, toDocxBlob } = await import("@/modules/playground/lib/export-docx");
      const now = new Date();
      const firstUser = messages.find((m) => m.role === "user");
      const heading = (title && title !== "New chat" ? title : "") || (firstUser ? sessionTitle(firstUser.content) : "") || "Chat";
      downloadBlob(await toDocxBlob(await chatDocument(heading, messages, { created: now, parse: parseMarkdown })), `chat-${slug(heading)}-${stamp(now)}.docx`);
    } catch (err) {
      console.error("[export] chat export failed:", err);
      setError("Could not export the chat.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-2 px-4 py-2.5">
        {isOllama ? (
          <ModelPicker value={model} onChange={setModel} />
        ) : (
          // vLLM / SGLang: pick the base or one of its LoRA adapters (defaults to `ask`).
          <VllmModelPicker value={effectiveVllmModel} onChange={setVllmModel} models={vllmModels} />
        )}
        <EnginePicker value={engine?.id ?? "ollama"} onChange={setEngine} />
        <div className="ml-auto flex items-center gap-1">
          {onInspectSession ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onInspectSession}
              aria-label="Inspect session transcript and metrics"
            >
              <FileSearch aria-hidden />
              Inspect
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void exportChat()}
            disabled={messages.length === 0 || isStreaming || exporting}
            aria-label="Export chat as Word (.docx)"
          >
            {exporting ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
            Export chat
          </Button>
        </div>
      </div>

      <div ref={scrollRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto px-4">
        <div className="mx-auto w-full max-w-3xl space-y-5 py-4">
          {messages.length === 0 ? (
            <div className="flex min-h-[55vh] flex-col items-center justify-center gap-3 text-center">
              <span className="text-4xl" aria-hidden>🦥</span>
              <p className="text-xl font-semibold text-primary">Good to see you</p>
            </div>
          ) : (
            messages.map((m, i) => (
              <div key={i} className={cn("flex gap-3", m.role === "user" ? "justify-end" : "justify-start")}>
                {m.role === "assistant" ? (
                  <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
                    <Bot className="size-4" aria-hidden />
                  </div>
                ) : null}
                <div className="flex max-w-[80%] flex-col gap-1">
                  <div
                    className={cn(
                      "rounded-2xl px-3.5 py-2 text-sm",
                      m.role === "user"
                        ? "whitespace-pre-wrap bg-primary text-primary-foreground"
                        : "min-w-0 bg-surface-2 text-ink"
                    )}
                  >
                    <MessageContentView
                      markdown={m.role === "assistant"}
                      content={m.content}
                      tone={m.role === "user" ? "user" : "assistant"}
                      placeholder={isStreaming && m.role === "assistant" ? "…" : ""}
                    />
                  </div>
                  {m.role === "assistant" && m.metrics ? (
                    <p className="px-1 text-[11px] tabular-nums text-ink-faint-strong">
                      {m.metrics.tokens > 0 ? `${m.metrics.tokens} tokens` : "— tokens"} ·{" "}
                      {m.metrics.tokS > 0 ? `${m.metrics.tokS} tok/s` : "— tok/s"} · first token{" "}
                      {m.metrics.ttftMs > 0 ? `${m.metrics.ttftMs} ms` : "—"} ·{" "}
                      {m.metrics.totalMs > 0 ? fmtDuration(m.metrics.totalMs) : "—"}
                      {m.metrics.finishReason === "length" ? (
                        <span className="ml-1 font-medium text-warning">· ⚠️ cut off (hit the max tokens limit)</span>
                      ) : null}
                    </p>
                  ) : null}
                  {m.role === "assistant" && textOf(m.content).trim() && !(isStreaming && i === messages.length - 1) ? (
                    <MessageActions markdown={textOf(m.content)} />
                  ) : null}
                </div>
                {m.role === "user" ? (
                  <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-surface-2 text-ink-soft">
                    <User className="size-4" aria-hidden />
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="px-4 pb-4">
        <div className="mx-auto w-full max-w-3xl">
          {error ? (
            <div className="mb-2 rounded-md border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger">
              {error}
            </div>
          ) : null}
          <div
            onDrop={handleDrop}
            onDragOver={attach.onDragOver}
            className="rounded-2xl border border-input bg-background p-2 shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
          >
            <PendingDocuments items={docsAttach.items} onRemove={docsAttach.remove} />
            <AttachmentThumbs items={attach.items} onRemove={attach.remove} />
            <div className="flex items-end gap-2">
              <AttachButton
                onFiles={(files) => void attach.addFiles(files)}
                disabled={isStreaming || noVision}
                disabledReason={noVision ? "This model does not accept images." : undefined}
              />
              <DocumentButton
                onFiles={(files) => void docsAttach.addFiles(files)}
                disabled={isStreaming}
                disabledReason="Wait for the reply to finish"
              />
              <Textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={handlePaste}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                placeholder="Ask anything…"
                rows={1}
                className="max-h-40 min-h-[36px] flex-1 resize-none border-0 bg-transparent shadow-none focus-visible:ring-0"
                disabled={isStreaming}
              />
              {isStreaming ? (
                <Button type="button" variant="outline" size="icon" onClick={stop} aria-label="Stop">
                  <Square className="size-4" />
                </Button>
              ) : (
                <Button
                  type="button"
                  size="icon"
                  onClick={send}
                  disabled={
                    (!input.trim() && attach.refs.length === 0 && docsAttach.docs.length === 0) ||
                    attach.uploading ||
                    docsAttach.reading
                  }
                  aria-label="Send"
                >
                  <Send className="size-4" />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function appendDelta(prev: ChatMessage[], delta: string): ChatMessage[] {
  const next = [...prev];
  const last = next[next.length - 1];
  if (last?.role === "assistant") next[next.length - 1] = { ...last, content: textOf(last.content) + delta };
  return next;
}

function attachMetrics(prev: ChatMessage[], metrics: ChatMetrics): ChatMessage[] {
  const next = [...prev];
  const last = next[next.length - 1];
  if (last?.role === "assistant") next[next.length - 1] = { ...last, metrics };
  return next;
}

/** Human-friendly duration: seconds once it passes 1s, else milliseconds. */
function fmtDuration(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms} ms`;
}
