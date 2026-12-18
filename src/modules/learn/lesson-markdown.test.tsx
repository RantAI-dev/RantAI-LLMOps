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
