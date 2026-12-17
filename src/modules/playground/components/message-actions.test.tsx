import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const copyText = vi.hoisted(() => vi.fn());
const downloadBlob = vi.hoisted(() => vi.fn());
const replyDocument = vi.hoisted(() => vi.fn());
const toDocxBlob = vi.hoisted(() => vi.fn());

vi.mock("@/lib/copy-text", () => ({ copyText }));
vi.mock("@/lib/download-blob", async (orig) => ({ ...(await orig<typeof import("@/lib/download-blob")>()), downloadBlob }));
vi.mock("@/modules/playground/lib/export-docx", () => ({ replyDocument, toDocxBlob }));

import { MessageActions } from "@/modules/playground/components/message-actions";

const TABLE = "| A | B |\n| - | - |\n| 1 | 2 |";

beforeEach(() => {
  copyText.mockReset();
  downloadBlob.mockReset();
  replyDocument.mockReset();
  toDocxBlob.mockReset();
});

describe("MessageActions", () => {
  it("enables Excel with a table title when the reply has a table", () => {
    render(<MessageActions markdown={TABLE} />);
    const excel = screen.getByRole("button", { name: "Download tables as Excel (.xlsx)" });
    expect(excel).toBeEnabled();
    expect(excel).toHaveAttribute("title", "1 table, one sheet");
  });

  it("disables Excel, with an explanatory wrapper title, when there is no table", () => {
    render(<MessageActions markdown="Just a sentence." />);
    const excel = screen.getByRole("button", { name: "Download tables as Excel (.xlsx)" });
    expect(excel).toBeDisabled();
    expect(excel.parentElement).toHaveAttribute("title", "No table in this reply");
  });

  it("Copy sends the Markdown source and shows Copied", async () => {
    copyText.mockResolvedValue(true);
    render(<MessageActions markdown="**hi**" />);
    await userEvent.click(screen.getByRole("button", { name: "Copy reply" }));
    expect(copyText).toHaveBeenCalledWith("**hi**");
    expect(await screen.findByText("Copied")).toBeInTheDocument();
  });

  it("Word builds the document and downloads reply-<stamp>.docx", async () => {
    const doc = { doc: true };
    const blob = new Blob(["x"]);
    replyDocument.mockResolvedValue(doc);
    toDocxBlob.mockResolvedValue(blob);
    render(<MessageActions markdown="# T" />);
    await userEvent.click(screen.getByRole("button", { name: "Download reply as Word (.docx)" }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    expect(replyDocument).toHaveBeenCalledWith("# T", expect.objectContaining({ created: expect.any(Date) }));
    expect(toDocxBlob).toHaveBeenCalledWith(doc);
    expect(downloadBlob.mock.calls[0][0]).toBe(blob);
    expect(downloadBlob.mock.calls[0][1]).toMatch(/^reply-\d{8}-\d{4}\.docx$/);
  });

  it("Word shows Export failed when building throws", async () => {
    replyDocument.mockRejectedValue(new Error("boom"));
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<MessageActions markdown="# T" />);
    await userEvent.click(screen.getByRole("button", { name: "Download reply as Word (.docx)" }));
    expect(await screen.findByText("Export failed")).toBeInTheDocument();
    expect(downloadBlob).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it("Excel downloads tables-<stamp>.xlsx as an xlsx Blob", async () => {
    render(<MessageActions markdown={TABLE} />);
    await userEvent.click(screen.getByRole("button", { name: "Download tables as Excel (.xlsx)" }));
    await waitFor(() => expect(downloadBlob).toHaveBeenCalledTimes(1));
    const [blob, name] = downloadBlob.mock.calls[0] as [Blob, string];
    expect(name).toMatch(/^tables-\d{8}-\d{4}\.xlsx$/);
    expect(blob.type).toBe("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(blob.size).toBeGreaterThan(100);
  });
});
