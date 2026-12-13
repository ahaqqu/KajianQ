import { KitabParseError } from "./kitab-error";
import { lexKitabText, type KitabFileMeta, type KitabLexStats } from "./kitab-markdown";
import {
  assertKitabPageOrder,
  bindKitabMarks,
  type KitabPassage,
  type KitabSection,
} from "./kitab-binding";
import {
  getKitabWork,
  kitabCoverageRefusal,
  kitabVolumeCount,
  kitabVolumeRefusal,
  kitabVolumeVerified,
  plainVolumeCount,
  statedVolumeCount,
  type KitabVolumeProvenance,
  type KitabWorkId,
} from "./kitab-source";

export type { KitabPassage, KitabSection, KitabSectionKind } from "./kitab-binding";

/**
 * The document model a transcription is read into: its sections (kitab and bab
 * headings, in the work's own order) and its passages (one paragraph, bound to
 * one printed page).
 *
 * **The page binding is the point.** The producer appends each page marker after
 * the page it names, so a passage belongs to the page whose marker closes it,
 * never the marker above; a span no marker closes is refused rather than cited.
 *
 * The edition the registry names is the authority: a header that disagrees is
 * refused, because two paginations mixed into one title make every citation
 * unverifiable. Title, publisher, year, author death and volume statement are
 * checked; the place is recorded but not gated (most headers leave it NODATA).
 *
 * **The volume set is checked against the declared one, never the file's own
 * shape.** A marker outside 1..N is refused, a whole-work pass refuses a missing
 * declared volume, and a title whose set cannot be established is refused.
 */

export type KitabParseStats = {
  pages: number;
  sections: number;
  kitabSections: number;
  babSections: number;
  paragraphs: number;
  /** Passages printed before the work's first heading — its front matter. */
  unheadedOpeningPassages: number;
  /** Passages no closing marker places on a printed page (the volume-0 placeholder). */
  unpagedPassages: number;
  /** Every volume a page marker names, sorted; 0 is the unnumbered placeholder. */
  volumes: number[];
  /** Declared volumes 1..N with no marker at all; empty when no set is declared. */
  missingVolumes: number[];
  /** True when the file's own header states the declared volume count. */
  volumeVerified: boolean;
  /** The volume set the registry declares, and how it was established. */
  volumeSet: {
    kind: "numbered" | "unestablished";
    count: number | null;
    provenance: KitabVolumeProvenance | null;
    headerStatement: string | null;
  };
  emptyHeadings: number;
  emptyParagraphs: number;
  barePageMarkers: number;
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

function lexStats(
  stats: KitabLexStats,
): Pick<KitabParseStats, "emptyHeadings" | "emptyParagraphs" | "barePageMarkers" | "cleanedEmpty"> {
  return {
    emptyHeadings: stats.emptyHeadings,
    emptyParagraphs: stats.emptyParagraphs,
    barePageMarkers: stats.barePageMarkers,
    cleanedEmpty: stats.cleanedEmpty,
  };
}

/** Refuse a header whose recorded edition is not the edition the registry cites. */
function assertEdition(workId: KitabWorkId, meta: KitabFileMeta): boolean {
  if (!meta.present) return false;
  const work = getKitabWork(workId);
  const problems: string[] = [];
  if (meta.titleAr !== null && !meta.titleAr.includes(work.edition.marker.title)) {
    problems.push(`title "${meta.titleAr}"`);
  }
  if (meta.publisher !== null && !meta.publisher.includes(work.edition.marker.publisher)) {
    problems.push(`publisher "${meta.publisher}"`);
  }
  for (const year of work.edition.marker.years) {
    if (meta.editionStatement !== null && !meta.editionStatement.includes(year)) {
      problems.push(`year "${year}" absent from "${meta.editionStatement}"`);
    }
  }
  if (meta.authorDiedHijri !== null && meta.authorDiedHijri !== work.headerAuthorDiedHijri) {
    problems.push(`author died ${meta.authorDiedHijri} H`);
  }
  const declared = kitabVolumeCount(work);
  const headerCount = plainVolumeCount(meta.volumeStatement);
  const expectedStatement = work.volumes.headerStatement;
  const needsStatement =
    work.volumes.kind === "numbered" &&
    (work.volumes.provenance === "header" || expectedStatement !== null);
  if (needsStatement && meta.volumeStatement === null) {
    problems.push(
      expectedStatement === null
        ? "no 022.BookVOLS line confirming the declared volume count"
        : `no 022.BookVOLS line stating "${expectedStatement}"`,
    );
  }
  const stated = statedVolumeCount(meta.volumeStatement);
  if (stated !== null && declared !== null && stated !== declared) {
    problems.push(
      `volumes "${meta.volumeStatement}" names ${stated}, not the declared ${declared}`,
    );
  }
  if (meta.volumeStatement !== null) {
    if (expectedStatement !== null && meta.volumeStatement !== expectedStatement) {
      problems.push(`volumes "${meta.volumeStatement}"`);
    } else if (expectedStatement === null && declared !== null && headerCount !== declared) {
      // A registry set the header never confirms — a count that disagrees, or a
      // statement this title has no rule to read — is not a confirmation.
      const shown = headerCount === null ? `"${meta.volumeStatement}"` : `${headerCount}`;
      problems.push(`volumes ${shown}, not the declared ${declared}`);
    }
  }
  if (problems.length > 0) {
    const edition = [
      work.edition.publisher,
      work.edition.place,
      work.edition.yearHijri === null ? null : `${work.edition.yearHijri} H`,
    ]
      .filter((part): part is string => part !== null)
      .join(", ");
    throw new KitabParseError(
      "edition-mismatch",
      `the transcription records ${problems.join(", ")}, but ${work.id} is cited against ${edition} in ${declared ?? "an unestablished volume set"}`,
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
      `the transcription carries no header confirming ${work.title} against ${work.edition.publisher}, so its pagination cannot be trusted`,
    );
  }
  assertKitabPageOrder(lex.marks);
  const pageMarks = lex.marks.filter((mark) => mark.kind === "page");
  const printedPageMarks = pageMarks.filter((mark) => mark.volume >= 1 && mark.page >= 1);
  if (printedPageMarks.length === 0) {
    throw new KitabParseError(
      "no-pages",
      "the transcription carries no page marker naming a printed page, so no passage can be cited to a page",
    );
  }

  // A file with no header block and text above its first heading starts
  // mid-work: the passage belongs to a bab the slice does not carry, so a
  // fragment is never read as a whole work. This is checked on the marks, before
  // binding, so the slice is refused for the specific thing it is.
  if (!lex.meta.present) {
    const firstText = lex.marks.find((mark) => mark.kind === "text");
    const firstHeading = lex.marks.find((mark) => mark.kind === "heading");
    if (
      firstText !== undefined &&
      (firstHeading === undefined || firstText.line < firstHeading.line)
    ) {
      throw new KitabParseError(
        "unheaded-text",
        "body text appears before the first heading and no header block introduced the file, so it belongs to no bab",
        firstText.line,
      );
    }
  }

  const { sections, passages } = bindKitabMarks(lex.marks);
  const unheaded = passages.filter((passage) => passage.sectionSeq === 0);
  if (sections.length === 0) {
    throw new KitabParseError(
      "no-headings",
      "the transcription carries no structural heading, so no passage belongs to a kitab or bab",
    );
  }
  if (passages.length === 0) {
    throw new KitabParseError("empty-work", "the transcription carries no body text");
  }

  const coverageRefusal = kitabCoverageRefusal(work, passages);
  if (coverageRefusal !== null) {
    throw new KitabParseError("coverage-insufficient", coverageRefusal);
  }

  const volumesSeen = new Set(printedPageMarks.map((mark) => mark.volume));
  const volumes = [...volumesSeen].sort((a, b) => a - b);
  const unpagedPassages = passages.filter((passage) => !passage.citable).length;
  // A title whose volume set the registry could not establish is refused here,
  // with what the file actually holds, because a citation of it would have to
  // invent the volume it renders.
  const refusal = kitabVolumeRefusal(work);
  if (refusal !== null) {
    throw new KitabParseError(
      "volume-set-unestablished",
      `${work.title}: ${refusal}; the transcription carries ${pageMarks.length} page markers in volume ${volumes.join(", ")}, ${sections.length} headings and ${passages.length} passages, of which ${unpagedPassages} are closed by the volume-0 placeholder`,
    );
  }
  const declared = kitabVolumeCount(work);
  const declaredVolumes =
    declared === null ? null : Array.from({ length: declared }, (_, index) => index + 1);
  const missingVolumes =
    declaredVolumes === null ? [] : declaredVolumes.filter((volume) => !volumesSeen.has(volume));
  if (declaredVolumes !== null) {
    const unexpectedVolumes = volumes.filter((volume) => !declaredVolumes.includes(volume));
    if (unexpectedVolumes.length > 0) {
      throw new KitabParseError(
        "volume-coverage",
        `the transcription carries volume ${unexpectedVolumes.join(", ")}, outside the ${declared} volumes ${work.title} is cited in`,
      );
    }
    if (options.requireVolumes === true && missingVolumes.length > 0) {
      throw new KitabParseError(
        "volume-coverage",
        `the transcription carries no page marker in volume ${missingVolumes.join(", ")} of ${declared}, so it is not the whole work`,
      );
    }
  }

  return {
    workId,
    meta: lex.meta,
    editionConfirmed,
    sections,
    passages,
    stats: {
      pages: printedPageMarks.length,
      sections: sections.length,
      kitabSections: sections.filter((section) => section.kind === "kitab").length,
      babSections: sections.filter((section) => section.kind === "bab").length,
      paragraphs: passages.length,
      unheadedOpeningPassages: unheaded.length,
      unpagedPassages,
      volumes,
      missingVolumes,
      volumeVerified: kitabVolumeVerified(work, lex.meta.volumeStatement),
      volumeSet: {
        kind: work.volumes.kind,
        count: declared,
        provenance: work.volumes.kind === "numbered" ? work.volumes.provenance : null,
        headerStatement: work.volumes.headerStatement,
      },
      ...lexStats(lex.stats),
    },
  };
}
