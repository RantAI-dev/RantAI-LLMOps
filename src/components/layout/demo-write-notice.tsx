"use client";

import { useEffect } from "react";
import { DEMO_MODE } from "@/lib/demo";
import { notifyDemoWrite } from "@/lib/demo-notice";

/**
 * Online demo only. Every change the demo's API accepts is thrown away, so the screen would otherwise look as if it
 * had saved. This watches the browser's own requests and, when one that writes (not a GET) is answered with
 * `demo: true`, says so once in a toast. An upload (a request that carries a file) is not even sent: the demo does
 * not store files, and a large one would only be rejected by the host. Reading a chat document is the exception:
 * it keeps nothing, so the demo lets it through.
 * XMLHttpRequest is not covered here (the dataset dialog uses it for upload progress): that code calls
 * `notifyDemoWrite` itself when the answer says `demo: true`.
 * Renders nothing, and does nothing at all outside the demo build.
 */
export function DemoWriteNotice() {
  useEffect(() => {
    if (!DEMO_MODE) return;
    const original = window.fetch;
    const notify = notifyDemoWrite;
    window.fetch = async (input, init) => {
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      const path = raw.startsWith("http") ? new URL(raw).pathname : raw.split("?")[0];
      const isApiWrite = method !== "GET" && method !== "HEAD" && path.startsWith("/api/");
      if (!isApiWrite) return original(input, init);
      const body = init?.body;
      const isUpload = body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer || body instanceof Uint8Array;
      // These two upload a file but write nothing, so they go to the server: the speech Playground asks for its
      // sample with a small form, and Chat reads an attached document in memory (docs/RENCANA-ATTACH-EXPORT.md D13).
      if (isUpload && !path.startsWith("/api/speech/") && path !== "/api/chat-documents") {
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
