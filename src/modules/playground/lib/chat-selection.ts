import type { EngineInfo } from "@/modules/serve/hooks/use-engines";

/** The engine + model picked in a chat. Kept by ChatPlayground so "New chat" (which remounts ChatArea) keeps it. */
export type ChatSelection = { model: string; engine: EngineInfo | null; vllmModel: string };

/** Ollama with its hot default model; on vLLM / SGLang the grounded `ask` adapter. */
export const DEFAULT_CHAT_SELECTION: ChatSelection = { model: "", engine: null, vllmModel: "ask" };
