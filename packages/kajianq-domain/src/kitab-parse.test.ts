import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { KitabParseError } from "./kitab-markdown";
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
  it("binds every passage to the volume and page of the marker before it", async () => {
    const parsed = parseKitabText(await read("al-umm-opening.txt"), "al-umm");

    expect(parsed.stats.pages).toBe(3);
    expect(parsed.editionConfirmed).toBe(true);
    // A passage's page is never ahead of the marker that opened it, and the
    // (volume, page) pair never runs backwards through the document.
    let last = { volume: 0, page: 0 };
    for (const passage of parsed.passages) {
      const forward =
        passage.volume > last.volume ||
        (passage.volume === last.volume && passage.page >= last.page);
      expect(forward).toBe(true);
      last = { volume: passage.volume, page: passage.page };
    }
    expect(new Set(parsed.passages.map((p) => `${p.volume}:${p.page}`))).toContain("1:17");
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
    expect(first?.page).toBe(0);
    expect(second?.page).toBe(16);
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

  it("marks the unnumbered opening pages as front matter, never as a citable page", async () => {
    const parsed = parseKitabText(await read("al-umm-opening.txt"), "al-umm");
    const frontMatter = parsed.passages.filter((p) => !p.citable);
    expect(frontMatter.length).toBeGreaterThan(0);
    for (const passage of frontMatter) expect(passage.volume).toBe(0);
    expect(parsed.stats.unpagedOpeningPassages).toBe(frontMatter.length);
  });

  it("reads a wrapped heading as the one section it was printed as", () => {
    // The real bytes of the wrapped heading, with the page marker that opens it:
    // a `### |` line and a `# ` line that belong to the same heading, plus the
    // stray markup the conversion left after it.
    const parsed = parseKitabText(
      "# PageV05P035\n### | [باب الشهادة و\n### | الإقرار بالرضاع]\n# </span>\n# نص الباب\n",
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

  it("refuses body text that precedes every page marker (it must not become page 1)", () => {
    const failure = parseFailure("# body text with no page marker above it\n# PageV01P001\n");
    expect(failure.reason).toBe("unpaged-text");
    expect(failure.line).toBe(1);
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

  it("moves a passage after a canonical inline marker to the new page", () => {
    const parsed = parseKitabText(
      "# PageV01P001\n### | [كتاب الصلاة]\n# قبل PageV01P002 بعد\n# تالٍ\n",
      "al-umm",
    );
    expect(parsed.passages.map((p) => `${p.page}:${p.text}`)).toEqual(["1:قبل", "2:بعد", "2:تالٍ"]);
  });

  it("requires a confirming header on the ingestion path", () => {
    const headerless = "# PageV01P001\n### | [كتاب الصلاة]\n# نص\n";
    // A snippet may be read without a header; the path that writes rows may not.
    expect(parseKitabText(headerless, "al-umm").editionConfirmed).toBe(false);
    expect(parseFailure(headerless, { requireEdition: true }).reason).toBe("edition-unconfirmed");
  });

  it("reports the volumes it saw and refuses one the edition does not declare", () => {
    const outside = parseFailure("# PageV09P001\n### | [كتاب الصلاة]\n# نص\n");
    expect(outside.reason).toBe("volume-coverage");
    expect(outside.message).toContain("volume 9");

    const skipped = parseKitabText(
      "# PageV01P001\n### | [كتاب الصلاة]\n# نص\n# PageV03P001\n# نص ٣\n",
      "al-umm",
    );
    expect(skipped.stats.volumes).toEqual([1, 3]);
    expect(skipped.stats.missingVolumes).toEqual([2, 4, 5, 6, 7, 8]);
  });

  it("refuses a declared volume with no marker when the whole work is required", () => {
    const skipped = "# PageV01P001\n### | [كتاب الصلاة]\n# نص\n# PageV03P001\n# نص ٣\n";
    const failure = parseFailure(skipped, { requireVolumes: true });
    expect(failure.reason).toBe("volume-coverage");
    expect(failure.message).toContain("2, 4, 5, 6, 7, 8");
    // A transcription numbering its first volume V00 has no volume 1 marker, so
    // the whole-work gate refuses it instead of quarantining a volume as opening.
    const zeroFailure = parseFailure("# PageV00P001\n### | [كتاب الطهارة]\n# نص\n", {
      requireVolumes: true,
    });
    expect(zeroFailure.reason).toBe("volume-coverage");
    expect(zeroFailure.message).toContain("1, 2, 3, 4, 5, 6, 7, 8");
  });

  it("refuses a transcription that carries no heading at all", () => {
    const failure = parseFailure("# PageV01P016\n# body text with no heading\n");
    // Text before the first heading is the failure it reports first.
    expect(failure.reason).toBe("unheaded-text");
    expect(parseFailure("# PageV01P016\n").reason).toBe("no-headings");
  });
});
