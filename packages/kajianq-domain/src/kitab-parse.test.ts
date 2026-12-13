import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { KitabParseError } from "./kitab-error";
import { parseKitabText } from "./kitab-parse";

/**
 * The page-bound document model, read from REAL excerpts of the staged Al-Umm
 * transcription plus malformed variants built from the same bytes.
 *
 * The invariant under test is the product's promise: every passage names the
 * printed volume and page it sits on, and a transcription that cannot be bound
 * to a page is refused rather than ingested with a plausible-looking page one.
 */

const FIXTURES = resolve(import.meta.dirname, "fixtures/kitab");
const read = (name: string) => readFile(resolve(FIXTURES, name), "utf8");

/** Everything the parser reads, minus the file's own page milestones. */
function withoutPageMarkers(source: string): string {
  return source
    .split("\n")
    .filter((line) => !/^#\s*PageV\d{2,3}P\d{3}\s*$/u.test(line))
    .join("\n");
}

function parseFailure(
  source: string,
  options?: Parameters<typeof parseKitabText>[2],
): KitabParseError {
  try {
    parseKitabText(source, "al-umm", options);
  } catch (error) {
    if (error instanceof KitabParseError) return error;
    throw error;
  }
  throw new Error("expected the parser to refuse this transcription");
}

describe("kitab document parse", () => {
  it("binds every passage to the page whose closing marker follows it", async () => {
    const parsed = parseKitabText(await read("al-umm-opening.txt"), "al-umm");

    expect(parsed.stats.pages).toBe(2);
    expect(parsed.editionConfirmed).toBe(true);
    // The (volume, page) pair never runs backwards through the document.
    let last = { volume: 0, page: 0 };
    for (const passage of parsed.passages) {
      const forward =
        passage.volume > last.volume ||
        (passage.volume === last.volume && passage.page >= last.page);
      expect(forward).toBe(true);
      last = { volume: passage.volume, page: passage.page };
    }
    // The opening is closed by page 16 and the last excerpt text by page 17.
    expect(parsed.passages[0]?.volume).toBe(1);
    expect(parsed.passages[0]?.page).toBe(16);
    expect(parsed.passages.at(-1)?.page).toBe(17);
  });

  it("anchors a section to its first citable passage, never the volume-0 placeholder", () => {
    const parsed = parseKitabText(
      "# PageV00P000\n### | [كتاب الطهارة]\n# نص أول\n# PageV00P001\n# نص ثانٍ\n# PageV01P001\n",
      "al-umm",
    );
    // The uncitable opening keeps its placeholder binding; the section anchor
    // skips it for the first page a citation can name.
    expect(parsed.passages[0]).toMatchObject({ volume: 0, page: 1, citable: false });
    expect(parsed.passages[1]).toMatchObject({ volume: 1, page: 1, citable: true });
    expect(parsed.sections[0]).toMatchObject({ volume: 1, page: 1 });
  });

  it("leaves a section unanchored rather than fabricating a volume-0 page", () => {
    // A citable prelude keeps the file above the coverage floor; the section
    // itself has no citable passage, so it must stay unanchored.
    const parsed = parseKitabText(
      [
        "### | [كتاب الطهارة]",
        "# نص",
        "# PageV00P005",
        "# PageV01P001",
        "### | [كتاب آخر]",
        `# ${"كلمة ".repeat(60)}`,
        "# PageV01P002",
      ].join("\n"),
      "al-umm",
    );
    expect(parsed.sections[0]).toMatchObject({ volume: 0, page: 0 });
    expect(parsed.sections[1]).toMatchObject({ volume: 1, page: 2 });
  });

  it("keeps two fragments of one printed paragraph on their own pages", async () => {
    const parsed = parseKitabText(await read("al-umm-opening.txt"), "al-umm");
    const after = parsed.passages.findIndex((p) => p.text.startsWith("الآدميون من ماء شجر"));
    // The marker falls mid-sentence in the print, so the sentence is two passages
    // and each half is cited to the page it is printed on.
    expect(after).toBeGreaterThan(0);
    const second = parsed.passages[after];
    const first = parsed.passages[after - 1];
    expect(first?.text.endsWith("فأما ما اعتصره")).toBe(true);
    // The marker falls after the first half, so it closes page 16; the second
    // half is closed by the next marker, page 17.
    expect(first?.page).toBe(16);
    expect(second?.page).toBe(17);
    expect(first?.raw).not.toContain("PageV");
    expect(second?.raw).not.toContain("PageV");
  });

  it("nests a passage under its bab and that bab under its kitab", async () => {
    const parsed = parseKitabText(await read("al-umm-opening.txt"), "al-umm");
    const kinds = parsed.sections.map((s) => s.kind);
    expect(kinds).toEqual(["kitab", "bab", "bab"]);
    const kitab = parsed.sections[0];
    const bab = parsed.sections[1];
    expect(kitab?.label).toBe("كتاب الطهارة");
    expect(bab?.kitab).toBe("كتاب الطهارة");
    expect(bab?.label).toBe("الماء الذي ينجس والذي لا ينجس");

    const underBab = parsed.passages.filter((p) => p.sectionSeq === bab?.seq);
    expect(underBab.length).toBeGreaterThan(0);
    for (const passage of underBab) expect(passage.kitab).toBe("كتاب الطهارة");
  });

  it("binds the opening to the page its closing marker names, not to page zero", async () => {
    const parsed = parseKitabText(await read("al-umm-opening.txt"), "al-umm");
    // Nothing in this excerpt is unnumbered: the opening's closing marker is
    // page 16, so the basmala and the first transmissions are citable there.
    expect(parsed.passages.filter((passage) => !passage.citable)).toHaveLength(0);
    expect(parsed.stats.unpagedPassages).toBe(0);
    const basmala = parsed.passages.find((passage) => passage.text === "بسم الله الرحمن الرحيم");
    expect(basmala?.volume).toBe(1);
    expect(basmala?.page).toBe(16);
    expect(basmala?.citable).toBe(true);
  });

  it("reads a wrapped heading as the one section it was printed as", () => {
    // The real bytes of the wrapped heading, with the page marker that closes it:
    // a `### |` line and a `# ` line that belong to the same heading, plus the
    // stray markup the conversion left after it.
    const parsed = parseKitabText(
      "### | [باب الشهادة و\n### | الإقرار بالرضاع]\n# </span>\n# نص الباب\n# PageV05P035\n",
      "al-umm",
    );
    expect(parsed.editionConfirmed).toBe(false);
    expect(parsed.sections).toHaveLength(1);
    expect(parsed.sections[0]?.label).toContain("الإقرار بالرضاع");
    expect(parsed.sections[0]?.kind).toBe("bab");
    expect(parsed.passages).toHaveLength(1);
    expect(parsed.passages[0]?.volume).toBe(5);
    expect(parsed.passages[0]?.page).toBe(35);
  });

  it("refuses a slice that begins mid-bab, so a fragment is never a whole work", async () => {
    // The continuation excerpt is real bytes that start inside a section: the
    // text above the first heading belongs to a bab the slice does not carry.
    const failure = parseFailure(await read("al-umm-heading-continuation.txt"));
    expect(failure.reason).toBe("unheaded-text");
    expect(failure.line).toBe(2);
  });

  it("binds body text that precedes the first marker to that marker's page", () => {
    // The producer closes a page with its marker, so text before the first marker
    // is that marker's page, not an uncitable preface.
    const parsed = parseKitabText(
      "### | [كتاب الصلاة]\n# نص قبل أول علامة\n# PageV01P005\n",
      "al-umm",
    );
    expect(parsed.passages).toHaveLength(1);
    expect(parsed.passages[0]?.volume).toBe(1);
    expect(parsed.passages[0]?.page).toBe(5);
    expect(parsed.passages[0]?.citable).toBe(true);
  });

  it("binds front matter above the first heading to section zero, not to a bab", () => {
    const parsed = parseKitabText(
      "#META# 020.BookTITLE\t:: الأم\n#META# 022.BookVOLS\t:: 8\n#META#Header#End#\n# عنوان المقدمة\n# PageV01P001\n# | كتاب الطهارة\n# نص\n# PageV01P002\n",
      "al-umm",
    );
    // The title page has a page but no bab; the chunker quarantines it by name.
    expect(parsed.stats.unheadedOpeningPassages).toBe(1);
    expect(parsed.passages[0]).toMatchObject({ sectionSeq: 0, sectionVolume: 0, section: "" });
    expect(parsed.passages[0]?.citable).toBe(true);
    expect(parsed.sections).toHaveLength(1);
  });

  it("opens a section from a chapter title printed in the text stream", () => {
    const parsed = parseKitabText("# PageV01P001\n# | كتاب العلم\n# نص\n# PageV01P002\n", "al-umm");
    expect(parsed.sections.map((section) => section.kind)).toEqual(["kitab"]);
    expect(parsed.sections[0]?.label).toBe("كتاب العلم");
  });

  it("refuses body text that no page marker closes", () => {
    const failure = parseFailure("# PageV01P016\n### | [كتاب الصلاة]\n# نص بلا علامة خاتمة\n");
    expect(failure.reason).toBe("unpaged-text");
    expect(failure.line).toBe(3);
  });

  it("refuses the real excerpt once its page markers are removed", async () => {
    const stripped = withoutPageMarkers(await read("al-umm-opening.txt"));
    expect(parseFailure(stripped).reason).toBe("no-pages");
  });

  it("refuses a marker that runs backwards", () => {
    const failure = parseFailure("# PageV01P017\n# PageV01P016\n# text\n");
    expect(failure.reason).toBe("page-order");
  });

  it("refuses body text that belongs to no heading", () => {
    const failure = parseFailure("# PageV01P016\n# body text under no bab\n");
    expect(failure.reason).toBe("unheaded-text");
  });

  it("refuses a transcription whose header records a different edition", async () => {
    const source = await read("al-umm-opening.txt");
    const wrongPublisher = source.replace(
      "#META# 043.EdPUBLISHER\t:: دار المعرفة - بيروت",
      "#META# 043.EdPUBLISHER\t:: دار الكتب العلمية",
    );
    expect(wrongPublisher).not.toBe(source);
    expect(parseFailure(wrongPublisher).reason).toBe("edition-mismatch");

    const wrongVolumes = source.replace("#META# 022.BookVOLS\t:: 8", "#META# 022.BookVOLS\t:: 9");
    expect(wrongVolumes).not.toBe(source);
    expect(parseFailure(wrongVolumes).reason).toBe("edition-mismatch");
  });

  it("binds a paragraph split by an inline marker to the two pages it closes", () => {
    const parsed = parseKitabText(
      "### | [كتاب الصلاة]\n# قبل PageV01P002 بعد\n# PageV01P003\n",
      "al-umm",
    );
    // The words before the marker are page 2; the words after it are page 3.
    expect(parsed.passages.map((p) => `${p.volume}:${p.page}:${p.text}`)).toEqual([
      "1:2:قبل",
      "1:3:بعد",
    ]);
  });

  it("binds a two-page excerpt by its closing markers, one page off the old direction", () => {
    // The guard against a reversed binding: under "the marker above", these
    // expectations would be 16 and 17, so the inversion fails loudly.
    const parsed = parseKitabText(
      "# PageV01P016\n### | [كتاب الصلاة]\n# نص الصفحة الأولى\n# PageV01P017\n# نص الصفحة الثانية\n# PageV01P018\n",
      "al-umm",
    );
    expect(parsed.passages.map((p) => `${p.volume}:${p.page}`)).toEqual(["1:17", "1:18"]);
    expect(parsed.passages.map((p) => p.text)).toEqual(["نص الصفحة الأولى", "نص الصفحة الثانية"]);
  });

  it("requires a confirming header on the ingestion path", () => {
    const headerless = "# PageV01P001\n### | [كتاب الصلاة]\n# نص\n# PageV01P002\n";
    // A snippet may be read without a header; the path that writes rows may not.
    expect(parseKitabText(headerless, "al-umm").editionConfirmed).toBe(false);
    expect(parseFailure(headerless, { requireEdition: true }).reason).toBe("edition-unconfirmed");
  });

  it("reports the volumes it saw and refuses one the edition does not declare", () => {
    const outside = parseFailure("### | [كتاب الصلاة]\n# نص\n# PageV09P001\n");
    expect(outside.reason).toBe("volume-coverage");
    expect(outside.message).toContain("volume 9");

    const skipped = parseKitabText(
      "### | [كتاب الصلاة]\n# نص\n# PageV01P001\n# نص ٣\n# PageV03P001\n",
      "al-umm",
    );
    expect(skipped.stats.volumes).toEqual([1, 3]);
    expect(skipped.stats.missingVolumes).toEqual([2, 4, 5, 6, 7, 8]);
  });

  it("refuses a declared volume with no marker when the whole work is required", () => {
    const skipped = "### | [كتاب الصلاة]\n# نص\n# PageV01P001\n# نص ٣\n# PageV03P001\n";
    const failure = parseFailure(skipped, { requireVolumes: true });
    expect(failure.reason).toBe("volume-coverage");
    expect(failure.message).toContain("2, 4, 5, 6, 7, 8");
    // A body whose only marker is the volume-0 placeholder has no printable
    // page at all, so it is refused before the volume gate.
    const placeholderOnly = parseFailure("### | [كتاب الطهارة]\n# نص\n# PageV00P001\n", {
      requireVolumes: true,
    });
    expect(placeholderOnly.reason).toBe("no-pages");
    const missingFirst = parseFailure("### | [كتاب الطهارة]\n# نص\n# PageV02P001\n", {
      requireVolumes: true,
    });
    expect(missingFirst.reason).toBe("volume-coverage");
    expect(missingFirst.message).toContain("1, 3, 4, 5, 6, 7, 8");
  });

  it("refuses a transcription that carries no heading at all", () => {
    const failure = parseFailure("# PageV01P016\n# body text with no heading\n");
    expect(failure.reason).toBe("unheaded-text");
    expect(parseFailure("# PageV01P016\n").reason).toBe("no-headings");
  });
});
