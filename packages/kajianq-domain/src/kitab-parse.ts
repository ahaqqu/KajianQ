import {
  KitabParseError,
  lexKitabText,
  type KitabFileMeta,
  type KitabLexStats,
} from "./kitab-markdown";
import { bindKitabMarks, type KitabPassage, type KitabSection } from "./kitab-binding";
import { getKitabWork, type KitabWorkId } from "./kitab-source";

export type { KitabPassage, KitabSection, KitabSectionKind } from "./kitab-binding";

/**
 * The document model a transcription is read into: its sections (kitab and bab
 * headings, in the work's own order) and its passages (one paragraph, bound to
 * one printed page).
 *
 * **The page binding is the point of the parser.** The transcription's producer
 * appends each page marker after the page it names, so a passage belongs to the
 * page whose marker closes it, never the marker above it. A span that no closing
 * marker follows cannot be cited, so the parser refuses it rather than letting
 * it inherit the page above — which would make every citation one page low.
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

export type KitabParseStats = {
  pages: number;
  sections: number;
  kitabSections: number;
  babSections: number;
  paragraphs: number;
  /** Passages the closing marker places before volume 1 (volume 0). */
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
  const pageMarks = lex.marks.filter((mark) => mark.kind === "page");
  if (pageMarks.length === 0) {
    throw new KitabParseError(
      "no-pages",
      "the transcription carries no page marker, so no passage can be cited to a page",
    );
  }

  const { sections, passages } = bindKitabMarks(lex.marks);
  if (sections.length === 0) {
    throw new KitabParseError(
      "no-headings",
      "the transcription carries no structural heading, so no passage belongs to a kitab or bab",
    );
  }
  if (passages.length === 0) {
    throw new KitabParseError("empty-work", "the transcription carries no body text");
  }

  const volumesSeen = new Set(pageMarks.map((mark) => mark.volume));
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
      pages: pageMarks.length,
      sections: sections.length,
      kitabSections: sections.filter((section) => section.kind === "kitab").length,
      babSections: sections.filter((section) => section.kind === "bab").length,
      paragraphs: passages.length,
      unpagedOpeningPassages: passages.filter((passage) => !passage.citable).length,
      volumes,
      missingVolumes,
      ...lexStats(lex.stats),
    },
  };
}
