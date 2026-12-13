import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { runIngestion } from "@app/rag-ingest";
import { createCrossLingualEmbedder } from "./test-utils/cross-lingual-embedder";
import { createMemoryRagStore } from "./test-utils/memory-rag-store";
import { KitabParseError } from "./kitab-markdown";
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
      kitabSourceParser({ workId: "al-umm" }),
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
      expect(metadata.machineTranslated).toBe(false);
      expect(metadata.citation).toMatch(/^Al-Umm, Imam Syafi'i, Jilid \d+, Hal\. \d+(, Bab .+)?$/u);
      expect(metadata.edition).toMatchObject({
        publisher: "دار المعرفة - بيروت",
        place: "بيروت",
        yearHijri: "1410",
        yearCe: "1990",
        volumes: 8,
      });
      expect(metadata.transcriptionLicence).toBe("none-declared");
      expect(metadata.madzhab).toBe("syafii");
      // The Arabic track is the evidence; no translation track was fabricated.
      expect(child.textAr.trim().length).toBeGreaterThan(0);
      expect(child.embeddingPrimary).not.toBeNull();
    }
  });

  it("re-running the same transcription updates the same rows instead of duplicating them", async () => {
    const store = createMemoryRagStore();
    const embedder = createCrossLingualEmbedder({});
    const parser = kitabSourceParser({ workId: "al-umm" });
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

  it("reports what it read and what it held back, with the size and line of the loss", async () => {
    const input = await openingInput();
    const { parsed, chunking } = readKitabTranscription(input, { workId: "al-umm" });
    const stats = kitabIngestionStats(parsed, chunking);
    const opening = parsed.passages.filter((p) => !p.citable);
    expect(stats.pages).toBe(3);
    expect(stats.editionConfirmed).toBe(true);
    expect(stats.chunks).toBeGreaterThan(0);
    expect(stats.volumes).toEqual([0, 1]);
    expect(stats.missingVolumes).toEqual([2, 3, 4, 5, 6, 7, 8]);
    expect(stats.quarantinedUnpagedOpening).toBe(opening.length);
    expect(stats.quarantinedUnpagedOpeningChars).toBe(
      opening.reduce((n, passage) => n + passage.text.length, 0),
    );
    expect(stats.quarantinedUnpagedOpeningFirstLine).toBe(opening[0]?.line);
    expect(stats.quarantinedSharh).toBe(0);
    expect(stats.quarantinedChars).toBe(
      (stats.quarantinedUnpagedOpeningChars as number) + (stats.quarantinedSharhChars as number),
    );
    expect(stats.quarantined).toBe(
      (stats.quarantinedUnpagedOpening as number) + (stats.quarantinedSharh as number),
    );
  });

  it("writes nothing when the transcription cannot be bound to a page", async () => {
    const store = createMemoryRagStore();
    const text = (await read("al-umm-opening.txt"))
      .split("\n")
      .filter((line) => !/^#\s*PageV\d{2,3}P\d{3}\s*$/u.test(line))
      .join("\n");
    await expect(
      runIngestion(
        kitabSourceParser({ workId: "al-umm" }),
        kitabSourceInput(text, kitabArchiveLabel("al-umm")),
        { store, embedder: createCrossLingualEmbedder({}), summarizer: null },
      ),
    ).rejects.toBeInstanceOf(KitabParseError);
    expect(store.allParents()).toHaveLength(0);
    expect(store.allChildren()).toHaveLength(0);
  });

  it("refuses a header-less transcription on the ingestion path and writes nothing", async () => {
    const store = createMemoryRagStore();
    const text = "# PageV01P001\n### | [كتاب الصلاة]\n# نص\n";
    await expect(
      runIngestion(
        kitabSourceParser({ workId: "al-umm" }),
        kitabSourceInput(text, kitabArchiveLabel("al-umm")),
        { store, embedder: createCrossLingualEmbedder({}), summarizer: null },
      ),
    ).rejects.toMatchObject({ reason: "edition-unconfirmed" });
    expect(store.allParents()).toHaveLength(0);
    expect(store.allChildren()).toHaveLength(0);
  });

  it("refuses a partial volume set when the whole work is required", async () => {
    const input = await openingInput();
    expect(() => readKitabTranscription(input, { workId: "al-umm", requireVolumes: true })).toThrow(
      /volume 2, 3, 4, 5, 6, 7, 8 of 8/u,
    );
  });

  it("refuses an empty archive rather than ingesting nothing quietly", async () => {
    await expect(
      runIngestion(
        kitabSourceParser({ workId: "al-umm" }),
        kitabSourceInput("   \n\n", kitabArchiveLabel("al-umm")),
        deps(),
      ),
    ).rejects.toThrow(/archive .* is empty/u);
  });
});
