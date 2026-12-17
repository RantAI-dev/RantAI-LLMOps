import { useState } from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessage } from "@/modules/playground/types";

// The pickers fetch catalogs and use the Next router; they are not under test here.
vi.mock("@/modules/playground/components/model-picker", () => ({
  ModelPicker: ({ onChange }: { onChange: (m: string) => void }) => (
    <button type="button" onClick={() => onChange("qwen2.5:0.5b")}>
      pick-text-model
    </button>
  ),
}));
vi.mock("@/modules/playground/components/engine-picker", () => ({ EnginePicker: () => null }));
vi.mock("@/modules/playground/components/vllm-model-picker", () => ({ VllmModelPicker: () => null }));
vi.mock("@/modules/serve/hooks/use-engines", () => ({
  useEngines: () => ({
    engines: [
      {
        id: "ollama",
        label: "Ollama",
        models: [
          { id: "qwen2.5:0.5b", name: "qwen2.5:0.5b", isGguf: true, vision: false },
          { id: "llava:7b", name: "llava:7b", isGguf: true, vision: true },
        ],
      },
      {
        id: "peregrine",
        label: "Peregrine",
        configured: true,
        available: true,
        models: [{ id: "rantai-ask-f7c2ce1d", name: "rantai-ask-f7c2ce1d" }],
      },
    ],
    loading: false,
    reload: () => {},
  }),
}));
// jsdom has no canvas: the shrink step is stubbed, the rest of image-prep is real.
vi.mock("@/modules/playground/lib/image-prep", async (orig) => ({
  ...(await orig<typeof import("@/modules/playground/lib/image-prep")>()),
  downscaleToJpegDataUrl: vi.fn(async () => "data:image/jpeg;base64,/9j/AAAA"),
  uploadChatImage: vi.fn(async () => `/api/chat-images/${"c".repeat(64)}`),
}));

// The server read is stubbed per test; the rest of document-prep (limits, fitting) is real.
const extractDocument = vi.hoisted(() => vi.fn());
vi.mock("@/modules/playground/lib/document-prep", async (orig) => ({
  ...(await orig<typeof import("@/modules/playground/lib/document-prep")>()),
  extractChatDocument: extractDocument,
}));

import { ChatArea } from "@/modules/playground/components/chat-area";
import { DEFAULT_CHAT_SELECTION, type ChatSelection } from "@/modules/playground/lib/chat-selection";
import { MessageContentView } from "@/modules/playground/components/message-content-view";

const REF = `/api/chat-images/${"c".repeat(64)}`;
let chatBodies: Array<{ messages: ChatMessage[] }>;

beforeEach(() => {
  // jsdom has no Element.scrollTo (the area pins itself to the newest message).
  Element.prototype.scrollTo = vi.fn();
  chatBodies = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/chat") {
        chatBodies.push(JSON.parse(String(init?.body)));
        return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\n');
      }
      return Response.json({});
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

function setup(messages: ChatMessage[] = []) {
  let current = messages;
  const setMessages = vi.fn((updater: (p: ChatMessage[]) => ChatMessage[]) => {
    current = updater(current);
  });
  const view = render(<ChatArea messages={messages} setMessages={setMessages} />);
  return { ...view, setMessages, latest: () => current };
}

const png = () => new File([new Uint8Array([1, 2, 3])], "shot.png", { type: "image/png" });
const fileInput = () => screen.getByTestId("image-file-input") as HTMLInputElement;

describe("ChatArea image input", () => {
  it("shows a thumbnail with a remove button after attaching", async () => {
    setup();
    await userEvent.upload(fileInput(), png());
    const list = await screen.findByRole("list", { name: "Attached images" });
    const thumb = within(list).getByAltText("Attached image") as HTMLImageElement;
    expect(thumb.src).toMatch(/^data:image\/jpeg/); // local preview, not blob:
    await userEvent.click(within(list).getByRole("button", { name: "Remove image" }));
    expect(screen.queryByRole("list", { name: "Attached images" })).toBeNull();
  });

  it("enables Send with an image alone, and sends stored references, not pixels", async () => {
    const { setMessages } = setup();
    const send = screen.getByRole("button", { name: "Send" });
    expect(send).toBeDisabled();
    await userEvent.upload(fileInput(), png());
    await waitFor(() => expect(send).toBeEnabled());
    await userEvent.click(send);
    await waitFor(() => expect(chatBodies).toHaveLength(1));
    expect(chatBodies[0].messages).toEqual([{ role: "user", content: [{ type: "image_url", image_url: { url: REF } }] }]);
    expect(JSON.stringify(chatBodies[0])).not.toContain("base64");
    // What goes into the (persisted) session is the same reference-only message.
    const saved = setMessages.mock.calls.at(0)![0]([]);
    expect(JSON.stringify(saved)).not.toContain("base64");
    // The tray is empty again.
    expect(screen.queryByRole("list", { name: "Attached images" })).toBeNull();
  });

  it("sends text plus image as parts, and text alone stays a string", async () => {
    setup();
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "apa ini?");
    await userEvent.upload(fileInput(), png());
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chatBodies).toHaveLength(1));
    expect(chatBodies[0].messages[0].content).toEqual([
      { type: "text", text: "apa ini?" },
      { type: "image_url", image_url: { url: REF } },
    ]);
  });

  it("text-only messages are unchanged (plain string)", async () => {
    setup();
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "halo");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chatBodies).toHaveLength(1));
    expect(chatBodies[0].messages).toEqual([{ role: "user", content: "halo" }]);
  });

  it("attaches from a paste of an image, and leaves a text paste alone", async () => {
    setup();
    const box = screen.getByPlaceholderText("Ask anything…");
    fireEvent.paste(box, { clipboardData: { files: [png()], getData: () => "" } });
    await screen.findByRole("list", { name: "Attached images" });
    expect(screen.getAllByAltText("Attached image")).toHaveLength(1);
    fireEvent.paste(box, { clipboardData: { files: [], getData: () => "plain" } });
    expect(screen.getAllByAltText("Attached image")).toHaveLength(1);
  });

  it("attaches from a drop", async () => {
    setup();
    const zone = screen.getByPlaceholderText("Ask anything…").closest("div[class*='rounded-2xl']")!;
    fireEvent.drop(zone, { dataTransfer: { files: [png()], types: ["Files"] } });
    await screen.findByRole("list", { name: "Attached images" });
  });

  it("refuses a fifth image with a clear message", async () => {
    setup();
    await userEvent.upload(fileInput(), [png(), png(), png(), png()]);
    await waitFor(() => expect(screen.getAllByAltText("Attached image")).toHaveLength(4));
    await userEvent.upload(fileInput(), png());
    expect(await screen.findByText(/at most 4 images per message/)).toBeInTheDocument();
    expect(screen.getAllByAltText("Attached image")).toHaveLength(4);
  });

  it("refuses a file that is not an image", async () => {
    setup();
    fireEvent.change(fileInput(), { target: { files: [new File(["x"], "a.pdf", { type: "application/pdf" })] } });
    expect(await screen.findByText(/a\.pdf is not a PNG/)).toBeInTheDocument();
  });

  it("disables attaching, with the reason, for a model known to be text-only", async () => {
    setup();
    const clip = screen.getByRole("button", { name: "Attach images" });
    expect(clip).toBeEnabled();
    await userEvent.click(screen.getByText("pick-text-model"));
    await waitFor(() => expect(clip).toBeDisabled());
    expect(clip.closest("span")).toHaveAttribute("title", "This model does not accept images.");
  });
});

describe("MessageContentView", () => {
  it("renders text with line breaks and images from the stored route", () => {
    const { container } = render(
      <MessageContentView
        content={[
          { type: "text", text: "baris 1\nbaris 2" },
          { type: "image_url", image_url: { url: REF } },
        ]}
      />,
    );
    expect(container.querySelector(".whitespace-pre-wrap")?.textContent).toBe("baris 1\nbaris 2");
    expect((screen.getByAltText("Attached image") as HTMLImageElement).getAttribute("src")).toBe(REF);
  });

  it("enlarges an image on click", async () => {
    render(<MessageContentView content={[{ type: "image_url", image_url: { url: REF } }]} />);
    await userEvent.click(screen.getByRole("button", { name: "Enlarge image" }));
    expect(await screen.findByAltText("Attached image, enlarged")).toBeInTheDocument();
  });

  it("renders a plain string, and the placeholder for an empty one", () => {
    const { rerender } = render(<MessageContentView content="halo" />);
    expect(screen.getByText("halo")).toBeInTheDocument();
    rerender(<MessageContentView content="" placeholder="…" />);
    expect(screen.getByText("…")).toBeInTheDocument();
  });

  it("a chat with an image message does not crash the area", () => {
    setup([
      { role: "user", content: [{ type: "text", text: "lihat" }, { type: "image_url", image_url: { url: REF } }] },
      { role: "assistant", content: "sebuah kotak" },
    ]);
    expect(screen.getByText("lihat")).toBeInTheDocument();
    expect(screen.getByText("sebuah kotak")).toBeInTheDocument();
    expect(screen.getByAltText("Attached image")).toBeInTheDocument();
  });
});

describe("ChatArea preset from /playground?engine=&model=", () => {
  it("opens on the preset engine and its served model (a fine-tune running on Peregrine)", async () => {
    const onPresetApplied = vi.fn();
    render(
      <ChatArea
        messages={[]}
        setMessages={vi.fn()}
        presetModel="rantai-ask-f7c2ce1d"
        presetEngine="peregrine"
        onPresetApplied={onPresetApplied}
      />
    );
    await waitFor(() => expect(onPresetApplied).toHaveBeenCalled());
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "halo");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chatBodies).toHaveLength(1));
    expect(chatBodies[0]).toMatchObject({ engine: "peregrine", model: "rantai-ask-f7c2ce1d" });
  });
});

describe("ChatArea keeps the picked model across New chat", () => {
  it("a new chat (remount) starts on the model picked in the previous one, not the default", async () => {
    let selection: ChatSelection = DEFAULT_CHAT_SELECTION;
    const onSelectionChange = (u: Partial<ChatSelection>) => {
      selection = { ...selection, ...u };
    };
    const view = render(
      <ChatArea key="a" messages={[]} setMessages={vi.fn()} initialSelection={selection} onSelectionChange={onSelectionChange} />
    );
    await userEvent.click(screen.getByRole("button", { name: "pick-text-model" }));
    expect(selection.model).toBe("qwen2.5:0.5b");
    // "New chat": the parent keys ChatArea by session id, so it remounts with the kept selection.
    view.rerender(
      <ChatArea key="b" messages={[]} setMessages={vi.fn()} initialSelection={selection} onSelectionChange={onSelectionChange} />
    );
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "halo");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chatBodies).toHaveLength(1));
    expect(chatBodies[0]).toMatchObject({ model: "qwen2.5:0.5b" });
  });

  it("without a kept selection a remount falls back to the default (sends no model)", async () => {
    render(<ChatArea messages={[]} setMessages={vi.fn()} />);
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "halo");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chatBodies).toHaveLength(1));
    expect((chatBodies[0] as { model?: string }).model).toBeUndefined();
  });
});

describe("ChatArea Markdown", () => {
  it("renders an assistant reply as Markdown", () => {
    setup([
      { role: "user", content: "hi" },
      { role: "assistant", content: "Here is **bold**" },
    ]);
    const bold = screen.getByText("bold");
    expect(bold.tagName).toBe("STRONG");
    expect(bold.closest("[data-testid='chat-markdown']")).not.toBeNull();
  });

  it("keeps a user message plain", () => {
    const { container } = setup([{ role: "user", content: "**not bold**" }]);
    expect(screen.getByText("**not bold**")).toBeInTheDocument();
    expect(container.querySelector("strong")).toBeNull();
  });
});

describe("ChatArea document input", () => {
  const sampleDoc = {
    name: "report.pdf",
    kind: "pdf" as const,
    pages: 3,
    pagesRead: 3,
    totalChars: 1234,
    text: "[Page 1]\nLoRA adapts a model.",
  };
  const pdf = (name = "report.pdf") => new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], name, { type: "application/pdf" });
  const docInput = () => screen.getByTestId("document-file-input") as HTMLInputElement;

  beforeEach(() => {
    extractDocument.mockReset();
  });

  it("shows Reading… then the chip, and sends the document part with sentChars and max_tokens", async () => {
    let finish!: (d: typeof sampleDoc) => void;
    extractDocument.mockReturnValue(new Promise((r) => (finish = r)));
    const { setMessages } = setup();
    await userEvent.upload(docInput(), pdf());
    const list = await screen.findByRole("list", { name: "Attached documents" });
    expect(within(list).getByText("Reading…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send" })).toBeDisabled();
    finish(sampleDoc);
    expect(await within(list).findByText("PDF · 3 pages · 1,234 characters")).toBeInTheDocument();
    expect(within(list).queryByText("Reading…")).toBeNull();
    // A document alone is enough to send.
    await waitFor(() => expect(screen.getByRole("button", { name: "Send" })).toBeEnabled());
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "Ringkas");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(chatBodies).toHaveLength(1));
    const body = chatBodies[0] as unknown as { messages: ChatMessage[]; max_tokens?: number };
    const last = body.messages.at(-1)!.content as Array<{ type: string; document?: { sentChars?: number }; text?: string }>;
    expect(last[0].type).toBe("document");
    expect(last[0].document?.sentChars).toBe(29); // the stored text is 29 characters
    expect(last[1]).toEqual({ type: "text", text: "Ringkas" });
    expect(body.max_tokens).toBe(1024); // a quarter of the assumed 4096-token context
    // The saved message carries the same sentChars, and the tray is empty again.
    const saved = setMessages.mock.calls.at(0)![0]([]);
    expect(JSON.stringify(saved)).toContain('"sentChars":29');
    expect(screen.queryByRole("list", { name: "Attached documents" })).toBeNull();
  });

  it("keeps the document button enabled for a text-only model while the image button is disabled", async () => {
    setup();
    await userEvent.click(screen.getByText("pick-text-model"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Attach images" })).toBeDisabled());
    expect(screen.getByRole("button", { name: "Attach documents" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Attach documents" }).closest("span")).toHaveAttribute(
      "title",
      "Attach a PDF, Word (.docx), .txt or .md file",
    );
  });

  it("routes a dropped PDF to the document flow and a dropped PNG to the image flow", async () => {
    extractDocument.mockResolvedValue(sampleDoc);
    setup();
    const zone = screen.getByPlaceholderText("Ask anything…").closest("div[class*='rounded-2xl']")!;
    fireEvent.drop(zone, { dataTransfer: { files: [pdf(), png()], types: ["Files"] } });
    await screen.findByRole("list", { name: "Attached images" });
    await screen.findByRole("list", { name: "Attached documents" });
    expect(extractDocument).toHaveBeenCalledTimes(1);
    expect((extractDocument.mock.calls[0][0] as File).name).toBe("report.pdf");
  });

  it("shows the server's message and leaves no chip when a file cannot be read", async () => {
    extractDocument.mockImplementation(async () => {
      throw new Error("This PDF is password-protected. Remove the password and attach it again.");
    });
    setup();
    await userEvent.upload(docInput(), pdf("locked.pdf"));
    expect(await screen.findByText(/This PDF is password-protected/)).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Attached documents" })).toBeNull();
  });

  it("refuses a fourth document before asking the server", async () => {
    extractDocument.mockResolvedValue(sampleDoc);
    setup();
    await userEvent.upload(docInput(), [pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf")]);
    await waitFor(() => expect(screen.getAllByText("PDF · 3 pages · 1,234 characters")).toHaveLength(3));
    await userEvent.upload(docInput(), pdf("d.pdf"));
    expect(await screen.findByText("You can attach at most 3 documents per message.")).toBeInTheDocument();
    expect(extractDocument).toHaveBeenCalledTimes(3);
  });

  it("a user message with a document shows the chip; clicking it opens the extracted text", async () => {
    setup([{ role: "user", content: [{ type: "document", document: { ...sampleDoc, sentChars: 500 } }, { type: "text", text: "Ringkas" }] }]);
    expect(screen.getByText("Ringkas")).toBeInTheDocument();
    expect(screen.getByText("Sent to the model: the first 500 of 1,234 characters.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show text of report.pdf" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/LoRA adapts a model\./)).toBeInTheDocument();
    expect(
      within(dialog).getByText("This is the text extracted from the file. Layout, images and scanned pages are not included."),
    ).toBeInTheDocument();
  });
});

describe("ChatArea reply actions and chat export", () => {
  function Harness({ initial = [] as ChatMessage[] }) {
    const [messages, setMessages] = useState<ChatMessage[]>(initial);
    return <ChatArea messages={messages} setMessages={setMessages} title="Trip" />;
  }

  it("shows no actions on the last reply while it streams, and shows them once it ends", async () => {
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const enc = new TextEncoder();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "/api/chat") {
          const stream = new ReadableStream<Uint8Array>({
            start(c) {
              controller = c;
              c.enqueue(enc.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'));
            },
          });
          return new Response(stream);
        }
        return Response.json({});
      }),
    );
    render(<Harness />);
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "hi");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByText("Hello")).toBeInTheDocument();
    expect(screen.queryByTestId("message-actions")).toBeNull();
    controller.close();
    expect(await screen.findByTestId("message-actions")).toBeInTheDocument();
  });

  it("Export chat is disabled on an empty chat and enabled after one exchange", async () => {
    render(<Harness />);
    expect(screen.getByRole("button", { name: "Export chat as Word (.docx)" })).toBeDisabled();
    await userEvent.type(screen.getByPlaceholderText("Ask anything…"), "hi");
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Export chat as Word (.docx)" })).toBeEnabled());
  });
});
