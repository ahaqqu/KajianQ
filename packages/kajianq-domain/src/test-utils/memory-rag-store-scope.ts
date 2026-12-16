import { Effect } from "effect";
import type { DocChildById, DocChildInsert, DocParentInsert, RagStore } from "@app/infra";

/**
 * The in-memory store's child projection and its bounded parent-scoped read
 * (ADR-0045), split from `memory-rag-store.ts` to respect the agentic
 * 300-line cap — the same pattern as `memory-rag-store-auth.ts`. The caller
 * passes the store's own maps, so this module holds no state of its own.
 */

/** Project a stored child insert to the read shape: no vectors, epoch-0 createdAt. */
export function toReadChild(
  c: DocChildInsert & { id: string },
  parentTitle: string | null = null,
  parentMetadata: Record<string, unknown> | null = null,
): DocChildById {
  return {
    id: c.id,
    parentId: c.parentId,
    textRaw: c.textRaw,
    textAr: c.textAr,
    textId: c.textId ?? null,
    citation: c.citation ?? {},
    embeddingPrimary: null,
    embeddingFallback: null,
    ordinal: c.ordinal,
    metadata: c.metadata ?? {},
    createdAt: 0,
    parentTitle,
    parentMetadata,
  };
}

/** The store maps the parent-scoped read needs (owned by the caller). */
export type MemoryScopeState = {
  parents: Map<string, DocParentInsert & { id: string }>;
  parentByKey: Map<string, string>;
  children: Map<string, DocChildInsert & { id: string }>;
};

/**
 * The bounded scope read (ADR-0045), the anchored neighbour read (ADR-0049) and
 * the metadata exact-match read: the parent is addressed by its opaque
 * `source_key` or by child ids, and a scope window may begin at an inclusive
 * `fromOrdinal`; a metadata match returns every row carrying all of the given
 * key/value pairs. Rows come back in the same stable order the Postgres adapter
 * uses (`ordinal` ascending then id, or id alone for the metadata read), capped
 * by `limit`. The two implementations must agree — the memory store is the test
 * seam the retriever's own tests read through.
 */
export function memoryScopeMethods(state: MemoryScopeState): {
  listDocChildrenByParentSourceKey: RagStore["listDocChildrenByParentSourceKey"];
  findDocChildrenByMetadata: RagStore["findDocChildrenByMetadata"];
  listDocChildNeighboursByChildIds: RagStore["listDocChildNeighboursByChildIds"];
} {
  return {
    listDocChildrenByParentSourceKey(parentSourceKey, opts) {
      return Effect.sync(() => {
        if (opts.limit <= 0) return [] as readonly DocChildById[];
        const parentId = state.parentByKey.get(parentSourceKey);
        if (parentId === undefined) return [] as readonly DocChildById[];
        const parent = state.parents.get(parentId);
        const fromOrdinal = opts.fromOrdinal ?? 0;
        return [...state.children.values()]
          .filter((c) => c.parentId === parentId && c.ordinal >= fromOrdinal)
          .sort((a, b) => a.ordinal - b.ordinal || a.id.localeCompare(b.id))
          .slice(0, opts.limit)
          .map((c) => toReadChild(c, parent?.title ?? null, parent?.metadata ?? null));
      });
    },

    findDocChildrenByMetadata(match, opts) {
      return Effect.sync(() => {
        const pairs = Object.entries(match);
        if (opts.limit <= 0 || pairs.length === 0) return [] as readonly DocChildById[];
        // JSONB containment compares scalars as stored: a metadata value of `2`
        // does not match the string `"2"`, and an absent key matches nothing.
        return [...state.children.values()]
          .filter((c) => {
            const metadata = c.metadata ?? {};
            return pairs.every(([key, wanted]) => metadata[key] === wanted);
          })
          .sort((a, b) => a.id.localeCompare(b.id))
          .slice(0, opts.limit)
          .map((c) => {
            const parent = state.parents.get(c.parentId);
            return toReadChild(c, parent?.title ?? null, parent?.metadata ?? null);
          });
      });
    },

    listDocChildNeighboursByChildIds(anchorChildIds, opts) {
      return Effect.sync(() => {
        if (opts.radius <= 0 || opts.limit <= 0) return [] as readonly DocChildById[];
        const anchored = new Set<string>();
        const anchors: { id: string; anchorPos: number; parentId: string; ordinal: number }[] = [];
        for (const id of anchorChildIds) {
          if (id.trim() === "" || anchored.has(id)) continue;
          anchored.add(id);
          const row = state.children.get(id);
          if (row === undefined) continue;
          anchors.push({
            id,
            anchorPos: anchors.length,
            parentId: row.parentId,
            ordinal: row.ordinal,
          });
        }
        const windows = new Map<
          string,
          { anchorPos: number; row: DocChildInsert & { id: string } }
        >();
        for (const anchor of anchors) {
          for (const row of state.children.values()) {
            if (row.parentId !== anchor.parentId) continue;
            if (Math.abs(row.ordinal - anchor.ordinal) > opts.radius) continue;
            // Only the anchor itself falls outside its own window: another anchor
            // inside this window is a neighbour like any other, exactly as the
            // Postgres read's `n.id <> an.anchor_id` predicate leaves it.
            if (row.id === anchor.id) continue;
            const existing = windows.get(row.id);
            if (existing === undefined || anchor.anchorPos < existing.anchorPos) {
              windows.set(row.id, { anchorPos: anchor.anchorPos, row });
            }
          }
        }
        return [...windows.values()]
          .sort(
            (a, b) =>
              a.anchorPos - b.anchorPos ||
              a.row.ordinal - b.row.ordinal ||
              a.row.id.localeCompare(b.row.id),
          )
          .slice(0, opts.limit)
          .map((w) => {
            const parent = state.parents.get(w.row.parentId);
            return toReadChild(w.row, parent?.title ?? null, parent?.metadata ?? null);
          });
      });
    },
  };
}
