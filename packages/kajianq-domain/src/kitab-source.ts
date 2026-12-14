import type { Madzhab, TextLayer } from "./filters";
import { KITAB_WORKS } from "./kitab-works";

/**
 * The kitab registry: one entry per classical work that enters the corpus, and
 * the identity every row of that work carries.
 *
 * **The printed edition is part of the work's identity, not metadata beside it.**
 * A page number is an edition's fact, so a chunk is cited against the edition
 * this registry names and nothing else; a second digitization of the same title
 * is a collation artifact and is never an ingest source. The transcription's own
 * `#META#` header only has to *confirm* the edition recorded here — the parser
 * refuses a file whose header disagrees rather than letting two paginations mix.
 *
 * **The volume set is declared, never derived from a loose file.** A citation
 * renders a volume number, so the set of volumes a title's pagination covers is
 * a fact about the print. Where the header states it as a plain count, that
 * count is the registry entry and the header is checked against it. Where the
 * header states prose, an expression, or nothing, the count is established from
 * the transcription's own page markers and recorded with that provenance — or it
 * is declared unestablished and the title is refused. An expression's leading
 * count is a cross-check; with no header statement the set is the file's own
 * floor, reported as unverified rather than as the print's.
 *
 * **Rights follow the work.** A classical work is public domain, and a provider
 * that declares no terms leaves the transcription's status unstated. That gap is
 * recorded on the entry and flagged in `NOTICES/DATASETS.md`; it is never
 * presented as a grant.
 */

/** Where a title's volume count was established. */
export type KitabVolumeProvenance = "header" | "page-markers";

/**
 * The volumes a title's pagination covers. A citation's volume number names one
 * of these; the parser refuses a marker outside the set and reports a volume no
 * marker reaches.
 */
export type KitabVolumes =
  | {
      kind: "numbered";
      /** Volumes 1..count are the ones the printed pagination covers. */
      count: number;
      /** Whether the header stated the count or the page markers established it. */
      provenance: KitabVolumeProvenance;
      /** The header's own `022.BookVOLS` text when it is not a plain count. */
      headerStatement: string | null;
      /** Why a non-numeric header statement did not become the count. */
      note: string | null;
    }
  | {
      kind: "unestablished";
      /** The header's own `022.BookVOLS` text, verbatim. */
      headerStatement: string | null;
      /** What the transcription does carry instead, stated as evidence. */
      evidence: string;
      /** Whether the title is ingested without a volume set, and on what grounds. */
      disposition: "accepted" | "refused";
      reason: string;
    };

/** The pagination-bearing edition a work is cited against. */
export type KitabEdition = {
  publisher: string;
  /** The place the header prints; null when it states none, never inferred. */
  place: string | null;
  /** Hijri year as the printed edition states it; null when the header omits it. */
  yearHijri: string | null;
  /** Gregorian year as the printed edition states it; null when the header omits it. */
  yearCe: string | null;
  /** The edition's own caveat, when it prints one (e.g. an unstated edition number). */
  note: string | null;
  /**
   * What the transcription's `#META#` block must carry for this edition. The
   * publisher and title are matched as substrings because the header prints them
   * with its own punctuation and ordering; the years must each appear in the
   * header's edition statement.
   */
  marker: { title: string; publisher: string; years: readonly string[] };
};

/** What the provider declared about the transcription (never inferred). */
export type KitabRights = {
  /** The work itself is public domain because its author died long before copyright. */
  workPublicDomain: true;
  /** `none-declared` when the provider states no terms — a residual, not a licence. */
  transcriptionLicence: "none-declared" | "declared";
  /** The register-facing sentence, in the same terms `NOTICES/DATASETS.md` uses. */
  note: string;
};

/** Where the transcription came from, for the register and the report. */
export type KitabUpstream = {
  corpus: string;
  uri: string;
  library: string;
  /** The library's own page, when it prints one (an OpenITI-only file has none). */
  libraryUrl: string | null;
};

export type KitabWorkId =
  | "al-umm"
  | "muwatta"
  | "mudawwana"
  | "musnad-ahmad"
  | "darimi"
  | "tahdhib-akhlaq"
  | "ihya";

export type KitabWork = {
  id: KitabWorkId;
  /** The citation form the reader sees (SPECS §2.1). */
  title: string;
  titleAr: string;
  /** The curated short citation name; null when the full title is the only form. */
  shortTitle: string | null;
  /** The citation form of the author, as the citation template prints it. */
  author: string;
  authorAr: string;
  authorDiedHijri: number;
  /**
   * The author death year the transcription's own header prints. Normally
   * {@link authorDiedHijri}; it differs where the file's author line names the
   * transmitter of the work rather than its author, and the difference is
   * declared here with {@link attributionNote} instead of being resolved by
   * rewriting either the header or the citation.
   */
  headerAuthorDiedHijri: number;
  /**
   * The author's school — a fact about the work, not a per-passage
   * classification, so it is written as data and is not a retrieval filter
   * while stored kitab rows carry no per-passage school. Null when the work
   * belongs to no one of the four schools.
   */
  madzhab: Madzhab | null;
  edition: KitabEdition;
  volumes: KitabVolumes;
  /**
   * A floor on how much of a transcription must close on a printed page. A file
   * below it is refused rather than cited for the work; a transcription that
   * clears it is ingested.
   */
  coverage: {
    minimumCitableShare: number;
    /** What a transcription that clears the floor would carry. */
    unblockedBy: string;
  };
  rights: KitabRights;
  /**
   * The text layers this transcription carries. A work that is its author's own
   * matn declares one layer; a work printed with its commentary declares both
   * and the parser quarantines a passage whose layer the work does not carry.
   */
  textLayers: readonly TextLayer[];
  upstream: KitabUpstream;
  /** The register-facing explanation when the header's attribution differs. */
  attributionNote: string | null;
};

/** The `sourceType` every kitab row carries (`filters.ts` names the routable set). */
export const KITAB_SOURCE_TYPE = "kitab";

/** Every work the registry carries, keyed by id. */
export { KITAB_WORKS };

export function isKitabWorkId(value: string): value is KitabWorkId {
  return Object.hasOwn(KITAB_WORKS, value);
}

/** The work's entry; an unknown id is a composition error, never a silent default. */
export function getKitabWork(workId: string): KitabWork {
  if (!isKitabWorkId(workId)) {
    throw new Error(`kitab registry: unknown work "${workId}"`);
  }
  return KITAB_WORKS[workId];
}

/**
 * The volume count a citation of this work may name, or null when the title's
 * volume set could not be established. Null is a refusal to guess, so every
 * caller that would number a volume must handle it rather than fall back to one.
 */
export function kitabVolumeCount(work: KitabWork): number | null {
  return work.volumes.kind === "numbered" ? work.volumes.count : null;
}

/** The reason a title is refused for its volume set, or null when it is not. */
export function kitabVolumeRefusal(work: KitabWork): string | null {
  if (work.volumes.kind !== "unestablished") return null;
  return work.volumes.disposition === "refused" ? work.volumes.reason : null;
}

/** A volume statement that is itself a plain count, or null when it is not. */
export function plainVolumeCount(statement: string | null): number | null {
  return statement !== null && /^\d+$/u.test(statement) ? Number(statement) : null;
}

/** The leading count of an `N*M` volume statement, or null when it has none. */
export function statedVolumeCount(statement: string | null): number | null {
  if (statement === null) return null;
  const match = /^(\d+)\s*\*/u.exec(statement);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** True when the file's own header independently states the declared count. */
export function kitabVolumeVerified(work: KitabWork, headerStatement: string | null): boolean {
  const declared = kitabVolumeCount(work);
  if (declared === null) return false;
  return (plainVolumeCount(headerStatement) ?? statedVolumeCount(headerStatement)) === declared;
}

/**
 * Refuse a transcription too small a share of which closes on a printed page:
 * a work the file carries only an eighth of cannot answer for the rest. The
 * message states the measured share and what would unblock the title.
 */
export function kitabCoverageRefusal(
  work: KitabWork,
  passages: readonly { text: string; citable: boolean }[],
): string | null {
  const floor = work.coverage;
  const total = passages.reduce((n, passage) => n + passage.text.length, 0);
  const citable = passages.reduce((n, p) => n + (p.citable ? p.text.length : 0), 0);
  const share = total === 0 ? 0 : citable / total;
  if (share >= floor.minimumCitableShare) return null;
  const held = passages.filter((passage) => !passage.citable).length;
  const percent = (share * 100).toFixed(1);
  const setNote =
    work.volumes.kind === "numbered" && work.volumes.provenance === "page-markers"
      ? `Its ${work.volumes.count}-volume set is the file's own floor, unverified against the print. `
      : "";
  return `${work.title}: only ${percent}% of the transcription's text (${citable.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} characters) closes on a printed page; ${held.toLocaleString("en-US")} passages are quarantined instead of cited. ${setNote}What would unblock it: ${floor.unblockedBy}.`;
}

/**
 * A parent is one section (kitab or bab) inside one volume of one work. The
 * section's ordinal is its position in the work's own document order, so the
 * key is stable for a re-run of the same transcription — the store upserts on
 * it, which is what makes ingestion idempotent (AGENTS.md data integrity).
 */
export function kitabParentSourceKey(
  workId: KitabWorkId,
  volume: number,
  sectionSeq: number,
): string {
  return `${KITAB_SOURCE_TYPE}/${workId}/v${volume}/s${String(sectionSeq).padStart(4, "0")}`;
}

/**
 * A chunk's identity: its parent's key plus its ordinal under that parent. Two
 * runs over the same transcription produce the same keys, so a re-run updates
 * the rows it wrote instead of adding a second copy.
 */
export function kitabChunkKey(parentSourceKey: string, ordinal: number): string {
  return `${parentSourceKey}:${ordinal}`;
}

/** The citation label a reader can turn to, in the form SPECS §2.1 prints. */
export function formatKitabCitation(input: {
  workId: KitabWorkId;
  volume: number;
  page: number;
  bab?: string | null;
}): string {
  const work = getKitabWork(input.workId);
  const label = `${work.title}, ${work.author}, Jilid ${input.volume}, Hal. ${input.page}`;
  const bab = input.bab?.trim() ?? "";
  return bab.length > 0 ? `${label}, Bab ${bab}` : label;
}

/** The edition facts stamped on every row of the work, so a citation is checkable. */
export function kitabEditionMetadata(workId: KitabWorkId): Record<string, unknown> {
  const work = getKitabWork(workId);
  const volumes = work.volumes;
  return {
    work: work.id,
    title: work.title,
    author: work.author,
    authorDiedHijri: work.authorDiedHijri,
    madzhab: work.madzhab,
    edition: {
      publisher: work.edition.publisher,
      place: work.edition.place,
      yearHijri: work.edition.yearHijri,
      yearCe: work.edition.yearCe,
      note: work.edition.note,
    },
    // The volume set travels with the rows: a citation renders a volume from the
    // set the registry declared, and its provenance says how it was established.
    volumes: kitabVolumeCount(work),
    volumeSource: volumes.kind === "numbered" ? volumes.provenance : null,
    volumeStatement: volumes.headerStatement,
    // The rights flag travels with the rows too: an answer rendered from them can
    // never claim a licence the register does not carry.
    transcriptionLicence: work.rights.transcriptionLicence,
    upstream: work.upstream,
  };
}
