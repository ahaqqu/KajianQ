import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { KitabParseError } from "./kitab-error";
import { cleanKitabText, lexKitabText } from "./kitab-markdown";

/**
 * The mARkdown lexer against REAL excerpts of the staged Al-Umm transcription
 * (Shamela book 1655, Dār al-Maʿrifa 1410 H) and against synthetic lines for the
 * shapes the excerpt does not happen to carry.
 *
 * The properties under test are the ones a wrong reading would silently corrupt:
 * a page marker is a milestone and never body text, a wrapped heading is read
 * whole, and a line the format does not define fails the lex instead of
 * vanishing from the corpus.
 */

const FIXTURES = resolve(import.meta.dirname, "fixtures/kitab");
const read = (name: string) => readFile(resolve(FIXTURES, name), "utf8");

describe("kitab mARkdown lexer", () => {
  it("reads the real opening excerpt: metadata, page milestones, headings and paragraphs", async () => {
    const lex = lexKitabText(await read("al-umm-opening.txt"));

    // The header block is metadata, never body text.
    expect(lex.meta.present).toBe(true);
    expect(lex.meta.publisher).toContain("المعرفة");
    expect(lex.meta.editionStatement).toContain("1410");
    expect(lex.meta.volumeStatement).toBe("8");
    expect(lex.meta.authorDiedHijri).toBe(204);

    const pages = lex.marks.filter((m) => m.kind === "page");
    expect(pages.map((p) => (p.kind === "page" ? `${p.volume}:${p.page}` : ""))).toEqual([
      "0:0",
      "1:16",
      "1:17",
    ]);
    const headings = lex.marks.filter((m) => m.kind === "heading");
    expect(headings.map((h) => (h.kind === "heading" ? h.label : ""))).toEqual([
      "كتاب الطهارة",
      "الماء الذي ينجس والذي لا ينجس",
      "الماء الراكد",
    ]);
    // No marker line reached the reading track.
    for (const mark of lex.marks) {
      if (mark.kind !== "text") continue;
      expect(mark.text).not.toContain("PageV");
      expect(mark.text).not.toContain("~~");
    }
  });

  it("keeps the raw span verbatim beside the cleaned reading track", async () => {
    const lex = lexKitabText(await read("al-umm-opening.txt"));
    const withFolio = lex.marks.find((m) => m.kind === "text" && m.raw.includes("ms0001"));
    expect(withFolio?.kind).toBe("text");
    if (withFolio?.kind !== "text") return;
    // The folio marker is the digitization's, not the work's words.
    expect(withFolio.text).not.toContain("ms0001");
    expect(withFolio.raw).toContain("ms0001");
    expect(withFolio.raw).toContain("~~");
  });

  it("strips depth pipes and escaped markup from a heading label", () => {
    const lex = lexKitabText(
      "### ||| حديث السقيفة\n### || تعريف النفس&lt;/\n# نص\n# PageV01P001\n",
    );
    const labels = lex.marks
      .filter((mark) => mark.kind === "heading")
      .map((mark) => (mark.kind === "heading" ? mark.label : ""));
    expect(labels).toEqual(["حديث السقيفة", "تعريف النفس"]);
  });

  it("does not let an unmatched bracket swallow the body text after a heading", () => {
    const lex = lexKitabText("### | [باب بلا إغلاق\n# نص أول\n# نص ثانٍ\n# PageV01P001\n");
    const labels = lex.marks
      .filter((mark) => mark.kind === "heading")
      .map((mark) => (mark.kind === "heading" ? mark.label : ""));
    expect(labels).toEqual(["باب بلا إغلاق"]);
    expect(lex.marks.filter((mark) => mark.kind === "text")).toHaveLength(2);
  });

  it("reads a wrapped heading closed by the paragraph that carries the bracket", () => {
    const lex = lexKitabText("### | [أكل الضب\n# ع]</span>\n# نص\n# PageV01P001\n");
    const labels = lex.marks
      .filter((mark) => mark.kind === "heading")
      .map((mark) => (mark.kind === "heading" ? mark.label : ""));
    expect(labels).toEqual(["أكل الضب ع"]);
    expect(lex.marks.filter((mark) => mark.kind === "text")).toHaveLength(1);
  });

  it("reads a heading the conversion wrapped across lines as one heading", async () => {
    const lex = lexKitabText(await read("al-umm-heading-continuation.txt"));
    const headings = lex.marks.filter((m) => m.kind === "heading");
    expect(headings).toHaveLength(1);
    const label = headings[0]?.kind === "heading" ? headings[0].label : "";
    expect(label).toContain("باب الشهادة");
    expect(label).toContain("الإقرار بالرضاع");
    // Neither the wrapping bracket nor the stray markup survives into the label.
    expect(label).not.toContain("[");
    expect(label).not.toContain("span");
  });

  it("drops a heading that carries no label instead of opening an anonymous bab", () => {
    const lex = lexKitabText("### | \n### | [كتاب الطهارة]\n# text\n");
    expect(lex.marks.filter((m) => m.kind === "heading")).toHaveLength(1);
    expect(lex.stats.emptyHeadings).toBe(1);
  });

  it("ends the paragraph at an inline page marker and keeps the marker out of the text", () => {
    const lex = lexKitabText("# قال الشافعي PageV08P091 ms3959\n");
    // The marker closes the page the words before it are printed on, so the text
    // mark comes first and the marker closes it.
    expect(lex.marks.map((m) => m.kind)).toEqual(["text", "page"]);
    expect(lex.marks[1]).toMatchObject({ kind: "page", volume: 8, page: 91 });
    const text = lex.marks[0];
    expect(text?.kind === "text" ? text.text : "").toBe("قال الشافعي");
  });

  it("gives the remainder an inline marker splits off its own raw span", () => {
    // The after-half belongs to the new page, and its raw must be the bytes it
    // was read from — an empty raw would write evidence the reader cannot audit.
    const lex = lexKitabText("# جزء أول PageV01P002 جزء ثانٍ\n# فقرة جديدة\n");
    const texts = lex.marks.filter((m) => m.kind === "text");
    expect(texts.map((m) => (m.kind === "text" ? m.text : ""))).toEqual([
      "جزء أول",
      "جزء ثانٍ",
      "فقرة جديدة",
    ]);
    expect(texts[0]?.kind === "text" ? texts[0].raw.trim() : "").toBe("# جزء أول");
    expect(texts[1]?.kind === "text" ? texts[1].raw.trim() : "").toBe("جزء ثانٍ");
    for (const mark of texts) {
      if (mark.kind !== "text") continue;
      expect(mark.raw.trim().length).toBeGreaterThan(0);
    }
  });

  it("refuses marker-shaped text it cannot read as a page marker", () => {
    // A malformed marker must never become a citable paragraph, and the pages
    // after it must never inherit the previous page through the lexer's silence.
    for (const [source, line] of [
      ["# PageV1P016\n", 1],
      ["# pagev01p016\n", 1],
      ["# PageV01P12345\n", 1],
      ["# نص قبل PageV1P002 نص بعد\n", 1],
    ] as const) {
      let error: unknown;
      try {
        lexKitabText(source);
      } catch (e) {
        error = e;
      }
      expect(error, source).toBeInstanceOf(KitabParseError);
      expect((error as KitabParseError).reason, source).toBe("unclassified-line");
      expect((error as KitabParseError).line, source).toBe(line);
    }
  });

  it("advances the page at a canonical inline marker instead of keeping the previous one", () => {
    const lex = lexKitabText("# PageV01P001\n# قبل PageV01P002 بعد\n# تالٍ\n");
    const pages = lex.marks.filter((m) => m.kind === "page");
    expect(pages.map((m) => (m.kind === "page" ? `${m.volume}:${m.page}` : ""))).toEqual([
      "1:1",
      "1:2",
    ]);
  });

  it("starts a paragraph from a leading continuation line rather than losing it", () => {
    const lex = lexKitabText("~~أرضعت.\n");
    expect(lex.marks).toHaveLength(1);
    expect(lex.marks[0]?.kind === "text" ? lex.marks[0].text : "").toBe("أرضعت.");
    expect(lex.stats.continuations).toBe(1);
  });

  it("refuses a line the format does not define, with its line number", () => {
    let error: unknown;
    try {
      lexKitabText("an unmarked line the format does not define\n");
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(KitabParseError);
    expect((error as KitabParseError).reason).toBe("unclassified-line");
    expect((error as KitabParseError).line).toBe(1);
  });

  it("reads a chapter title printed in the text stream as a heading, not a paragraph", () => {
    // The al-Jāmiʿ al-Kabīr transcriptions print every chapter title this way;
    // read as body text, such a work would have no structure at all.
    const lex = lexKitabText("# | كتاب العلم\n# | الباب الأول في العلم\n# نص الفصل\n");
    const headings = lex.marks.filter((m) => m.kind === "heading");
    expect(headings.map((h) => (h.kind === "heading" ? h.label : ""))).toEqual([
      "كتاب العلم",
      "الباب الأول في العلم",
    ]);
    expect(lex.stats.paragraphs).toBe(1);
  });

  it("joins a chapter title's wrapped continuation line instead of writing it as a passage", () => {
    const lex = lexKitabText("# | 1 ( 1 باب ما كان عليه الناس من\n~~الجهل والضلالة )\n# نص\n");
    const headings = lex.marks.filter((m) => m.kind === "heading");
    expect(headings).toHaveLength(1);
    const label = headings[0]?.kind === "heading" ? headings[0].label : "";
    expect(label).toContain("الجهل والضلالة");
    expect(lex.marks.filter((m) => m.kind === "text")).toHaveLength(1);
  });

  it("takes a paragraph separator with no text as one, not as a line it cannot place", () => {
    const lex = lexKitabText("# | كتاب\n#\n# نص\n");
    expect(lex.stats.emptyParagraphs).toBe(1);
    expect(lex.marks.filter((m) => m.kind === "text")).toHaveLength(1);
  });

  it("reads a page marker whose page number runs past three digits", () => {
    // A printed page 1004 is four digits; the marker still closes the page.
    const lex = lexKitabText("# | كتاب\n~~383 PageV02P1004\n");
    const pages = lex.marks.filter((m) => m.kind === "page");
    expect(pages.map((p) => (p.kind === "page" ? `${p.volume}:${p.page}` : ""))).toEqual([
      "2:1004",
    ]);
    const texts = lex.marks.filter((m) => m.kind === "text");
    expect(texts.map((t) => (t.kind === "text" ? t.text : ""))).toEqual(["383"]);
  });

  it("reads a page marker printed without its prefix, and counts it", () => {
    const lex = lexKitabText("# | كتاب\n# نص\nPageV01P002\n");
    const pages = lex.marks.filter((m) => m.kind === "page");
    expect(pages.map((p) => (p.kind === "page" ? `${p.volume}:${p.page}` : ""))).toEqual(["1:2"]);
    expect(lex.stats.barePageMarkers).toBe(1);
  });

  it("ends the text at each of two inline markers on one line, keeping both pages", () => {
    // A line can carry two markers with words between them; stopping at the
    // first would lose the second page the words are printed on.
    const lex = lexKitabText("# | كتاب\n~~PageV01P239 وعشرين من رمضان PageV01P240\n");
    const pages = lex.marks.filter((m) => m.kind === "page");
    expect(pages.map((p) => (p.kind === "page" ? `${p.volume}:${p.page}` : ""))).toEqual([
      "1:239",
      "1:240",
    ]);
    const texts = lex.marks.filter((m) => m.kind === "text");
    expect(texts.map((t) => (t.kind === "text" ? t.text : ""))).toEqual(["وعشرين من رمضان"]);
  });

  it("cleans only the digitization's residue, never the work's words", () => {
    expect(cleanKitabText("قال  الله </span> PageV01P016 ms0004 عز وجل")).toBe("قال الله عز وجل");
    // The edition's own verse reference is part of the passage.
    expect(cleanKitabText("[المائدة: 6] الآية")).toBe("[المائدة: 6] الآية");
  });
});
