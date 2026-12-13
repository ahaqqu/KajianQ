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
  kitabVolumeCount,
  kitabVolumeRefusal,
  type KitabVolumeProvenance,
  type KitabWorkId,
} from "./kitab-source";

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
 * make every citation in it unverifiable. The header's title, publisher, year
 * statement, author death and volume statement are checked; the place is
 * recorded but not gated, because most of these headers leave `044.EdPLACE`
 * `NODATA` and a place carries no pagination.
 *
 * **The volume set is checked against the declared one, never against the file's
 * own shape.** A marker outside volumes 1..N is refused, and a whole-work pass
 * refuses a declared volume with no marker. When the registry could not
 * establish a set, the title is refused here by name — an unparseable volume
 * statement never becomes a number and never turns the completeness check off.
 *
 * The body must carry the pagination too. The volumes seen and the declared
 * volumes missed are reported either way.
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

/** The header's volume statement as a plain count, or null when it is not one. */
function plainVolumeCount(statement: string | null): number | null {
  return statement !== null && /^\d+$/u.test(statement) ? Number(statement) : null;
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
  if (pageMarks.length === 0) {
    throw new KitabParseError(
      "no-pages",
      "the transcription carries no page marker, so no passage can be cited to a page",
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

  const volumesSeen = new Set(pageMarks.map((mark) => mark.volume));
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
    const unexpectedVolumes = volumes.filter(
      (volume) => volume !== 0 && !declaredVolumes.includes(volume),
    );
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
      pages: pageMarks.length,
      sections: sections.length,
      kitabSections: sections.filter((section) => section.kind === "kitab").length,
      babSections: sections.filter((section) => section.kind === "bab").length,
      paragraphs: passages.length,
      unheadedOpeningPassages: unheaded.length,
      unpagedPassages,
      volumes,
      missingVolumes,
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
