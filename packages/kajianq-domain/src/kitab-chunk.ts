import type { ParsedChild, ParsedParent } from "@app/rag-ingest";
import type { TextLayer } from "./filters";
import { classifySectionLayer, classifyTextLayer, layerCarriedBy } from "./kitab-layers";
import type { KitabParse, KitabPassage, KitabSection } from "./kitab-parse";
import {
  formatKitabCitation,
  getKitabWork,
  KITAB_SOURCE_TYPE,
  kitabChunkKey,
  kitabEditionMetadata,
  kitabParentSourceKey,
  type KitabWorkId,
} from "./kitab-source";

/**
 * Chunk a parsed kitab into the store's parent/child shape: one parent per
 * section (kitab or bab), one child per few paragraphs of one printed page.
 *
 * **A chunk never spans a page.** Paragraphs are the unit and a page break is a
 * hard boundary, because a chunk that covered two pages could only carry one
 * page number and would render a quote from the other page as a citation the
 * reader cannot verify. A page break can therefore fall mid-sentence; that is
 * the printed page's own seam and the tradeoff the exact citation is worth.
 *
 * **A chunk never spans a bab**, so the bab in a citation is always the heading
 * the passage actually sits under.
 *
 * **A chunk never mixes text layers.** The layer is decided per passage before
 * chunking (see {@link layeredPassages}), a layer change is a chunk boundary
 * like a page break, and a chunk whose layer the work does not carry is
 * quarantined rather than written. What is held back is reported with its
 * passage count, character count and first source line, so the loss is auditable
 * before a paid run.
 *
 * **No chunk carries a translation.** A stored translation exists only where a
 * human made one, and no kitab title in this corpus ships one (ADR-0073), so
 * every child's secondary track stays empty and the store's `text_id` and
 * `embedding_fallback` stay null for these rows. The Arabic is the evidence; the
 * Indonesian rendering is written while the answer is, never stored and never
 * quoted as the source's words. There is no translation step to forget to skip:
 * the chunker has no input for one.
 *
 * A paragraph is never split for length: a paragraph longer than the target is
 * its own chunk, because cutting one would cut a ruling or a transmission chain.
 */

/** Target chunk size in characters; a paragraph is atomic, so a chunk can exceed it. */
export const KITAB_CHUNK_MAX_CHARS = 1200;

export type KitabChunkOptions = {
  maxChars?: number;
};

/** One reason a span is held back, with enough of its size to audit the loss. */
export type KitabQuarantine = {
  /** Passages held back. */
  passages: number;
  /** Reading-text characters held back. */
  chars: number;
  /** 1-based source line of the first held-back passage, null when none. */
  firstLine: number | null;
};

export type KitabQuarantineStats = {
  /** Front matter printed before the work's first heading, with no bab to belong to. */
  unheadedOpening: KitabQuarantine;
  /** Passages no closing marker places on a printed page (the volume-0 placeholder). */
  unpaged: KitabQuarantine;
  /** Passages whose layer the work does not carry (sharh in a matn-only work). */
  sharh: KitabQuarantine;
};

export type KitabChunking = {
  parents: readonly ParsedParent[];
  quarantined: KitabQuarantineStats;
  stats: {
    chunks: number;
    longestChunkChars: number;
    /**
     * Sections that produced no parent row: a heading closed by the next heading
     * before any of its own text, or one whose every passage was quarantined.
     */
    childlessSections: number;
  };
};

function emptyQuarantine(): KitabQuarantine {
  return { passages: 0, chars: 0, firstLine: null };
}

/** Add a held-back span to its reason's totals, keeping the first source line. */
function recordQuarantine(target: KitabQuarantine, passages: readonly KitabPassage[]): void {
  for (const passage of passages) {
    target.passages += 1;
    target.chars += passage.text.length;
    target.firstLine ??= passage.line;
  }
}

/** One passage with the layer it was classified under before chunking. */
type LayeredPassage = { passage: KitabPassage; layer: TextLayer };

/**
 * Classify a section's passages before they are grouped into chunks. A heading
 * that names a commentary genre makes the section sharh throughout; in any other
 * section a passage opening as the commentator turns the section's remaining
 * passages sharh until the next heading. The cursor is deliberately
 * conservative: a commentary that continues without repeating its opening is
 * still held back rather than written as the work's own matn.
 */
function layeredPassages(
  section: KitabSection,
  passages: readonly KitabPassage[],
): LayeredPassage[] {
  let sharh = classifySectionLayer(section.label) === "sharh";
  return passages.map((passage) => {
    if (classifyTextLayer({ text: passage.text, section: section.label }) === "sharh") {
      sharh = true;
    }
    return { passage, layer: sharh ? "sharh" : "matn" };
  });
}

/** The identity a section's parent row is upserted on. */
function sectionKey(volume: number, seq: number): string {
  return `${volume}:${seq}`;
}

/** Group passages by the section they sit under, preserving document order. */
function groupBySection(passages: readonly KitabPassage[]): Map<string, KitabPassage[]> {
  const groups = new Map<string, KitabPassage[]>();
  for (const passage of passages) {
    const key = sectionKey(passage.sectionVolume, passage.sectionSeq);
    const group = groups.get(key) ?? [];
    group.push(passage);
    groups.set(key, group);
  }
  return groups;
}

/** Split one section's passages into page-, layer- and size-bounded chunks. */
function chunksOfSection(
  passages: readonly LayeredPassage[],
  maxChars: number,
): readonly (readonly LayeredPassage[])[] {
  const chunks: LayeredPassage[][] = [];
  let current: LayeredPassage[] = [];
  let size = 0;
  for (const entry of passages) {
    const previous = current[current.length - 1];
    const samePage =
      previous !== undefined &&
      previous.passage.volume === entry.passage.volume &&
      previous.passage.page === entry.passage.page;
    const sameLayer = previous !== undefined && previous.layer === entry.layer;
    const nextSize = size + entry.passage.text.length + 1;
    if (current.length > 0 && (!samePage || !sameLayer || nextSize > maxChars)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(entry);
    size += entry.passage.text.length + 1;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/**
 * Build the parents and children for one parsed transcription.
 *
 * Idempotency is structural: a section's parent key is its volume and its
 * per-volume heading ordinal, and a child's ordinal is its position under that
 * parent, so re-running over the same bytes addresses the same rows. Quarantined
 * spans take no ordinal, so the numbers a run wrote are never re-pointed at a
 * different chunk by a later run over the same input.
 */
export function chunkKitabPassages(
  parsed: KitabParse,
  options: KitabChunkOptions = {},
): KitabChunking {
  const maxChars = options.maxChars ?? KITAB_CHUNK_MAX_CHARS;
  const workId: KitabWorkId = parsed.workId;
  const work = getKitabWork(workId);
  const byKey = new Map<string, KitabSection>(
    parsed.sections.map((section) => [sectionKey(section.volume, section.seq), section]),
  );
  const quarantined: KitabQuarantineStats = {
    unheadedOpening: emptyQuarantine(),
    unpaged: emptyQuarantine(),
    sharh: emptyQuarantine(),
  };
  const parents: ParsedParent[] = [];
  let longestChunkChars = 0;

  // Front matter takes no chunk: it sits under no bab, so a citation of it could
  // name no section the reader can turn to. It is counted, not dropped quietly.
  const body = parsed.passages.filter((passage) => passage.sectionSeq !== 0);
  recordQuarantine(
    quarantined.unheadedOpening,
    parsed.passages.filter((passage) => passage.sectionSeq === 0),
  );

  for (const [key, passages] of groupBySection(body)) {
    const section = byKey.get(key);
    const first = passages[0];
    if (section === undefined || first === undefined) continue;
    const parentSourceKey = kitabParentSourceKey(workId, section.volume, section.seq);
    const children: ParsedChild[] = [];

    for (const chunk of chunksOfSection(layeredPassages(section, passages), maxChars)) {
      const head = chunk[0];
      if (head === undefined) continue;
      const passage = head.passage;
      if (!passage.citable) {
        recordQuarantine(
          quarantined.unpaged,
          chunk.map((entry) => entry.passage),
        );
        continue;
      }
      if (!layerCarriedBy(work, head.layer)) {
        recordQuarantine(
          quarantined.sharh,
          chunk.map((entry) => entry.passage),
        );
        continue;
      }
      const text = chunk.map((entry) => entry.passage.text).join("\n");
      const ordinal = children.length;
      longestChunkChars = Math.max(longestChunkChars, text.length);
      children.push({
        sourceKey: kitabChunkKey(parentSourceKey, ordinal),
        textRaw: chunk.map((entry) => entry.passage.raw).join("\n"),
        textPrimary: text,
        textSecondary: null,
        citation: {
          sourceType: KITAB_SOURCE_TYPE,
          work: workId,
          volume: passage.volume,
          page: passage.page,
          bab: section.label,
        },
        metadata: {
          ...kitabEditionMetadata(workId),
          sourceType: KITAB_SOURCE_TYPE,
          volume: passage.volume,
          page: passage.page,
          kitab: passage.kitab,
          bab: section.label,
          sectionSeq: section.seq,
          sectionKind: section.kind,
          textLayer: head.layer,
          // A passage that sits directly under a book heading names no bab: the
          // heading is the kitab it belongs to, not a chapter under itself.
          citation: formatKitabCitation({
            workId,
            volume: passage.volume,
            page: passage.page,
            bab: section.kind === "bab" ? section.label : null,
          }),
        },
        ordinal,
      });
    }

    if (children.length === 0) continue;
    parents.push({
      sourceKey: parentSourceKey,
      title: `${work.title} — ${section.label}`,
      metadata: {
        ...kitabEditionMetadata(workId),
        sourceType: KITAB_SOURCE_TYPE,
        volume: section.volume,
        kitab: section.kitab,
        sectionSeq: section.seq,
        sectionKind: section.kind,
        sectionLabel: section.label,
        textLayers: work.textLayers,
        chunkCount: children.length,
      },
      children,
    });
  }

  return {
    parents,
    quarantined,
    stats: {
      chunks: parents.reduce((n, parent) => n + parent.children.length, 0),
      longestChunkChars,
      childlessSections: parsed.sections.length - parents.length,
    },
  };
}
