import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runIngestion } from "@app/rag-ingest";
import { createCrossLingualEmbedder } from "./test-utils/cross-lingual-embedder";
import { createMemoryRagStore } from "./test-utils/memory-rag-store";
import { KitabParseError } from "./kitab-error";
import {
  kitabArchiveLabel,
  kitabIngestionStats,
  kitabSourceInput,
  kitabSourceParser,
  readKitabTranscription,
} from "./kitab-ingest";

/**
 * INTEGRATION TEST — the kitab parser behind the real ingestion runner.
 *
 * The invariants under test:
 *   1. A re-run over the same transcription addresses the same rows: the store
 *      holds exactly one copy, so idempotency is structural, not hoped for.
 *   2. Every persisted child carries the citation triple and the edition the
 *      citation is checked against, so an answer rendered from it can be turned
 *      up in the printed volume.
 *   3. A transcription the parser refuses writes nothing at all.
 *
 * Fixture: a real excerpt of Al-Umm (Shamela book 1655). The embedder is the
 * deterministic test double and the summarizer is disabled, so the run makes no
 * provider call.
 */

const FIXTURES = resolve(import.meta.dirname, "fixtures/kitab");
const read = (name: string) => readFile(resolve(FIXTURES, name), "utf8");

async function openingInput() {
  const text = await read("al-umm-opening.txt");
  return kitabSourceInput(text, kitabArchiveLabel("al-umm"));
}

function deps() {
  return {
    store: createMemoryRagStore(),
    embedder: createCrossLingualEmbedder({}),
    summarizer: null,
  } satisfies Parameters<typeof runIngestion>[2];
}

describe("kitab ingestion through the runner", () => {
  it("writes page-bound children carrying the citation triple and the edition", async () => {
    const store = createMemoryRagStore();
    const result = await runIngestion(
      kitabSourceParser({ workId: "al-umm", requireVolumes: false }),
      await openingInput(),
      {
        store,
        embedder: createCrossLingualEmbedder({}),
        summarizer: null,
      },
    );

    expect(result.report.parentsWritten).toBeGreaterThan(0);
    expect(result.report.childrenWritten).toBe(store.allChildren().length);
    for (const child of store.allChildren()) {
      const metadata = child.metadata as Record<string, unknown>;
      expect(metadata.sourceType).toBe("kitab");
      expect(typeof metadata.volume).toBe("number");
      expect(typeof metadata.page).toBe("number");
      expect(typeof metadata.bab).toBe("string");
      expect(metadata.textLayer).toBe("matn");
      expect("machineTranslated" in metadata).toBe(false);
      expect(metadata.citation).toMatch(/^Al-Umm, Imam Syafi'i, Jilid \d+, Hal\. \d+(, Bab .+)?$/u);
      expect(metadata.edition).toMatchObject({
        publisher: "دار المعرفة - بيروت",
        place: "بيروت",
        yearHijri: "1410",
        yearCe: "1990",
      });
      expect(metadata.volumes).toBe(8);
      expect(metadata.volumeSource).toBe("header");
      expect(metadata.transcriptionLicence).toBe("none-declared");
      expect(metadata.madzhab).toBe("syafii");
      // The Arabic track is the evidence: no translation layer is stored, so the
      // store's `text_id` and `embedding_fallback` stay null for every row.
      expect(child.textAr.trim().length).toBeGreaterThan(0);
      expect(child.embeddingPrimary).not.toBeNull();
      expect(child.textId).toBeNull();
      expect(child.embeddingFallback).toBeNull();
    }
    // The excerpt's pages are 16 and 17: the opening is closed by page 16, and
    // no child is cited to a page the reading never reached.
    const pages = [...new Set(store.allChildren().map((child) => child.metadata.page))].sort(
      (a, b) => Number(a) - Number(b),
    );
    expect(pages).toEqual([16, 17]);
    const pageSixteen = store.allChildren().filter((child) => child.metadata.page === 16);
    expect(pageSixteen.some((child) => child.textAr.includes("بسم الله الرحمن الرحيم"))).toBe(true);
  });

  it("writes parents without a summary when no summarizer is wired", async () => {
    const store = createMemoryRagStore();
    const result = await runIngestion(
      kitabSourceParser({ workId: "al-umm", requireVolumes: false }),
      await openingInput(),
      { store, embedder: createCrossLingualEmbedder({}), summarizer: null },
    );
    expect(result.report.parentsWritten).toBeGreaterThan(0);
    for (const parent of store.allParents()) {
      // Absent is absent: no summary key, not an empty string or placeholder.
      expect(parent.metadata).not.toHaveProperty("summary");
    }
  });

  it("re-running the same transcription updates the same rows instead of duplicating them", async () => {
    const store = createMemoryRagStore();
    const embedder = createCrossLingualEmbedder({});
    const parser = kitabSourceParser({ workId: "al-umm", requireVolumes: false });
    const input = await openingInput();

    const first = await runIngestion(parser, input, { store, embedder, summarizer: null });
    const parentCount = store.allParents().length;
    const childCount = store.allChildren().length;
    const positions = store
      .allChildren()
      .map((child) => `${child.parentId}:${child.ordinal}`)
      .sort();

    const second = await runIngestion(parser, input, { store, embedder, summarizer: null });

    expect(second.parentIds).toEqual(first.parentIds);
    expect(store.allParents()).toHaveLength(parentCount);
    expect(store.allChildren()).toHaveLength(childCount);
    expect(
      store
        .allChildren()
        .map((child) => `${child.parentId}:${child.ordinal}`)
        .sort(),
    ).toEqual(positions);
  });

  it("reports a fully bound excerpt with nothing quarantined", async () => {
    const input = await openingInput();
    const { parsed, chunking } = readKitabTranscription(input, {
      workId: "al-umm",
      requireVolumes: false,
    });
    const stats = kitabIngestionStats(parsed, chunking);
    expect(stats.pages).toBe(2);
    expect(stats.editionConfirmed).toBe(true);
    expect(stats.chunks).toBeGreaterThan(0);
    expect(stats.volumes).toEqual([1]);
    expect(stats.missingVolumes).toEqual([2, 3, 4, 5, 6, 7, 8]);
    // Every passage in the excerpt is closed by a page, including the opening.
    expect(stats.unpagedPassages).toBe(0);
    expect(stats.quarantined).toBe(0);
    expect(stats.quarantinedChars).toBe(0);
    expect(stats.quarantinedUnpagedFirstLine).toBeNull();
  });

  it("reports a held-back opening with its size and first source line", () => {
    // The long citable passage keeps the file above the coverage floor; the
    // short placeholder-closed opening is still the one quarantine under test.
    const text = [
      "### | [كتاب الطهارة]",
      "# PageV01P001",
      "# نص بلا صفحة",
      "# PageV00P005",
      `# ${"كلمة ".repeat(60)}`,
      "# PageV01P006",
    ].join("\n");
    const { parsed, chunking } = readKitabTranscription(kitabSourceInput(text, "synthetic"), {
      workId: "al-umm",
      requireEdition: false,
      requireVolumes: false,
    });
    const stats = kitabIngestionStats(parsed, chunking);
    expect(stats.unpagedPassages).toBe(1);
    expect(stats.quarantinedUnpaged).toBe(1);
    expect(stats.quarantinedUnpagedChars).toBe("نص بلا صفحة".length);
    expect(stats.quarantinedUnpagedFirstLine).toBe(3);
    expect(stats.quarantinedChars).toBe("نص بلا صفحة".length);
  });

  it("writes nothing when the transcription cannot be bound to a page", async () => {
    const store = createMemoryRagStore();
    const text = (await read("al-umm-opening.txt"))
      .split("\n")
      .filter((line) => !/^#\s*PageV\d{2,3}P\d{3}\s*$/u.test(line))
      .join("\n");
    await expect(
      runIngestion(
        kitabSourceParser({ workId: "al-umm", requireVolumes: false }),
        kitabSourceInput(text, kitabArchiveLabel("al-umm")),
        { store, embedder: createCrossLingualEmbedder({}), summarizer: null },
      ),
    ).rejects.toBeInstanceOf(KitabParseError);
    expect(store.allParents()).toHaveLength(0);
    expect(store.allChildren()).toHaveLength(0);
  });

  it("refuses a header-less transcription on the ingestion path and writes nothing", async () => {
    const store = createMemoryRagStore();
    const text = "# PageV01P001\n### | [كتاب الصلاة]\n# نص\n# PageV01P002\n";
    await expect(
      runIngestion(
        kitabSourceParser({ workId: "al-umm", requireVolumes: false }),
        kitabSourceInput(text, kitabArchiveLabel("al-umm")),
        { store, embedder: createCrossLingualEmbedder({}), summarizer: null },
      ),
    ).rejects.toMatchObject({ reason: "edition-unconfirmed" });
    expect(store.allParents()).toHaveLength(0);
    expect(store.allChildren()).toHaveLength(0);
  });

  it("refuses a partial volume set by default", async () => {
    const input = await openingInput();
    // No `requireVolumes` flag: the whole-work rule is the API's default, not a
    // habit each caller has to remember.
    expect(() => readKitabTranscription(input, { workId: "al-umm" })).toThrow(
      /volume 2, 3, 4, 5, 6, 7, 8 of 8/u,
    );
  });

  it("refuses a title with a missing volume instead of half-ingesting it", async () => {
    // Ad-Dārimī is a two-volume print; this header confirms the edition while
    // the body reaches volume 1 only, so the whole-work pass must refuse before
    // it writes a row.
    const store = createMemoryRagStore();
    const text = [
      "#META# 011.AuthorDIED\t:: 255",
      "#META# 020.BookTITLE\t:: سنن الدارمي",
      "#META# 022.BookVOLS\t:: 2",
      "#META# 043.EdPUBLISHER\t:: دار الكتاب العربي",
      "#META# 045.EdYEAR\t:: 1407",
      "#META#Header#End#",
      "# | 1 ( 1 باب )",
      "# نص",
      "# PageV01P001",
    ].join("\n");
    await expect(
      runIngestion(
        kitabSourceParser({ workId: "darimi", requireVolumes: true }),
        kitabSourceInput(text, kitabArchiveLabel("darimi")),
        { store, embedder: createCrossLingualEmbedder({}), summarizer: null },
      ),
    ).rejects.toMatchObject({ reason: "volume-coverage" });
    expect(store.allParents()).toHaveLength(0);
    expect(store.allChildren()).toHaveLength(0);
  });

  it("refuses an empty archive rather than ingesting nothing quietly", async () => {
    await expect(
      runIngestion(
        kitabSourceParser({ workId: "al-umm", requireVolumes: false }),
        kitabSourceInput("   \n\n", kitabArchiveLabel("al-umm")),
        deps(),
      ),
    ).rejects.toThrow(/archive .* is empty/u);
  });
});
