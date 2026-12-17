/**
 * The canned Playground reply in demo mode: a Markdown sample (heading, table, code block, list,
 * link) so the formatted rendering can be seen without a live model.
 */
export function demoChatReply(question: string): string {
  const q = question.slice(0, 240).trim();
  return [
    "### Demo reply",
    "",
    "This is **demo mode**: a sample answer, not a live model.",
    "",
    ...(q ? [`You asked: _${q}_`, ""] : []),
    "On a real install this message is answered by your own model through **vLLM**, **SGLang** or **Ollama**, and each call is logged under *Monitoring*.",
    "",
    "| Step  | Where in LLMOps |",
    "|-------|-----------------|",
    "| Train | Fine-tune       |",
    "| Check | Evaluate        |",
    "| Serve | Deploy          |",
    "",
    "Call a served model from your own code (the exact URL and key are under Deploy › API access):",
    "",
    "```bash",
    'curl -s "$LLMOPS_BASE_URL/v1/chat/completions" \\',
    '  -H "Authorization: Bearer $LLMOPS_API_KEY" \\',
    '  -H "Content-Type: application/json" \\',
    `  -d '{"model": "ask", "messages": [{"role": "user", "content": "Hello"}]}'`,
    "```",
    "",
    "1. Pick a model.",
    "2. Ask a question.",
    "3. Compare the replies in the **Compare** tab.",
    "",
    "More on the API format: [vLLM documentation](https://docs.vllm.ai/).",
  ].join("\n");
}
