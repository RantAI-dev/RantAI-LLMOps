import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { LessonMarkdown, withGlossaryLinks } from "@/modules/learn/components/lesson-markdown";
import { getAllLessons } from "@/modules/learn/content/load";

vi.mock("@/modules/learn/components/glossary-term", () => ({
  GlossaryTerm: ({ term, children }: { term: string; children: React.ReactNode }) => <span data-glossary={term}>{children}</span>,
}));

describe("withGlossaryLinks", () => {
  it("turns [[key|text]] into a glossary link and leaves other brackets alone", () => {
    expect(withGlossaryLinks("a [[tensor|matrix]] and [[x]] and [y](z)")).toBe("a [matrix](glossary:tensor) and [[x]] and [y](z)");
  });
});

describe("LessonMarkdown", () => {
  const html = (md: string) => renderToStaticMarkup(<LessonMarkdown md={md} />);
  it("typesets inline and display maths with KaTeX on the server", () => {
    const out = html("Inline $x^2$ and\n\n$$\\sum_i x_i$$");
    expect(out).toContain('class="katex"');
    expect(out).toContain("katex-display");
    expect(out).not.toContain("katex-error");
  });
  it("renders glossary terms, internal links and external links", () => {
    const out = html("[[tensor|matrix]] [next](/learn/a2) [paper](https://example.org/p)");
    expect(out).toContain('data-glossary="Tensor"');
    expect(out).toContain('href="/learn/a2"');
    expect(out).toMatch(/href="https:\/\/example.org\/p"[^>]*target="_blank"[^>]*rel="noreferrer"/);
  });
  it("never renders raw HTML or script URLs", () => {
    const raw = html("<script>alert(1)</script>\n\nplain <b>x</b> here");
    expect(raw).not.toContain("<script");
    expect(raw).not.toContain("<b>");
    const link = html("[bad](javascript:alert(1))");
    expect(link).not.toContain("javascript:");
    expect(link).not.toContain("<a ");
  });
  it("renders every prose block of every lesson without a maths error", async () => {
    for (const lesson of await getAllLessons()) {
      for (const b of lesson.body) {
        if (b.kind !== "p" && b.kind !== "callout") continue;
        const out = html(b.md);
        expect(out, lesson.id).not.toContain("katex-error");
        expect(out.length).toBeGreaterThan(10);
      }
    }
  });
});

describe("links to lessons", () => {
  const html = (md: string) => renderToStaticMarkup(<LessonMarkdown md={md} />);
  it("keep real links for published lessons, the overview and anchors", () => {
    const out = html("[a](/learn/a2) [b](/learn/c3#the-causal-mask) [c](/learn) [d](/learn/w1) [e](/learn/w6#x)");
    expect(out).toContain('href="/learn/a2"');
    expect(out).toContain('href="/learn/c3#the-causal-mask"');
    expect(out).toContain('href="/learn"');
    expect(out).toContain('href="/learn/w1"');
    expect(out).toContain('href="/learn/w6#x"');
  });
  it("render an id that is not in the syllabus as plain text, never as a dead link", () => {
    const out = html("see [that lesson](/learn/z9) and [this part](/learn/z9#x)");
    expect(out).not.toContain("<a");
    expect(out).not.toContain('href="/learn/z9');
    expect(out).toContain("that lesson");
    expect(out).not.toContain("Coming in a later update");
  });
  it("turn every lesson link in the course into a link (nothing is left as plain text)", async () => {
    let seen = 0;
    for (const lesson of await getAllLessons()) {
      for (const b of lesson.body) {
        if (b.kind !== "p" && b.kind !== "callout") continue;
        for (const m of b.md.matchAll(/\]\((\/learn\/[a-z]\d{1,2}(?:#[^)]*)?)\)/g)) {
          seen++;
          expect(html(`[x${m[0]}`), `${lesson.id} ${m[1]}`).toContain(`href="${m[1]}"`);
        }
      }
    }
    expect(seen).toBeGreaterThan(30);
  });
});
