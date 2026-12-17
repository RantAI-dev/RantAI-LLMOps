import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const copyText = vi.fn<(text: string) => Promise<boolean>>(async () => true);
vi.mock("@/lib/copy-text", () => ({ copyText: (t: string) => copyText(t) }));

import { ChatMarkdown } from "@/components/ui/chat-markdown";

beforeEach(() => copyText.mockClear());

describe("ChatMarkdown", () => {
  it("renders headings, emphasis, lists, tables and inline code", () => {
    const { container } = render(
      <ChatMarkdown
        source={["## Title", "", "**b** and _i_ and `code`", "", "- a", "", "1. x", "", "| H1 | H2 |", "|----|----|", "| c1 | c2 |"].join("\n")}
      />,
    );
    expect(screen.getByRole("heading", { name: "Title" })).toBeInTheDocument();
    expect(container.querySelector("strong")?.textContent).toBe("b");
    expect(container.querySelector("em")?.textContent).toBe("i");
    expect(container.querySelector("ul li")?.textContent).toBe("a");
    expect(container.querySelector("ol li")?.textContent).toBe("x");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getAllByRole("columnheader")).toHaveLength(2);
    expect(container.querySelector("code")?.textContent).toBe("code");
  });

  it("renders a fenced block with a language label and a working Copy button", async () => {
    const { container } = render(<ChatMarkdown source={"```python\nprint(1)\n```"} />);
    expect(screen.getByText("python")).toBeInTheDocument();
    expect(container.querySelector("pre")?.textContent).toBe("print(1)");
    await userEvent.click(screen.getByRole("button", { name: "Copy code" }));
    expect(copyText).toHaveBeenCalledWith("print(1)");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("opens links in a new tab with a safe rel", () => {
    render(<ChatMarkdown source="[x](https://example.com)" />);
    const a = screen.getByRole("link", { name: "x" });
    expect(a).toHaveAttribute("target", "_blank");
    expect(a.getAttribute("rel")).toContain("noopener");
    expect(a.getAttribute("rel")).toContain("noreferrer");
  });

  it("drops javascript: URLs", () => {
    const { container } = render(<ChatMarkdown source="[x](javascript:alert(1))" />);
    const hrefs = [...container.querySelectorAll("[href]")].map((e) => e.getAttribute("href"));
    expect(hrefs.some((h) => h?.startsWith("javascript:"))).toBe(false);
    expect(screen.getByText("x")).toBeInTheDocument();
  });

  it("never renders raw HTML as elements; the text stays visible", () => {
    const { container } = render(<ChatMarkdown source={"<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>"} />);
    expect(container.querySelector("script, img")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
    expect(container.textContent).toContain("<img src=x onerror=alert(1)>");
  });

  it("turns an image into a link, never an <img>", () => {
    const { container } = render(<ChatMarkdown source="![logo](https://example.com/a.png)" />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: "Image: logo" })).toHaveAttribute("href", "https://example.com/a.png");
  });

  it("copes with a partial reply while streaming, then the finished one", () => {
    const { container, rerender } = render(<ChatMarkdown source={"```js\nconst a = 1"} />);
    expect(container.querySelector("pre")?.textContent).toBe("const a = 1");
    rerender(<ChatMarkdown source={"```js\nconst a = 1\n```\n\nDone here."} />);
    expect(container.querySelector("pre")?.textContent).toBe("const a = 1");
    expect(screen.getByText("Done here.")).toBeInTheDocument();
  });

  it("keeps a single newline as a line break", () => {
    const { container } = render(<ChatMarkdown source={"line one\nline two"} />);
    expect(container.querySelector("br")).not.toBeNull();
  });
});
