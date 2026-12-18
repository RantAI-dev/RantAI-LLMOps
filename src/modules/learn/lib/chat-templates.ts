/**
 * The exact strings three widely used chat templates produce for one conversation (lesson D4). Written from each model
 * family's published chat template; the model's own `tokenizer_config.json` (or the GGUF metadata) is the authority.
 * Control tokens are the ones the trainers chose; "none" is the raw completion format with no template at all.
 */
export type ChatMessage = { role: "system" | "user" | "assistant"; text: string };
export type TemplateId = "chatml" | "llama3" | "gemma" | "plain";

export const TEMPLATES: Record<TemplateId, { label: string; name: string; render: (msgs: ChatMessage[]) => string }> = {
  chatml: {
    label: "ChatML",
    name: "ChatML (Qwen, many others)",
    render: (msgs) => msgs.map((m) => `<|im_start|>${m.role}\n${m.text}<|im_end|>\n`).join("") + "<|im_start|>assistant\n",
  },
  llama3: {
    label: "Llama 3",
    name: "Llama 3",
    render: (msgs) =>
      "<|begin_of_text|>" + msgs.map((m) => `<|start_header_id|>${m.role}<|end_header_id|>\n\n${m.text}<|eot_id|>`).join("") + "<|start_header_id|>assistant<|end_header_id|>\n\n",
  },
  // Gemma has no system role: the system text is placed at the start of the first user turn. Every conversation begins with <bos>.
  gemma: {
    label: "Gemma",
    name: "Gemma",
    render: (msgs) => {
      let system = "";
      const turns: { role: "user" | "model"; text: string }[] = [];
      for (const m of msgs) {
        if (m.role === "system") system += (system ? "\n\n" : "") + m.text;
        else turns.push({ role: m.role === "assistant" ? "model" : "user", text: m.text });
      }
      if (system) {
        if (turns[0]?.role === "user") turns[0] = { role: "user", text: `${system}\n\n${turns[0].text}` };
        else turns.unshift({ role: "user", text: system });
      }
      return "<bos>" + turns.map((t) => `<start_of_turn>${t.role}\n${t.text}<end_of_turn>\n`).join("") + "<start_of_turn>model\n";
    },
  },
  plain: { label: "none", name: "none, raw completion", render: (msgs) => msgs.map((m) => m.text).join("\n") + "\n" },
};

export const TEMPLATE_ORDER: TemplateId[] = ["chatml", "llama3", "gemma", "plain"];

export const EXAMPLE_CONVERSATION: ChatMessage[] = [
  { role: "system", text: "You answer briefly." },
  { role: "user", text: "What is a token?" },
];
