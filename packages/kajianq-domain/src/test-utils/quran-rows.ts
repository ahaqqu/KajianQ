import { Effect } from "effect";
import { ayahMetadata, quranChildOrdinal, surahSourceKey, type QuranAyah } from "../quran-source";
import type { createMemoryRagStore } from "./memory-rag-store";

type MemoryStore = ReturnType<typeof createMemoryRagStore>;

/**
 * A parent + child row as the Quran ingest writes them: the source key, child
 * ordinal and identity metadata come from the producers (`surahSourceKey`,
 * `quranChildOrdinal`, `ayahMetadata` → `formatQuranCitation`); the structured
 * citation object mirrors the ingest's own literal shape, so the row is keyed
 * the way ingestion keys it.
 */
export async function seedAyah(
  store: MemoryStore,
  opts: {
    surah: number;
    ayah: number;
    vector: readonly number[];
    textAr?: string;
    textId?: string;
  },
): Promise<string> {
  const ayah: QuranAyah = {
    surah: opts.surah,
    ayah: opts.ayah,
    textAr: opts.textAr ?? `arabic ${opts.ayah}`,
    textId: opts.textId ?? `indonesian ${opts.ayah}`,
  };
  const parentId = await Effect.runPromise(
    store.insertDocParent({
      sourceKey: surahSourceKey(ayah.surah),
      title: `QS. ${ayah.surah}`,
      metadata: { sourceType: "quran" },
    }),
  );
  return Effect.runPromise(
    store.insertDocChild({
      parentId,
      textRaw: ayah.textAr,
      textAr: ayah.textAr,
      textId: ayah.textId,
      citation: { sourceType: "quran", surah: ayah.surah, ayah: ayah.ayah },
      embeddingPrimary: opts.vector,
      embeddingFallback: opts.vector,
      ordinal: quranChildOrdinal(ayah.ayah),
      metadata: ayahMetadata(ayah),
    }),
  );
}
