"use client";

import { useState } from "react";

import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ChatMarkdown } from "@/components/ui/chat-markdown";
import { documentsOf, imagesOf, textOf, type MessageContent } from "@/lib/chat-content";
import { DocumentChip } from "@/modules/playground/components/document-chip";

/**
 * A message body: attached documents as chips (click shows the extracted text), its text (line breaks
 * kept) and, for a message with images, the pictures — small in the bubble, full size in a dialog on
 * click. Images are served from `/api/chat-images/<sha>`.
 */
export function MessageContentView({
  content,
  placeholder = "",
  markdown = false,
  tone = "assistant",
}: {
  content: MessageContent;
  placeholder?: string;
  /** Render the text as Markdown (assistant replies). User text stays plain. */
  markdown?: boolean;
  /** Colours of the document chips: `user` inside the primary-coloured bubble, `assistant` elsewhere. */
  tone?: "user" | "assistant";
}) {
  const [zoom, setZoom] = useState<string | null>(null);
  const text = textOf(content);
  const images = imagesOf(content);
  const docs = documentsOf(content);
  const chips =
    docs.length > 0 ? (
      <div className={text || images.length > 0 ? "mb-2 flex flex-wrap gap-2" : "flex flex-wrap gap-2"}>
        {docs.map((d, i) => (
          <DocumentChip key={i} doc={d} tone={tone} />
        ))}
      </div>
    ) : null;
  const body = text ? markdown ? <ChatMarkdown source={text} /> : <div className="whitespace-pre-wrap">{text}</div> : null;
  if (images.length === 0 && docs.length === 0) {
    return markdown && text ? <ChatMarkdown source={text} /> : <>{text || placeholder}</>;
  }
  if (images.length === 0) {
    return (
      <>
        {chips}
        {body}
      </>
    );
  }
  return (
    <>
      {chips}
      {body}
      <div className={text ? "mt-2 flex flex-wrap gap-2" : "flex flex-wrap gap-2"}>
        {images.map((img, i) => (
          <button
            key={i}
            type="button"
            onClick={() => setZoom(img.image_url.url)}
            aria-label="Enlarge image"
            className="overflow-hidden rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- stored chat images are served by our own route */}
            <img src={img.image_url.url} alt="Attached image" className="max-h-56 max-w-full rounded-lg object-contain" />
          </button>
        ))}
      </div>
      <Dialog open={zoom !== null} onOpenChange={(o) => !o && setZoom(null)}>
        <DialogContent className="max-w-[min(92vw,1100px)] sm:max-w-[min(92vw,1100px)]">
          <DialogTitle className="sr-only">Image</DialogTitle>
          {zoom ? (
            // eslint-disable-next-line @next/next/no-img-element -- same stored image, full size
            <img src={zoom} alt="Attached image, enlarged" className="max-h-[80vh] w-full object-contain" />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
