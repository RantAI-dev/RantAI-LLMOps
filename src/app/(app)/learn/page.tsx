import type { Metadata } from "next";

import { LearnHome } from "@/modules/learn";

export const metadata: Metadata = { title: "Learn · RantAI LLMOps" };

export default function Page() {
  return <LearnHome />;
}
