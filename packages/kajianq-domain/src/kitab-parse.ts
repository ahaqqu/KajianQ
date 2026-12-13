import {
  KitabParseError,
  lexKitabText,
  type KitabFileMeta,
  type KitabLexStats,
} from "./kitab-markdown";
import { getKitabWork, type KitabWorkId } from "./kitab-source";

/**
 * The document model a transcription is read into: its sections (kitab and bab
 * headings, in the work's own order) and its passages (one paragraph, bound to
 * one printed page).
 *
 * **The page binding is the point of the parser.** A passage that cannot name
 * the printed page it sits on is not a weaker passage, it is an uncitable one:
 * the product's promise is a citation a reader can turn to, so the parser fails
 * the whole file rather than let an unattributed span inherit a neighbour's page
 * — most of all page one, which is the page an unattributed span would land on.
 *
 * The edition the registry names is the authority for the pagination; the
 * transcription's header only has to confirm it. A file whose header disagrees
 * with the registry is refused, because two paginations mixed into one title
 * make every citation in it unverifiable.
 *
 * The body must carry the pagination too: a marker naming a volume outside the
 * edition is refused, and a whole-work pass also refuses a declared volume with
 * no marker, so a skipped volume cannot pass as the complete work. The volumes
 * seen and the declared volumes missed are reported either way.
 */

export type KitabSectionKind = "kitab" | "bab";

/** One heading of the work, with the volume and page it opens on. */
export type KitabSection = {
  /** Position of this heading among the headings that open in the same volume. */
  seq: number;
  kind: KitabSectionKind;
  label: string;
  /** The enclosing kitab heading, or this heading itself when it opens a kitab. */
  kitab: string;
  volume: number;
  page: number;
  line: number;
};

/** One paragraph, bound to the printed page it sits on. */
export type KitabPassage = {
  volume: number;
  page: number;
  /** The volume and per-volume ordinal of the section this passage sits under. */
  sectionVolume: number;
  sectionSeq: number;
  kitab: string;
  section: string;
  /** The reading track: the paragraph with the format's markers removed. */
  text: string;
  /** The verbatim source span, kept as ingested and never rewritten. */
  raw: string;
  /** False for text the edition prints before its pagination (volume 0 / page 0). */
  citable: boolean;
  line: number;
};

export type KitabParseStats = {
  pages: number;
  sections: number;
  kitabSections: number;
  babSections: number;
  paragraphs: number;
  /** Passages the edition prints before its pagination (volume 0 / page 0). */
  unpagedOpeningPassages: number;
  /** Every volume a page marker names, sorted; 0 is the unnumbered opening. */
  volumes: number[];
  /** Declared volumes 1..N with no marker at all. */
  missingVolumes: number[];
  emptyHeadings: number;
  cleanedEmpty: number;
};

/** What a caller may require of a transcription beyond what it happens to carry. */
export type KitabParseOptions = {
  /**
   * Refuse a transcription whose header is absent or does not confirm the
   * registry's edition. Snippet-sized parses leave this off; the ingestion path
   * turns it on, so no row is stamped with an edition the file never confirmed.
   */
  requireEdition?: boolean;
  /**
   * Refuse a transcription that carries no marker in a declared volume. A real
   * excerpt is a slice and legitimately stops early; a whole-work pass sets
   * this so a skipped volume can never pass as the complete work.
   */
  requireVolumes?: boolean;
};

export type KitabParse = {
  workId: KitabWorkId;
  meta: KitabFileMeta;
  /** True when the header was present and confirmed the registry's edition. */
  editionConfirmed: boolean;
  sections: readonly KitabSection[];
  passages: readonly KitabPassage[];
  stats: KitabParseStats;
};

function lexStats(stats: KitabLexStats): Pick<KitabParseStats, "emptyHeadings" | "cleanedEmpty"> {
  return { emptyHeadings: stats.emptyHeadings, cleanedEmpty: stats.cleanedEmpty };
}

/** A heading whose first word is `كتاب` opens a book; every other heading is a chapter. */
function sectionKindOf(label: string): KitabSectionKind {
  const firstWord = label.split(/\s+/u)[0] ?? "";
  return firstWord === "كتاب" ? "kitab" : "bab";
}

/** Refuse a header whose recorded edition is not the edition the registry cites. */
function assertEdition(workId: KitabWorkId, meta: KitabFileMeta): boolean {
  if (!meta.present) return false;
  const work = getKitabWork(workId);
  const problems: string[] = [];
  if (meta.publisher !== null && !meta.publisher.includes(work.edition.marker.publisher)) {
    problems.push(`publisher "${meta.publisher}"`);
  }
  if (meta.year !== null && !meta.year.includes(work.edition.marker.year)) {
    problems.push(`year "${meta.year}"`);
  }
  if (meta.volumes !== null && meta.volumes !== work.edition.volumes) {
    problems.push(`${meta.volumes} volumes`);
  }
  if (meta.authorDiedHijri !== null && meta.authorDiedHijri !== work.authorDiedHijri) {
    problems.push(`author died ${meta.authorDiedHijri} H`);
  }
  if (problems.length > 0) {
    throw new KitabParseError(
      "edition-mismatch",
      `the transcription records ${problems.join(", ")}, but ${work.id} is cited against ${work.edition.publisher} ${work.edition.yearHijri} H in ${work.edition.volumes} volumes`,
    );
  }
  return true;
}

/**
 * Read a transcription into sections and page-bound passages.
 *
 * Every failure names the reason and the source line, so a malformed file is
 * reported as the specific thing it is missing rather than ingested as a
 * document with a plausible-looking page one.
 */
export function parseKitabText(
  source: string,
  workId: KitabWorkId,
  options: KitabParseOptions = {},
): KitabParse {
  const lex = lexKitabText(source);
  const work = getKitabWork(workId);
  const editionConfirmed = assertEdition(workId, lex.meta);
  if (options.requireEdition === true && !editionConfirmed) {
    throw new KitabParseError(
      "edition-unconfirmed",
      `the transcription carries no header confirming ${work.title} against ${work.edition.publisher} ${work.edition.yearHijri} H, so its pagination cannot be trusted`,
    );
  }
  const pages = lex.marks.filter((m) => m.kind === "page").length;
  if (pages === 0) {
    throw new KitabParseError(
      "no-pages",
      "the transcription carries no page marker, so no passage can be cited to a page",
    );
  }

  const sections: KitabSection[] = [];
  const passages: KitabPassage[] = [];
  const perVolumeSeq = new Map<number, number>();
  const volumesSeen = new Set<number>();
  let page: { volume: number; page: number } | null = null;
  let section: KitabSection | null = null;
  let kitab: string | null = null;

  for (const mark of lex.marks) {
    if (mark.kind === "page") {
      volumesSeen.add(mark.volume);
      if (page !== null) {
        const forward =
          mark.volume > page.volume || (mark.volume === page.volume && mark.page > page.page);
        if (!forward) {
          throw new KitabParseError(
            "page-order",
            `page marker ${mark.volume}:${mark.page} does not follow ${page.volume}:${page.page}`,
            mark.line,
          );
        }
      }
      page = { volume: mark.volume, page: mark.page };
      continue;
    }

    if (mark.kind === "heading") {
      if (page === null) {
        throw new KitabParseError(
          "unpaged-text",
          `heading "${mark.label}" opens before any page marker, so the section has no page`,
          mark.line,
        );
      }
      const kind = sectionKindOf(mark.label);
      const seq = (perVolumeSeq.get(page.volume) ?? 0) + 1;
      perVolumeSeq.set(page.volume, seq);
      if (kind === "kitab") kitab = mark.label;
      section = {
        seq,
        kind,
        label: mark.label,
        kitab: kitab ?? mark.label,
        volume: page.volume,
        page: page.page,
        line: mark.line,
      };
      sections.push(section);
      continue;
    }

    if (page === null) {
      throw new KitabParseError(
        "unpaged-text",
        "body text appears before the first page marker, so it would be cited to a page no marker names",
        mark.line,
      );
    }
    if (section === null) {
      throw new KitabParseError(
        "unheaded-text",
        "body text appears before the first heading, so it belongs to no bab",
        mark.line,
      );
    }
    passages.push({
      volume: page.volume,
      page: page.page,
      sectionVolume: section.volume,
      sectionSeq: section.seq,
      kitab: section.kitab,
      section: section.label,
      text: mark.text,
      raw: mark.raw,
      citable: page.volume >= 1 && page.page >= 1,
      line: mark.line,
    });
  }

  if (sections.length === 0) {
    throw new KitabParseError(
      "no-headings",
      "the transcription carries no structural heading, so no passage belongs to a kitab or bab",
    );
  }
  if (passages.length === 0) {
    throw new KitabParseError("empty-work", "the transcription carries no body text");
  }

  const volumes = [...volumesSeen].sort((a, b) => a - b);
  const declaredVolumes = Array.from({ length: work.edition.volumes }, (_, index) => index + 1);
  const missingVolumes = declaredVolumes.filter((volume) => !volumesSeen.has(volume));
  const unexpectedVolumes = volumes.filter(
    (volume) => volume !== 0 && !declaredVolumes.includes(volume),
  );
  if (unexpectedVolumes.length > 0) {
    throw new KitabParseError(
      "volume-coverage",
      `the transcription carries volume ${unexpectedVolumes.join(", ")}, outside the ${work.edition.volumes} volumes ${work.title} is cited in`,
    );
  }
  if (options.requireVolumes === true && missingVolumes.length > 0) {
    throw new KitabParseError(
      "volume-coverage",
      `the transcription carries no page marker in volume ${missingVolumes.join(", ")} of ${work.edition.volumes}, so it is not the whole work`,
    );
  }

  return {
    workId,
    meta: lex.meta,
    editionConfirmed,
    sections,
    passages,
    stats: {
      pages,
      sections: sections.length,
      kitabSections: sections.filter((s) => s.kind === "kitab").length,
      babSections: sections.filter((s) => s.kind === "bab").length,
      paragraphs: passages.length,
      unpagedOpeningPassages: passages.filter((p) => !p.citable).length,
      volumes,
      missingVolumes,
      ...lexStats(lex.stats),
    },
  };
}
