import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { chunkKitabPassages, KITAB_CHUNK_MAX_CHARS } from "./kitab-chunk";
import { parseKitabText } from "./kitab-parse";
import { formatKitabCitation } from "./kitab-source";
import { validateCitations } from "./chat-citation-validator";

/**
 * The chunker against the real opening excerpt of Al-Umm.
 *
 * The laws under test are the ones a citation depends on: a chunk sits on one
 * printed page and under one bab, the chunking partitions the text (nothing
 * dropped, nothing duplicated, no paragraph cut), and the same bytes produce the
 * same chunk identities, which is what makes a re-run update rows instead of
 * adding a second copy.
 */

const FIXTURES = resolve(import.meta.dirname, "fixtures/kitab");
const read = (name: string) => readFile(resolve(FIXTURES, name), "utf8");

async function chunkOpening() {
  const parsed = parseKitabText(await read("al-umm-opening.txt"), "al-umm");
  return { parsed, chunking: chunkKitabPassages(parsed) };
}

describe("kitab chunking", () => {
  it("partitions the citable text: every paragraph once, in order, cut nowhere", async () => {
    const { parsed, chunking } = await chunkOpening();
    const expected = parsed.passages
      .filter((p) => p.citable)
      .map((p) => p.text)
      .join("\n");
    const actual = chunking.parents
      .flatMap((parent) => parent.children)
      .map((child) => child.textPrimary)
      .join("\n");
    expect(actual).toBe(expected);
  });

  it("never lets a chunk span a page, and cites the page its text is printed on", async () => {
    const { chunking } = await chunkOpening();
    const children = chunking.parents.flatMap((parent) => parent.children);
    expect(children.length).toBeGreaterThan(0);
    for (const child of children) {
      const metadata = child.metadata as { volume: number; page: number; citation: string };
      expect(metadata.citation).toContain(`Jilid ${metadata.volume}, Hal. ${metadata.page}`);
      // One page per chunk: the citation is the page the passage is printed on.
      expect(child.textRaw).not.toContain("PageV");
    }
    const pages = children.map((c) => (c.metadata as { page: number }).page);
    const uniquePages = [...new Set(pages)];
    expect(uniquePages.length).toBeGreaterThan(1);
  });

  it("never mixes two babs in one chunk and names the bab it sits under", async () => {
    const { chunking } = await chunkOpening();
    for (const parent of chunking.parents) {
      const parentMetadata = parent.metadata as { sectionLabel: string; sectionKind: string };
      for (const child of parent.children) {
        const metadata = child.metadata as { bab: string; textLayer: string };
        expect(metadata.bab).toBe(parentMetadata.sectionLabel);
        expect(metadata.textLayer).toBe("matn");
      }
      // One heading per parent: a citation's bab is the heading the passage sits under.
      expect(new Set(parent.children.map((c) => (c.metadata as { bab: string }).bab)).size).toBe(1);
    }
  });

  it("keeps a paragraph whole even when it is longer than the target size", async () => {
    const parsed = parseKitabText(
      `### | [كتاب الصلاة]\n# ${"كلمة ".repeat(600)}\n# قصير\n# PageV01P001\n`,
      "al-umm",
    );
    const chunking = chunkKitabPassages(parsed);
    const children = chunking.parents.flatMap((parent) => parent.children);
    // The long paragraph is its own chunk, unsplit; the short one follows it.
    expect(children).toHaveLength(2);
    expect(children[0]?.textPrimary.length).toBeGreaterThan(KITAB_CHUNK_MAX_CHARS);
    expect(children[1]?.textPrimary).toBe("قصير");
  });

  it("produces the same chunk identities on a re-run over the same bytes", async () => {
    const { chunking: first } = await chunkOpening();
    const { chunking: second } = await chunkOpening();
    const identities = (chunking: typeof first) =>
      chunking.parents.flatMap((parent) =>
        parent.children.map((child) => `${parent.sourceKey}:${child.ordinal}:${child.textRaw}`),
      );
    expect(identities(second)).toEqual(identities(first));
    // Ordinals are dense from zero under each parent, so a re-run addresses the
    // rows the first run wrote rather than adding after them.
    for (const parent of first.parents) {
      expect(parent.children.map((c) => c.ordinal)).toEqual(parent.children.map((_child, i) => i));
    }
  });

  it("writes the opening to the page its closing marker names, never to page zero", async () => {
    const { parsed, chunking } = await chunkOpening();
    expect(chunking.quarantined.unpaged.passages).toBe(0);
    expect(chunking.quarantined.sharh.passages).toBe(0);
    const opening = parsed.passages.filter((passage) => passage.line < 70);
    expect(opening.length).toBeGreaterThan(0);
    for (const passage of opening) {
      expect(passage.volume).toBe(1);
      expect(passage.page).toBe(16);
      expect(passage.citable).toBe(true);
    }
    const first = chunking.parents[0]?.children[0];
    if (first === undefined) throw new Error("expected a chunk");
    expect((first.metadata as { page: number }).page).toBe(16);
    expect(first.textPrimary).toContain("بسم الله الرحمن الرحيم");
  });

  it("quarantines a commentary section in a work that declares only the matn", () => {
    const parsed = parseKitabText(
      "### | [كتاب الصلاة]\n# نص المتن\n# PageV01P001\n### | [شرح كتاب الصلاة]\n# نص الشرح\n# PageV01P002\n",
      "al-umm",
    );
    const chunking = chunkKitabPassages(parsed);
    expect(chunking.quarantined.sharh.passages).toBe(1);
    const labels = chunking.parents.map(
      (p) => (p.metadata as { sectionLabel: string }).sectionLabel,
    );
    expect(labels).toEqual(["كتاب الصلاة"]);
  });

  it("never writes a commentary passage as matn when it sits inside a matn section", () => {
    const parsed = parseKitabText(
      "### | [كتاب الصلاة]\n# نص المتن\n# قال الشارح: هذا تعليق على المتن\n# PageV01P001\n",
      "al-umm",
    );
    const chunking = chunkKitabPassages(parsed);
    // A layer change is a chunk boundary, so the commentary is its own chunk and
    // is quarantined: the matn chunk never carries it.
    expect(chunking.quarantined.sharh.passages).toBe(1);
    const written = chunking.parents.flatMap((parent) => parent.children.map((c) => c.textPrimary));
    expect(written).toEqual(["نص المتن"]);
    expect(written.join("\n")).not.toContain("قال الشارح");
  });

  it("quarantines commentary that continues past a page break without repeating its opening", () => {
    const parsed = parseKitabText(
      "### | [كتاب الصلاة]\n# قال الشارح: بداية التعليق\n# PageV01P001\n# استمرار التعليق\n# PageV01P002\n",
      "al-umm",
    );
    const chunking = chunkKitabPassages(parsed);
    // The cursor holds the layer past the page break: a continuation is still
    // the commentary it continues, not the work's own matn.
    expect(chunking.quarantined.sharh.passages).toBe(2);
    expect(chunking.quarantined.sharh.firstLine).toBe(2);
    expect(chunking.parents).toHaveLength(0);
  });

  it("writes no secondary track: a kitab holds no machine translation (ADR-0073)", () => {
    const parsed = parseKitabText("### | [كتاب الصلاة]\n# نص المتن\n# PageV01P001\n", "al-umm");
    // The chunker takes no translation input at all, so there is no option that
    // could attach one; the field exists on the engine's shape and stays null.
    const options = { maxChars: KITAB_CHUNK_MAX_CHARS };
    const chunking = chunkKitabPassages(parsed, options);
    const child = chunking.parents[0]?.children[0];
    if (child === undefined) throw new Error("expected a chunk");
    expect(child.textSecondary).toBeNull();
    const metadata = child.metadata as Record<string, unknown>;
    expect("machineTranslated" in metadata).toBe(false);
    expect("translatedChunks" in chunking.stats).toBe(false);
  });

  it("quarantines front matter with no bab instead of writing a chunk that names none", () => {
    const parsed = parseKitabText(
      "#META# 020.BookTITLE\t:: الأم\n#META# 022.BookVOLS\t:: 8\n#META#Header#End#\n# عنوان المقدمة\n# PageV01P001\n# | كتاب الطهارة\n# نص الباب\n# PageV01P002\n",
      "al-umm",
    );
    const chunking = chunkKitabPassages(parsed);
    expect(chunking.quarantined.unheadedOpening.passages).toBe(1);
    expect(chunking.quarantined.unheadedOpening.firstLine).toBe(4);
    const written = chunking.parents.flatMap((parent) => parent.children.map((c) => c.textPrimary));
    expect(written).toEqual(["نص الباب"]);
  });

  it("writes no parent anchored to the volume-0 placeholder", () => {
    const parsed = parseKitabText(
      "# PageV00P000\n### | [كتاب الطهارة]\n# نص أول\n# PageV00P001\n# نص ثانٍ\n# PageV01P001\n",
      "al-umm",
    );
    const chunking = chunkKitabPassages(parsed);
    expect(chunking.parents).toHaveLength(1);
    const metadata = chunking.parents[0]?.metadata as { volume: number; sectionLabel: string };
    expect(metadata.volume).toBe(1);
    expect(metadata.sectionLabel).toBe("كتاب الطهارة");
    const written = chunking.parents.flatMap((parent) => parent.children.map((c) => c.textPrimary));
    expect(written).toEqual(["نص ثانٍ"]);
  });

  it("renders the citation the reader can turn to, bab included only when there is one", async () => {
    const { chunking } = await chunkOpening();
    const children = chunking.parents.flatMap((parent) => parent.children);
    const citations = children.map((c) => (c.metadata as { citation: string }).citation);
    expect(citations.some((c) => /^Al-Umm, Imam Syafi'i, Jilid 1, Hal\. 16$/u.test(c))).toBe(true);
    expect(
      citations.some((c) =>
        /^Al-Umm, Imam Syafi'i, Jilid 1, Hal\. 17, Bab الماء الذي ينجس والذي لا ينجس$/u.test(c),
      ),
    ).toBe(true);
    expect(formatKitabCitation({ workId: "al-umm", volume: 1, page: 102, bab: "باب الآنية" })).toBe(
      "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 102, Bab باب الآنية",
    );

    // The citation validator grounds the label the chunker actually wrote, not
    // only a bare address: the work and author precede the address the grammar
    // reads, and the bab is Arabic prose. A change to either the label writer or
    // the gate's label side reddens here.
    const withBab = children.find((child) =>
      /, Bab /u.test((child.metadata as { citation: string }).citation),
    );
    if (withBab === undefined) throw new Error("expected a chunk under a bab");
    const meta = withBab.metadata as { citation: string; volume: number; page: number };
    expect(
      validateCitations(`Menurut ${meta.citation}, tiga hal membatalkan wudu.`, [
        { id: withBab.sourceKey, text: withBab.textPrimary, metadata: withBab.metadata },
      ]),
    ).toEqual({ grounded: [`Jilid ${meta.volume}, Hal. ${meta.page}`], ungrounded: [] });
  });
});
