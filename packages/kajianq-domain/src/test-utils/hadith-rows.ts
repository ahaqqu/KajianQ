import { Effect } from "effect";
import {
  HADITH_COLLECTION_NAMES,
  hadithMetadata,
  hadithSourceKey,
  type HadithCollection,
  type HadithRecord,
} from "../hadith-source";
import type { createMemoryRagStore } from "./memory-rag-store";

type MemoryStore = ReturnType<typeof createMemoryRagStore>;

/**
 * A parent + child row as the hadith ingest writes them: the source key and
 * child metadata come from the producers (`hadithSourceKey`, `hadithMetadata`
 * → `formatHadithCitation`); the parent title repeats the ingest's
 * book-name-or-number rule, and the structured citation object mirrors the
 * ingest's own literal shape, so the row is keyed and labelled the way
 * ingestion keys it. The parent carries the book fields and hadith count the
 * ingest writes, and the child carries the ingest's empty morphology array.
 */
export async function seedHadith(
  store: MemoryStore,
  opts: {
    collection: HadithCollection;
    hadithNo: string;
    bookNo: number;
    bookName?: string | null;
    grades?: readonly { name: string; grade: string }[];
    textAr: string;
    textId?: string | null;
    ordinal?: number;
    vector: readonly number[];
  },
): Promise<string> {
  const record: HadithRecord = {
    collection: opts.collection,
    hadithNo: opts.hadithNo,
    bookNo: opts.bookNo,
    bookName: opts.bookName ?? null,
    textAr: opts.textAr,
    textId: opts.textId ?? null,
    grades: opts.grades ?? [],
  };
  const title =
    record.bookName !== null && record.bookName.length > 0
      ? `${HADITH_COLLECTION_NAMES[record.collection]} — ${record.bookName}`
      : `${HADITH_COLLECTION_NAMES[record.collection]} — book ${record.bookNo}`;
  const parentId = await Effect.runPromise(
    store.insertDocParent({
      sourceKey: hadithSourceKey(record.collection, record.bookNo),
      title,
      metadata: {
        sourceType: "hadith",
        collection: record.collection,
        book: record.bookNo,
        bookName: record.bookName,
        hadithCount: 1,
      },
    }),
  );
  return Effect.runPromise(
    store.insertDocChild({
      parentId,
      textRaw: record.textAr,
      textAr: record.textAr,
      textId: record.textId,
      citation: {
        sourceType: "hadith",
        collection: record.collection,
        hadithNo: record.hadithNo,
      },
      embeddingPrimary: opts.vector,
      embeddingFallback: opts.vector,
      ordinal: opts.ordinal ?? 0,
      metadata: { ...hadithMetadata(record), morphology: [] },
    }),
  );
}
