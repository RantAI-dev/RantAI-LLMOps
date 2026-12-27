import { toast } from "sonner";

import { DEMO_NOTE } from "@/lib/demo";

/** One id, so a second blocked write replaces the toast instead of stacking another. */
const TOAST_ID = "demo-not-saved";

/** The "this is a demo, nothing was saved" toast. Shared by the fetch wrapper and by code that uploads with XMLHttpRequest. */
export function notifyDemoWrite(note?: string): void {
  toast.info(note || DEMO_NOTE, { id: TOAST_ID });
}
