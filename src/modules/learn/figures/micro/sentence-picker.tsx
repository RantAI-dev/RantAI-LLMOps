"use client";

import { useState } from "react";

import { FigButton } from "@/modules/learn/figures/controls";
import { PRESET_SENTENCES, parseSentence } from "@/modules/learn/figures/micro/model";

/** Preset sentences plus a text box; reports a valid sentence upward and says what is wrong with an invalid one. */
export function SentencePicker({ text, onChange }: { text: string; onChange: (t: string) => void }) {
  const [draft, setDraft] = useState(text);
  const parsed = parseSentence(draft);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Sentences">
        <span className="text-[12px] text-ink-soft">Sentence</span>
        {PRESET_SENTENCES.map((s) => (
          <FigButton
            key={s.id}
            pressed={text === s.text}
            onClick={() => {
              setDraft(s.text);
              onChange(s.text);
            }}
          >
            {s.label}
          </FigButton>
        ))}
      </div>
      <label className="flex items-center gap-2 text-[13px]">
        <span className="w-20 shrink-0 text-ink-soft">Or type one</span>
        <input
          type="text"
          value={draft}
          aria-label="Sentence made of the model's 44 words"
          onChange={(e) => {
            setDraft(e.target.value);
            const p = parseSentence(e.target.value);
            if (p.ok) onChange(p.words.join(" "));
          }}
          className="h-8 min-w-0 flex-1 rounded-md border border-input bg-background px-2 font-mono text-[12px] text-ink"
        />
      </label>
      {!parsed.ok ? (
        <p className="text-[12px] text-danger dark:text-danger-solid" role="status">
          {parsed.message}
        </p>
      ) : null}
    </div>
  );
}
