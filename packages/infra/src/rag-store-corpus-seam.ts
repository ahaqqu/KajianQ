import type { Effect } from "effect";
import type { StoreError } from "@app/rag-core";
import type {
  AlignedPairInsert,
  DocChildById,
  DocChildInsert,
  DocParentInsert,
  MetadataFilterValue,
  RetrievalTrack,
  SimilarChild,
} from "./rag-store";

// Re-exported here so `rag-store.ts` need not import @app/rag-core directly.
export type { StoreError };

/** Corpus read/write half of the `RagStore` seam; `RagStore` extends it, so
 * consumers see one unchanged seam. */
export interface RagStoreCorpus {
  insertDocParent(input: DocParentInsert): Effect.Effect<string, StoreError>;

  insertDocChild(input: DocChildInsert): Effect.Effect<string, StoreError>;

  /** Insert a batch of child chunks in one call. Adapters may perform a
   * multi-row upsert; the default implementation falls back to serial
   * `insertDocChild` calls, so consumers never need to know which. */
  insertDocChildren(batch: readonly DocChildInsert[]): Effect.Effect<readonly string[], StoreError>;

  /** Upsert an aligned text pair (provenance-keyed, idempotent), returning the
   * persisted pair id that downstream evidence rows reference. */
  upsertAlignedPair(input: AlignedPairInsert): Effect.Effect<string, StoreError>;

  /** Count child chunks grouped by one `metadata` JSONB key's string value. The
   * key is bound as a parameter (never interpolated) and never interpreted; a row
   * whose key is absent, or whose value is not a string, is not counted at all —
   * the result carries one entry per distinct string value, never a `null` group.
   * This is the read behind the ingest CLIs' `--only-missing` guard. */
  countDocChildrenByMetadata(
    key: string,
  ): Effect.Effect<readonly { value: string | null; count: number }[], StoreError>;

  /** Nearest-neighbour similarity search over one embedding track. `filters` are
   * exact-match against `metadata` JSONB keys, plus the derived case a value can
   * carry ({@link MetadataFilterMatch}) — both passed through untouched.
   *
   * A hit's embeddings are `null` — the search used the vectors to order the
   * rows, so re-shipping them is dead weight; only those two fields are
   * unpopulated, keeping ids/text/citation/metadata one shape. */
  similaritySearch(
    track: RetrievalTrack,
    embedding: readonly number[],
    opts: {
      limit: number;
      filters?: Record<string, MetadataFilterValue>;
    },
  ): Effect.Effect<readonly SimilarChild[], StoreError>;

  /** Fetch child chunks by id (deduplicated; absent ids simply missing), with the
   * parent's display title and opaque metadata and NO embeddings. A trace's
   * retrieval chunk refs resolve here, so display data comes from the rows
   * retrieval served. */
  getDocChildrenByIds(ids: readonly string[]): Effect.Effect<readonly DocChildById[], StoreError>;

  /** List a parent's child chunks in stable within-parent order (`ordinal`
   * ascending), at most `limit` rows, with no embeddings and the parent's
   * display title and opaque metadata. The parent is addressed by its opaque
   * `source_key` and the window by an optional inclusive `fromOrdinal` lower
   * bound — the store never learns what that document is or which child the
   * caller meant. `limit` is required so a caller cannot read an unbounded child
   * set by accident; `limit <= 0` returns no rows, and an absent `fromOrdinal`
   * starts at the parent's first ordinal. */
  listDocChildrenByParentSourceKey(
    parentSourceKey: string,
    opts: { limit: number; fromOrdinal?: number },
  ): Effect.Effect<readonly DocChildById[], StoreError>;

  /**
   * Child chunks whose `metadata` carries **every** key/value pair in `match`,
   * as a bounded exact-match read (JSONB containment on the metadata column).
   * The pairs are opaque: the store never learns that a key means a citation
   * label or an address, and it compares the JSON scalars as stored — a string
   * and a number are different values, never coerced. Rows come back in stable
   * `id` order with no embeddings and the parent's display title and opaque
   * metadata, at most `limit` rows; `limit <= 0` and an empty `match` return no
   * rows without issuing a query.
   */
  findDocChildrenByMetadata(
    match: Readonly<Record<string, string | number>>,
    opts: { limit: number },
  ): Effect.Effect<readonly DocChildById[], StoreError>;

  /**
   * The children **neighbouring** the given anchor children inside their own
   * parent: at most `radius` positions before and after each anchor, in stable
   * within-parent `ordinal` order. Anchors are addressed by **child id**, and the
   * store derives each anchor's parent and ordinal from the stored row, so a
   * window cannot be mis-derived from the caller's copy. Anchors are never
   * returned; only their neighbours are. Each returned row carries its parent's
   * joined display title and opaque metadata, with no embeddings.
   *
   * `anchorChildIds` is the caller's **priority order**: a neighbour reachable
   * from two anchors belongs to the first, and rows order by anchor position
   * then `ordinal`, so a truncating `limit` drops the least important windows.
   * `radius <= 0`, `limit <= 0` and an empty anchor list return no rows without
   * issuing a query; an id no stored row backs anchors nothing.
   */
  listDocChildNeighboursByChildIds(
    anchorChildIds: readonly string[],
    opts: { radius: number; limit: number },
  ): Effect.Effect<readonly DocChildById[], StoreError>;

  /**
   * Delete rows one ingestion owns, in one transaction: children by id and chains
   * by their `(collection, sourceRef)` address. This is the deletion half of a
   * re-runnable ingest's convergence — the set a newer plan no longer contains —
   * so the two deletes commit together and a failed call leaves both sets intact.
   *
   * Ids and addresses are opaque to the store and must be non-blank; an unknown id
   * or address simply deletes nothing. Deleting a child cascades its chains (the
   * schema's foreign key), which is why the chain sweep runs first: the returned
   * `chainsDeleted` counts the addressed rows, not the cascade.
   */
  deleteCorpusRows(
    input: CorpusDeletion,
  ): Effect.Effect<{ childrenDeleted: number; chainsDeleted: number }, StoreError>;
}

/** One owned-row deletion: child ids and addressed chains, removed atomically. */
export type CorpusDeletion = {
  readonly childIds: readonly string[];
  readonly chains: readonly { readonly collection: string; readonly sourceRef: string }[];
};
