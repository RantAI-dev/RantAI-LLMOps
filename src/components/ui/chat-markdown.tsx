"use client";

import { Check, Copy } from "lucide-react";
import { Children, isValidElement, memo, useDeferredValue, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkBreaks from "remark-breaks";
import remarkGfm from "remark-gfm";

import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";

/**
 * Markdown for a model's reply (headings, lists, tables, links, code blocks). Raw HTML is never
 * rendered (no rehype-raw), images become plain links, and `javascript:` URLs are dropped by
 * react-markdown's default URL transform. User messages do not use this; they stay plain text.
 */
const REMARK_PLUGINS = [remarkGfm, remarkBreaks];

export const ChatMarkdown = memo(function ChatMarkdown({
  source,
  className,
}: {
  source: string;
  className?: string;
}) {
  // Keeps typing smooth while a long reply streams in.
  const deferred = useDeferredValue(source);
  return (
    <div
      className={cn("space-y-2 text-sm leading-6 break-words [overflow-wrap:anywhere]", className)}
      data-testid="chat-markdown"
    >
      <ReactMarkdown remarkPlugins={REMARK_PLUGINS} components={COMPONENTS}>
        {deferred}
      </ReactMarkdown>
    </div>
  );
});

/** The plain text inside a React node tree (a code block's children). */
function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement(node)) return nodeText((node.props as { children?: ReactNode }).children);
  return "";
}

function CodeBlock({ children }: { children?: ReactNode }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const child = Children.toArray(children).find(isValidElement);
  const props = (child && isValidElement(child) ? child.props : {}) as { className?: string; children?: ReactNode };
  const lang = /language-([\w+-]+)/.exec(props.className ?? "")?.[1] ?? "";
  const text = nodeText(props.children).replace(/\n$/, "");

  async function copy() {
    const ok = await copyText(text);
    setState(ok ? "copied" : "failed");
    setTimeout(() => setState("idle"), ok ? 1500 : 2000);
  }

  return (
    <div className="my-2 overflow-hidden rounded-md bg-[#1a1a1a]">
      <div className="flex items-center justify-between px-3 py-1 text-[11px] text-[#a1a1aa]">
        <span>{lang || "code"}</span>
        <button
          type="button"
          aria-label="Copy code"
          onClick={() => void copy()}
          className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-[#e4e4e7]"
        >
          {state === "copied" ? (
            <>
              <Check className="size-3" aria-hidden /> Copied
            </>
          ) : state === "failed" ? (
            "Copy failed"
          ) : (
            <>
              <Copy className="size-3" aria-hidden /> Copy
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto px-3 pb-3 font-mono text-xs leading-5 text-[#e4e4e7]">
        <code>{text}</code>
      </pre>
    </div>
  );
}

const LINK = "text-primary underline underline-offset-2 hover:text-primary-strong";

const COMPONENTS: Components = {
  h1: ({ children }) => <h3 className="mt-3 text-base font-semibold text-ink first:mt-0">{children}</h3>,
  h2: ({ children }) => <h4 className="mt-3 text-[15px] font-semibold text-ink first:mt-0">{children}</h4>,
  h3: ({ children }) => <h5 className="mt-2 text-sm font-semibold text-ink first:mt-0">{children}</h5>,
  h4: ({ children }) => <h5 className="mt-2 text-sm font-semibold text-ink first:mt-0">{children}</h5>,
  h5: ({ children }) => <h5 className="mt-2 text-sm font-semibold text-ink first:mt-0">{children}</h5>,
  h6: ({ children }) => <h5 className="mt-2 text-sm font-semibold text-ink first:mt-0">{children}</h5>,
  p: ({ children }) => <p className="my-0">{children}</p>,
  strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  del: ({ children }) => <del className="line-through">{children}</del>,
  ul: ({ children }) => <ul className="ml-5 list-disc space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="ml-5 list-decimal space-y-1">{children}</ol>,
  li: ({ children }) => <li className="pl-0.5">{children}</li>,
  blockquote: ({ children }) => <blockquote className="border-l-2 border-hairline pl-3 text-ink-soft">{children}</blockquote>,
  hr: () => <hr className="my-3 border-hairline" />,
  a: ({ href, children }) =>
    href ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  // Never an <img>: model output must not make the browser load a remote URL.
  img: ({ src, alt }) => {
    const href = typeof src === "string" ? src : "";
    return href ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">
        Image: {alt || href}
      </a>
    ) : (
      <span>Image: {alt}</span>
    );
  },
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto rounded-md border border-hairline">
      <table className="w-full border-collapse text-[13px]">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border-b border-hairline bg-surface-3 px-2 py-1 text-left font-semibold">{children}</th>
  ),
  td: ({ children }) => <td className="border-b border-hairline px-2 py-1 align-top">{children}</td>,
  // Inline code only: fenced blocks go through `pre` below, which does not render this element.
  code: ({ children }) => (
    <code className="rounded bg-surface-3 px-1 py-0.5 font-mono text-[12.5px] text-primary-strong">{children}</code>
  ),
  pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
};
