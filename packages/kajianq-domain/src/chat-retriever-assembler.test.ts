import { Effect } from "effect";
import { describe, expect, it } from "vite-plus/test";
import { RunContext, type Chunk } from "@app/rag-core";
import { MACHINE_TRANSLATION_LABEL, createKajianQAssembler } from "./chat-assembler";
import { createKajianQRetriever } from "./chat-retriever";
import { createMemoryRagStore } from "./test-utils/memory-rag-store";
import { routedQuery } from "./test-utils/routed-query";

/**
 * INTEGRATION TEST — the retriever ↔ assembler contract. Every other test in
 * the suite builds its own fixture shape, so a stage could read metadata the
 * previous stage never wrote and still pass; this one spans the real store →
 * retriever → assembler path with no fixture shortcuts: a child is inserted
 * through `createMemoryRagStore`, retrieved through `createKajianQRetriever`
 * (the same chunk construction production uses), and assembled by
 * `createKajianQAssembler`. It fails if the retriever stops carrying the text
 * layers, or the assembler stops rendering them.
 */

const ARABIC = "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ";
const TRANSLATION = "Allah, tidak ada tuhan selain Dia, Yang Mahahidup.";
const CITATION = "QS. 2:255";

/** The primary-track (Arabic) vector; the fallback track is the translation. */
const PRIMARY_VEC = [1, 0, 0];
const FALLBACK_VEC = [0, 1, 0];

/** A parent + child chunk as ingestion writes them (columns, not metadata). */
async function seedAyatKursi(
  store: ReturnType<typeof createMemoryRagStore>,
  extraMetadata: Record<string, unknown> = {},
): Promise<string> {
  const parentId = await Effect.runPromise(
    store.insertDocParent({ sourceKey: "quran/2", title: "Al-Baqarah", metadata: {} }),
  );
  const childId = await Effect.runPromise(
    store.insertDocChild({
      parentId,
      textRaw: ARABIC,
      textAr: ARABIC,
      textId: TRANSLATION,
      citation: { sourceType: "quran", surah: 2, ayah: 255 },
      embeddingPrimary: PRIMARY_VEC,
      embeddingFallback: FALLBACK_VEC,
      ordinal: 0,
      // The ingestion-written metadata shape: NO textAr/textId keys here —
      // that is the point. The retriever must add the text layers itself.
      metadata: { sourceType: "quran", citation: CITATION, ...extraMetadata },
    }),
  );
  return childId;
}

/** Run the retriever against the memory store, returning its chunks. */
async function retrieve(
  store: ReturnType<typeof createMemoryRagStore>,
  track: "primary" | "fallback" = "primary",
): Promise<readonly Chunk[]> {
  const vector = track === "primary" ? PRIMARY_VEC : FALLBACK_VEC;
  const retriever = createKajianQRetriever({
    store,
    embedder: { embed: () => Effect.succeed({ vectors: [vector], cost: stubCost() }) },
    bridge: (effect) => Effect.runPromise(effect),
  });
  const routed = routedQuery("Apa itu Ayat Kursi?");
  // The stage's R channel is RunContext (the runner provides it in production);
  // this test provides a minimal sink, mirroring the other stage tests.
  return Effect.runPromise(
    Effect.provideService(retriever.retrieve(routed) as never, RunContext, {
      config: {},
      now: () => 1,
      record: () => {},
    } as never) as never,
  ) as Promise<readonly Chunk[]>;
}

function stubCost() {
  return { modelId: "stub-embedder", tokensIn: 1, tokensOut: 1, latencyMs: 1, costMicroUsd: 0 };
}

/** Assemble the retrieved chunks through the real assembler. */
function assemble(chunks: readonly Chunk[]): string {
  const query = routedQuery("Apa itu Ayat Kursi?");
  const ctx = Effect.runSync(createKajianQAssembler().assemble(query, chunks) as never) as {
    turns: readonly { content: string }[];
  };
  return ctx.turns.map((t) => t.content).join("\n");
}

describe("retriever → assembler (the cross-layer metadata contract)", () => {
  it("carries both text layers from the store into the chunk metadata", async () => {
    const store = createMemoryRagStore();
    const childId = await seedAyatKursi(store);
    const chunks = await retrieve(store);
    const chunk = chunks.find((c) => c.id === childId);
    expect(chunk).toBeTruthy();
    // The retriever, not the fixture, must supply these.
    expect(chunk?.metadata?.["textAr"]).toBe(ARABIC);
    expect(chunk?.metadata?.["textId"]).toBe(TRANSLATION);
  });

  it("renders the Arabic original, the human translation, and the citation", async () => {
    const store = createMemoryRagStore();
    await seedAyatKursi(store);
    const context = assemble(await retrieve(store));
    expect(context).toContain(ARABIC);
    expect(context).toContain(TRANSLATION);
    expect(context).toContain(`[${CITATION}]`);
    // The row carries no machine flag, so the human translation is not labelled.
    expect(context).not.toContain(MACHINE_TRANSLATION_LABEL);
  });

  it("carries a producer's machine flag from the store into the label", async () => {
    const store = createMemoryRagStore();
    await seedAyatKursi(store, { machineTranslated: true });
    const context = assemble(await retrieve(store));
    expect(context).toContain(MACHINE_TRANSLATION_LABEL);
    expect(context).toContain(TRANSLATION);
  });

  it("omits the translation label when the store returned no translation layer", async () => {
    const store = createMemoryRagStore();
    const parentId = await Effect.runPromise(
      store.insertDocParent({ sourceKey: "quran/2", title: "Al-Baqarah", metadata: {} }),
    );
    await Effect.runPromise(
      store.insertDocChild({
        parentId,
        textRaw: ARABIC,
        textAr: ARABIC,
        textId: null,
        citation: { sourceType: "quran", surah: 2, ayah: 255 },
        embeddingPrimary: PRIMARY_VEC,
        embeddingFallback: null,
        ordinal: 0,
        metadata: { sourceType: "quran", citation: CITATION },
      }),
    );
    const context = assemble(await retrieve(store));
    expect(context).toContain(ARABIC);
    // No translation in hand → no provenance claim about one (ADR-0073).
    expect(context).not.toContain(MACHINE_TRANSLATION_LABEL);
  });

  it("renders the translation track's text when the primary track has no embedding", async () => {
    // The fallback-only shape: the store has a translation layer but no
    // Arabic embedding, so retrieval returns the chunk from the fallback
    // track. The pair renders, but the human translation carries no machine
    // label: the provenance flag is absent.
    const store = createMemoryRagStore();
    const parentId = await Effect.runPromise(
      store.insertDocParent({ sourceKey: "quran/2", title: "Al-Baqarah", metadata: {} }),
    );
    await Effect.runPromise(
      store.insertDocChild({
        parentId,
        textRaw: ARABIC,
        textAr: ARABIC,
        textId: TRANSLATION,
        citation: { sourceType: "quran", surah: 2, ayah: 255 },
        embeddingPrimary: null,
        embeddingFallback: FALLBACK_VEC,
        ordinal: 0,
        metadata: { sourceType: "quran", citation: CITATION },
      }),
    );
    const context = assemble(await retrieve(store, "fallback"));
    expect(context).toContain(ARABIC);
    expect(context).toContain(TRANSLATION);
    expect(context).not.toContain(MACHINE_TRANSLATION_LABEL);
  });
});
