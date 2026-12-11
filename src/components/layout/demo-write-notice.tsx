"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import { DEMO_MODE, DEMO_NOTE } from "@/lib/demo";

const TOAST_ID = "demo-not-saved";

/**
 * Online demo only. Every change the demo's API accepts is thrown away, so the screen would otherwise look as if it
 * had saved. This watches the browser's own requests and, when one that writes (not a GET) is answered with
 * `demo: true`, says so once in a toast. An upload (a request that carries a file) is not even sent: the demo does
 * not store files, and a large one would only be rejected by the host.
 * Renders nothing, and does nothing at all outside the demo build.
 */
export function DemoWriteNotice() {
  useEffect(() => {
    if (!DEMO_MODE) return;
    const original = window.fetch;
    const notify = (note?: string) => toast.info(note || DEMO_NOTE, { id: TOAST_ID });
    window.fetch = async (input, init) => {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = raw.startsWith("http") ? new URL(raw).pathname : raw.split("?")[0];
      const isApiWrite = method !== "GET" && method !== "HEAD" && path.startsWith("/api/");
      if (!isApiWrite) return original(input, init);
      const body = init?.body;
      const isUpload = body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array;
      // The speech Playground sends a small form to ask for its sample; that one goes to the server.
      if (isUpload && !path.startsWith("/api/speech/")) {
        notify("Uploads are disabled in the online demo");
        return Response.json({ ok: true, demo: true, note: "Uploads are disabled in the online demo" });
      }
      const res = await original(input, init);
      if (res.ok) {
        res
          .clone()
          .json()
          .then((d: { demo?: boolean; note?: string } | null) => {
            if (d?.demo === true) notify(d.note);
          })
          .catch(() => {});
      }
      return res;
    };
    return () => {
      window.fetch = original;
    };
  }, []);
  return null;
}
