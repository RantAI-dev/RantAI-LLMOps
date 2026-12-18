import Link from "next/link";
import { Children, isValidElement, type ReactNode } from "react";
import ReactMarkdown, { defaultUrlTransform, type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

import { CodeBlock } from "@/modules/learn/components/code-block";
import { GlossaryTerm } from "@/modules/learn/components/glossary-term";
import { STUB_BY_ID } from "@/modules/learn/content/course";
import { GLOSSARY } from "@/modules/learn/content/glossary";
import { STR } from "@/modules/learn/strings";
import { cn } from "@/lib/utils";

const GLOSSARY_LINK = /\[\[([a-z0-9-]+)\|([^\]]+)\]\]/g;

/** `[[key|text]]` becomes a Markdown link with the `glossary:` scheme, which the `a` renderer turns into a tooltip. */
export function withGlossaryLinks(md: string): string {
  return md.replace(GLOSSARY_LINK, (_m, key: string, text: string) => `[${text}](glossary:${key})`);
}

function nodeText(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (isValidElement(node)) return nodeText((node.props as { children?: ReactNode }).children);
  return "";
}

/** `$..$` and `$$..$$` are typeset by KaTeX on the server (no maths library reaches the browser; only its CSS and fonts do). */
const KATEX_OPTIONS = { throwOnError: false, strict: "ignore" } as const;

function components(inline: boolean): Components {
  return {
    p: ({ children }) => (inline ? <span>{children}</span> : <p className="my-4 first:mt-0 last:mb-0">{children}</p>),
    strong: ({ children }) => <strong className="font-semibold text-ink">{children}</strong>,
    em: ({ children }) => <em className="italic">{children}</em>,
    ul: ({ children }) => <ul className="my-4 ml-5 list-disc space-y-1.5">{children}</ul>,
    ol: ({ children }) => <ol className="my-4 ml-5 list-decimal space-y-1.5">{children}</ol>,
    li: ({ children }) => <li className="pl-0.5">{children}</li>,
    blockquote: ({ children }) => <blockquote className="my-4 border-l-2 border-hairline pl-3 text-ink-soft">{children}</blockquote>,
    a: ({ href, children }) => {
      if (!href) return <span>{children}</span>;
      if (href.startsWith("glossary:")) {
        const key = href.slice("glossary:".length);
        const entry = GLOSSARY[key];
        return entry ? (
          <GlossaryTerm term={entry.term} short={entry.short}>
            {children}
          </GlossaryTerm>
        ) : (
          <span>{children}</span>
        );
      }
      if (href.startsWith("/learn")) {
        // A link to a lesson that is not published yet (or not in the syllabus) is shown as plain text, never as a link.
        const target = /^\/learn\/([a-z]\d{1,2})(?:#.*)?$/.exec(href);
        if (target && STUB_BY_ID.get(target[1])?.status !== "available") {
          return <span title={STR.comingLater}>{children}</span>;
        }
        return (
          <Link href={href} className="text-ink underline decoration-ink-faint underline-offset-2 hover:decoration-ink">
            {children}
          </Link>
        );
      }
      return (
        <a href={href} target="_blank" rel="noreferrer" className="text-ink underline decoration-ink-faint underline-offset-2 hover:decoration-ink">
          {children}
        </a>
      );
    },
    code: ({ children }) => <code className="rounded bg-surface-3 px-1 py-0.5 font-mono text-[0.85em] text-ink">{children}</code>,
    pre: ({ children }) => {
      const child = Children.toArray(children).find(isValidElement);
      const props = (child && isValidElement(child) ? child.props : {}) as { className?: string; children?: ReactNode };
      const lang = /language-([\w+-]+)/.exec(props.className ?? "")?.[1] ?? "";
      return <CodeBlock lang={lang} text={nodeText(props.children).replace(/\n$/, "")} />;
    },
    table: ({ children }) => (
      <div className="my-4 overflow-x-auto rounded-md border border-hairline">
        <table className="w-full border-collapse text-[13px]">{children}</table>
      </div>
    ),
    th: ({ children }) => <th className="border-b border-hairline bg-surface-3 px-2 py-1 text-left font-semibold">{children}</th>,
    td: ({ children }) => <td className="border-b border-hairline px-2 py-1 align-top">{children}</td>,
  };
}

const BLOCK = components(false);
const INLINE = components(true);

/** Lesson prose. Raw HTML is never rendered; links to /learn stay in the app, others open in a new tab. */
export function LessonMarkdown({ md, inline = false, className }: { md: string; inline?: boolean; className?: string }) {
  const body = (
    <ReactMarkdown
      remarkPlugins={[remarkGfm, remarkMath]}
      rehypePlugins={[[rehypeKatex, KATEX_OPTIONS]]}
      components={inline ? INLINE : BLOCK}
      urlTransform={(url) => (url.startsWith("glossary:") ? url : defaultUrlTransform(url))}
    >
      {withGlossaryLinks(md)}
    </ReactMarkdown>
  );
  return inline ? <span className={className}>{body}</span> : <div className={cn("[&_.katex-display]:overflow-x-auto [&_.katex-display]:overflow-y-hidden [&_.katex-display]:py-1", className)}>{body}</div>;
}
