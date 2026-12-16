import { describe, expect, it } from "vite-plus/test";
import { citationFrameOf } from "@app/kajianq-domain/test-utils/citation-frame";
import type { GroundedPassage } from "@app/kajianq-domain/test-utils/citation-frame";
import { withTextLayers } from "@app/kajianq-domain/test-utils/text-layers";
import {
  DISCLAIMER_MARKERS,
  MACHINE_TRANSLATION_LABEL,
  WARNING_MARKERS,
  parseInline,
  renderBodyBlocks,
  splitAnswerBlocks,
} from "./chat-render";
import type { AnswerBlock, AnswerInline } from "./chat-render";
import type { ChatCitation } from "@app/contracts";

const citation = (label: string): ChatCitation => ({
  label,
  carrier: `chunk-${label}`,
  arabic: "النص",
  machineTranslated: false,
});

/** The display fields the frame ships for a chunk; the frame derives its identity. */
const payload: GroundedPassage["citation"] = { arabic: "النص", machineTranslated: false };

/**
 * One retrieved passage for the render: the chunk the retriever returns — the
 * ingester's printed citation and the Arabic layer built through its producer —
 * and the payload shipped for it. The frame reads only the layer, never `text`.
 */
const passage = (label: string): GroundedPassage => {
  const textAr = `نص ${label}`;
  return {
    chunk: {
      id: `chunk-${label}`,
      text: textAr,
      metadata: withTextLayers({ citation: label }, textAr, null),
    },
    citation: payload,
  };
};

/** The server's frame for these grounded passages, derived from the producer's own rule. */
const frameOf = (passages: GroundedPassage[], body = "") => citationFrameOf(body, passages);

/** Every citation chip the render places, in text order, however deeply nested. */
const chipsIn = (inlines: readonly AnswerInline[]): Extract<AnswerInline, { kind: "citation" }>[] =>
  inlines.flatMap((inline) =>
    inline.kind === "citation"
      ? [inline]
      : inline.kind === "bold" || inline.kind === "em"
        ? chipsIn(inline.children)
        : [],
  );

/** Every chip in a block list, flattened across paragraphs and list items. */
const blockChips = (blocks: readonly AnswerBlock[]) =>
  blocks.flatMap((block) =>
    block.kind === "para" ? chipsIn(block.inlines) : block.items.flatMap(chipsIn),
  );

/** Every character the render would show as plain text, including span interiors. */
const textOf = (inline: AnswerInline): string =>
  inline.kind === "text"
    ? inline.text
    : inline.kind === "bold" || inline.kind === "em"
      ? inline.children.map(textOf).join("")
      : "";

/** Every character the render would show as plain text, across blocks. */
const blockText = (blocks: readonly AnswerBlock[]): string =>
  blocks
    .flatMap((block) =>
      block.kind === "para"
        ? block.inlines.map(textOf)
        : block.items.flatMap((item) => item.map(textOf)),
    )
    .join("");

describe("parseInline", () => {
  it("turns a bracketed frame label into a chip and keeps the rest verbatim", () => {
    const segments = parseInline(
      "Dalilnya [QS. 2:255] jelas.",
      frameOf([passage("QS. 2:255")], "Dalilnya [QS. 2:255] jelas."),
    );
    expect(segments).toEqual([
      { kind: "text", text: "Dalilnya " },
      { kind: "citation", label: "QS. 2:255", citation: citation("QS. 2:255") },
      { kind: "text", text: " jelas." },
    ]);
  });

  it("falls back to the bare label when the model wrote no brackets", () => {
    const segments = parseInline(
      "Dalilnya QS. 2:255 jelas.",
      frameOf([passage("QS. 2:255")], "Dalilnya QS. 2:255 jelas."),
    );
    expect(segments).toContainEqual({
      kind: "citation",
      label: "QS. 2:255",
      citation: citation("QS. 2:255"),
    });
  });

  it("never invents a chip: a payload with no occurrence entry renders nothing", () => {
    const segments = parseInline("Tanpa sitasi.", frameOf([passage("QS. 2:255")], "Tanpa sitasi."));
    expect(segments).toEqual([{ kind: "text", text: "Tanpa sitasi." }]);
  });

  it("never invents a chip for a citation-shaped span the frame does not ground", () => {
    const text = "Dalilnya QS. 2:255 jelas.";
    const segments = parseInline(text, frameOf([passage("HR. Bukhari no. 735")], text));
    expect(segments).toEqual([{ kind: "text", text }]);
  });

  it("leaves non-citation brackets untouched ([Peringatan] is not a chip)", () => {
    const segments = parseInline(
      "[Peringatan] waspada.",
      frameOf([passage("QS. 2:255")], "[Peringatan] waspada."),
    );
    expect(segments).toEqual([{ kind: "text", text: "[Peringatan] waspada." }]);
  });

  it("locates multiple citations left-to-right; the leftmost wins overlaps", () => {
    const segments = parseInline(
      "[QS. 112:1] dan [QS. 2:255].",
      frameOf([passage("QS. 2:255"), passage("QS. 112:1")], "[QS. 112:1] dan [QS. 2:255]."),
    );
    expect(segments.filter((s) => s.kind === "citation").map((s) => s.label)).toEqual([
      "QS. 112:1",
      "QS. 2:255",
    ]);
  });

  // The grounded model still wraps spans in markdown; the card must render
  // them rich, never as literal asterisks.

  it("renders **QS. 2:255** as bold with the citation chip nested inside", () => {
    const segments = parseInline("**QS. 2:255**", frameOf([passage("QS. 2:255")], "**QS. 2:255**"));
    expect(segments).toEqual([
      {
        kind: "bold",
        children: [{ kind: "citation", label: "QS. 2:255", citation: citation("QS. 2:255") }],
      },
    ]);
  });

  it("renders bold text as a bold span when no citation matches", () => {
    const segments = parseInline("**Ayat Kursi** adalah perlindungan.", frameOf([]));
    expect(segments).toEqual([
      { kind: "bold", children: [{ kind: "text", text: "Ayat Kursi" }] },
      { kind: "text", text: " adalah perlindungan." },
    ]);
  });

  it("renders *emphasis* and _emphasis_ as em spans", () => {
    expect(parseInline("*ayat takhta*", frameOf([]))).toEqual([
      { kind: "em", children: [{ kind: "text", text: "ayat takhta" }] },
    ]);
    expect(parseInline("_ayat takhta_", frameOf([]))).toEqual([
      { kind: "em", children: [{ kind: "text", text: "ayat takhta" }] },
    ]);
  });

  it("renders ***bold italic*** as bold wrapping em (no leaked asterisk)", () => {
    expect(parseInline("***penting sekali***", frameOf([]))).toEqual([
      {
        kind: "bold",
        children: [{ kind: "em", children: [{ kind: "text", text: "penting sekali" }] }],
      },
    ]);
    expect(
      parseInline("***QS. 2:255***", frameOf([passage("QS. 2:255")], "***QS. 2:255***")),
    ).toEqual([
      {
        kind: "bold",
        children: [
          {
            kind: "em",
            children: [{ kind: "citation", label: "QS. 2:255", citation: citation("QS. 2:255") }],
          },
        ],
      },
    ]);
  });

  it("renders bold containing emphasis (**a *b* c**) without leaking its markers", () => {
    expect(parseInline("**kalam *masyhur* mazhab**", frameOf([]))).toEqual([
      {
        kind: "bold",
        children: [
          { kind: "text", text: "kalam " },
          { kind: "em", children: [{ kind: "text", text: "masyhur" }] },
          { kind: "text", text: " mazhab" },
        ],
      },
    ]);
  });

  it("never leaves a literal marker on a well-formed span, including span interiors", () => {
    const text = "**QS. 2:255** dan ***penting sekali*** dalam *ayat takhta* / _surah_.";
    const segments = parseInline(text, frameOf([passage("QS. 2:255")], text));
    const literals = segments.map(textOf).join("");
    expect(literals).not.toContain("*");
    expect(literals).not.toContain("_surah_");
  });

  it("keeps arithmetic and snake_case verbatim (no span around a space or word char)", () => {
    const text = "Hasil 2 * 3 * 4 = 24 dan nilai awal_x_akhir tetap.";
    expect(parseInline(text, frameOf([]))).toEqual([{ kind: "text", text }]);
  });

  it("leaves an unclosed marker verbatim instead of guessing", () => {
    const text = "Jawaban **penting tanpa penutup.";
    expect(parseInline(text, frameOf([]))).toEqual([{ kind: "text", text }]);
  });
});

describe("renderBodyBlocks", () => {
  it("groups consecutive bullet lines into one unordered list block", () => {
    const blocks = renderBodyBlocks(
      "- Allah Mahahidup\n- Penjaga segala sesuatu\n\nParagraf penutup.",
      frameOf([]),
    );
    expect(blocks).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [
          [{ kind: "text", text: "Allah Mahahidup" }],
          [{ kind: "text", text: "Penjaga segala sesuatu" }],
        ],
      },
      { kind: "para", inlines: [{ kind: "text", text: "Paragraf penutup." }] },
    ]);
  });

  it("tells ordered from unordered bullets and groups each kind separately", () => {
    const blocks = renderBodyBlocks("1. Rukun pertama\n2) Rukun kedua\n- catatan", frameOf([]));
    expect(
      blocks.map((b) => ({ kind: b.kind, ordered: b.kind === "list" ? b.ordered : null })),
    ).toEqual([
      { kind: "list", ordered: true },
      { kind: "list", ordered: false },
    ]);
  });

  it("keeps a citation chip and bold span working inside a list item", () => {
    const blocks = renderBodyBlocks(
      "- **Allah** Mahahidup [QS. 2:255]",
      frameOf([passage("QS. 2:255")], "- **Allah** Mahahidup [QS. 2:255]"),
    );
    expect(blocks).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [
          [
            { kind: "bold", children: [{ kind: "text", text: "Allah" }] },
            { kind: "text", text: " Mahahidup " },
            { kind: "citation", label: "QS. 2:255", citation: citation("QS. 2:255") },
          ],
        ],
      },
    ]);
  });

  it("renders a marker-free body as a single paragraph, newlines preserved", () => {
    const body = "Baris pertama\nBaris kedua.";
    expect(renderBodyBlocks(body, frameOf([]))).toEqual([
      { kind: "para", inlines: [{ kind: "text", text: body }] },
    ]);
  });
});

/**
 * The shapes the recorded Golden Set answer and the folded-spelling answer put on
 * the wire. The frame is derived from the citation scan, so these cases fail
 * both when the server's span overruns the address and when the card stops
 * placing a range the server emits.
 */
describe("renderBodyBlocks over the server's own occurrence frames", () => {
  it("places all four chips on the Golden Set Ayat Kursi answer's shapes (gs-v0-001)", () => {
    const answer =
      "Ayat Kursi adalah **QS. 2:255**. Ayat ini disebut lagi dalam **[QS. 2:255]**, " +
      "juga [HR. Abu Dawud no. 1460] dan [HR. Muslim no. 1885].";
    const frame = frameOf(
      [passage("QS. 2:255"), passage("HR. Abu Dawud no. 1460"), passage("HR. Muslim no. 1885")],
      answer,
    );
    expect(frame.occurrences).toHaveLength(4);

    const blocks = renderBodyBlocks(answer, frame);
    expect(blockChips(blocks).map((chip) => chip.label)).toEqual([
      "QS. 2:255",
      "QS. 2:255",
      "HR. Abu Dawud no. 1460",
      "HR. Muslim no. 1885",
    ]);
    // The first chip sits inside the bold run the answer wrapped it in.
    const first = blocks[0];
    const inlines = first?.kind === "para" ? first.inlines : [];
    expect(inlines[1]).toMatchObject({
      kind: "bold",
      children: [{ kind: "citation", label: "QS. 2:255" }],
    });
    expect(blockText(blocks)).not.toContain("*");
  });

  it("places the chip of a folded spelling whose span ends at a bold run and a colon", () => {
    const answer =
      "Yang membatalkan wudu: **hr. bukhari no. 2056**: menyentuh kemaluan, " +
      "dan **jilid 1, hal. 34**.";
    const frame = frameOf([passage("HR. Bukhari no. 2056"), passage("Jilid 1, Hal. 34")], answer);
    expect(frame.occurrences).toHaveLength(2);

    const blocks = renderBodyBlocks(answer, frame);
    expect(blockChips(blocks).map((chip) => chip.label)).toEqual([
      "HR. Bukhari no. 2056",
      "Jilid 1, Hal. 34",
    ]);
    // The colon written after the closing marker stays ordinary text: the span
    // ends at the address, not at the marker or the tail the token absorbed.
    expect(blockText(blocks)).toContain(": menyentuh");
    expect(blockText(blocks)).not.toContain("*");
  });
});

// The trailing rule run — the shapes, orders, and repeats of `[warning]`,
// `[disclaimer]`, and the ADR-0073 MT label — has its own spec:
// `chat-render.dhaif-tail.test.ts`.
describe("splitAnswerBlocks", () => {
  it("peels the disclaimer into its own block (ID copy)", () => {
    const disclaimer = "Jawaban ini bukan fatwa; rujuk ulama untuk keputusan hukum.";
    const split = splitAnswerBlocks(`Jawaban singkat.\n\n${disclaimer}`);
    expect(split.body).toBe("Jawaban singkat.");
    expect(split.disclaimer).toBe(disclaimer);
    expect(split.warning).toBeNull();
  });

  it("peels warning then disclaimer (EN copy) in one pass", () => {
    const warning =
      "[Warning] The cited hadith is graded weak (dhaif); it may not be used as a primary proof.";
    const disclaimer = "This answer is not a fatwa; consult a scholar for legal rulings.";
    const split = splitAnswerBlocks(["Jawaban.", warning, disclaimer].join("\n\n"));
    expect(split.body).toBe("Jawaban.");
    expect(split.warning).toBe(warning);
    expect(split.disclaimer).toBe(disclaimer);
  });

  it("keeps an answer with no trailing rule paragraphs intact", () => {
    const split = splitAnswerBlocks("Jawaban pertama.\n\nJawaban kedua.");
    expect(split).toEqual({
      body: "Jawaban pertama.\n\nJawaban kedua.",
      warning: null,
      disclaimer: null,
    });
  });

  it("does not peel a long paragraph that merely mentions the phrase", () => {
    const prose = `${DISCLAIMER_MARKERS[0]} — dan ulasan panjang ${"x".repeat(300)}`;
    expect(splitAnswerBlocks(`Jawaban.\n\n${prose}`).disclaimer).toBeNull();
  });

  it("the MT label stays the language-invariant ADR-0073 constant", () => {
    expect(MACHINE_TRANSLATION_LABEL).toBe("Terjemahan mesin — lihat teks Arab asli");
    expect(WARNING_MARKERS).toEqual(["[Peringatan]", "[Warning]"]);
  });
});
