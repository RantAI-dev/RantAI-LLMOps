"use client";

import { Fragment, useState } from "react";

import { FigButton } from "@/modules/learn/figures/controls";
import { FigureFrame } from "@/modules/learn/figures/figure-frame";
import { EXAMPLE_CONVERSATION, TEMPLATES, TEMPLATE_ORDER, type TemplateId } from "@/modules/learn/lib/chat-templates";

/** Control tokens are marked so they read as single units rather than punctuation; every newline shows as an arrow. */
function Rendered({ text }: { text: string }) {
  const parts = text.split(/(<\|?[a-z_]+\|?>|<\/?[a-z_]+>)/g);
  return (
    <>
      {parts.map((p, i) =>
        i % 2 === 1 ? (
          <b key={i} className="font-semibold text-info [overflow-wrap:anywhere]">
            {p}
          </b>
        ) : (
          <Fragment key={i}>
            {p.split("\n").map((line, j, all) => (
              <Fragment key={j}>
                {line}
                {j < all.length - 1 ? (
                  <>
                    <span className="text-ink-faint">↵</span>
                    {"\n"}
                  </>
                ) : null}
              </Fragment>
            ))}
          </Fragment>
        ),
      )}
    </>
  );
}

/** One conversation flattened into the exact text of several chat templates (lesson D4). */
export default function D4Template() {
  const [id, setId] = useState<TemplateId>("chatml");
  const out = TEMPLATES[id].render(EXAMPLE_CONVERSATION);
  return (
    <FigureFrame
      id="d4-template"
      title="From a conversation to the exact text the model was trained on"
      tag="Schematic"
      caption="A chat model never sees “user” and “assistant”. It sees one string, with control tokens the trainer chose, laid out exactly as the training data was. Getting this wrong does not raise an error; it produces fluent nonsense."
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="template">
          <span className="text-[13px] text-ink-soft">template</span>
          {TEMPLATE_ORDER.map((t) => (
            <FigButton key={t} pressed={t === id} onClick={() => setId(t)}>
              {TEMPLATES[t].label}
            </FigButton>
          ))}
        </div>
        <ul className="space-y-1 text-[13px]">
          {EXAMPLE_CONVERSATION.map((m, i) => (
            <li key={i} className="flex gap-2">
              <span className="w-16 shrink-0 rounded bg-surface-2 px-1.5 text-center text-[11px] leading-5 font-medium text-ink-soft">{m.role}</span>
              <span className="text-ink">{m.text}</span>
            </li>
          ))}
        </ul>
        <p className="text-[12px] text-ink-soft">becomes, for {TEMPLATES[id].name}</p>
        <pre data-testid="template-output" className="overflow-visible rounded-md border border-border bg-surface-2/50 p-3 font-mono text-[12px] leading-5 whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">
          <Rendered text={out} />
        </pre>
        <p className="text-[11px] text-ink-soft">Control tokens are in blue. The strings follow each family&apos;s published chat template; a model&apos;s own template is the authority for that model.</p>
      </div>
    </FigureFrame>
  );
}
