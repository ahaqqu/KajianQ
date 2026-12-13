import type { Madzhab, TextLayer } from "./filters";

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
 * **Rights follow the work.** A classical work is public domain, and a provider
 * that declares no terms leaves the transcription's status unstated. That gap is
 * recorded on the entry and flagged in `NOTICES/DATASETS.md`; it is never
 * presented as a grant.
 */

/** The pagination-bearing edition a work is cited against. */
export type KitabEdition = {
  publisher: string;
  place: string;
  /** Hijri year as the printed edition states it. */
  yearHijri: string;
  /** Gregorian year as the printed edition states it. */
  yearCe: string;
  volumes: number;
  /** The edition's own caveat, when it prints one (e.g. an unstated edition number). */
  note: string | null;
  /**
   * Substrings the transcription's `#META#` block must carry for this edition.
   * Matched as substrings because the header prints publisher and year with
   * their own punctuation and ordering.
   */
  marker: { publisher: string; year: string };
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
  libraryUrl: string;
};

export type KitabWorkId = "al-umm";

export type KitabWork = {
  id: KitabWorkId;
  /** The citation form the reader sees (SPECS §2.1). */
  title: string;
  titleAr: string;
  /** The citation form of the author, as the citation template prints it. */
  author: string;
  authorAr: string;
  authorDiedHijri: number;
  /**
   * The author's school — a fact about the work, not a per-passage
   * classification, so it is written as data and is not a retrieval filter
   * while stored kitab rows carry no per-passage school.
   */
  madzhab: Madzhab;
  edition: KitabEdition;
  rights: KitabRights;
  /**
   * The text layers this transcription carries. A work that is its author's own
   * matn declares one layer; a work printed with its commentary declares both
   * and the parser quarantines a passage whose layer the work does not carry.
   */
  textLayers: readonly TextLayer[];
  upstream: KitabUpstream;
};

/** The `sourceType` every kitab row carries (`filters.ts` names the routable set). */
export const KITAB_SOURCE_TYPE = "kitab";

/**
 * Al-Umm — al-Shafiʿi (d. 204 H), Dār al-Maʿrifa, Beirut, 1410 H / 1990 CE,
 * 8 volumes, typed transcription of Shamela book 1655.
 *
 * **Matn without sharh.** Al-Umm is al-Shafiʿi's own text, transmitted by
 * al-Rabiʿ ibn Sulaymān: the transmission frame (`أخبرنا الربيع بن سليمان قال`
 * and the `(قال الشافعي)` resumption) is the isnad of *this* matn, so it stays
 * inside the passage rather than being split off as a second voice. The
 * commentaries written on al-Umm are other authors' separate works and are not
 * in this transcription, so the entry declares the matn layer alone.
 */
export const AL_UMM: KitabWork = {
  id: "al-umm",
  title: "Al-Umm",
  titleAr: "الأم",
  author: "Imam Syafi'i",
  authorAr: "محمد بن إدريس الشافعي",
  authorDiedHijri: 204,
  madzhab: "syafii",
  edition: {
    publisher: "دار المعرفة - بيروت",
    place: "بيروت",
    yearHijri: "1410",
    yearCe: "1990",
    volumes: 8,
    note: "بدون طبعة",
    marker: { publisher: "المعرفة", year: "1410" },
  },
  rights: {
    workPublicDomain: true,
    transcriptionLicence: "none-declared",
    note: "OpenITI and Shamela declare no licence for the transcription; the underlying work is public domain (author d. 204 H). Recorded as a flagged residual in NOTICES/DATASETS.md — not a grant.",
  },
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0204Shafici.Umm.Shamela0001655-ara1",
    library: "Shamela book 1655",
    libraryUrl: "http://shamela.ws/book/1655",
  },
};

/** Every work the registry carries, keyed by id. */
export const KITAB_WORKS: Readonly<Record<KitabWorkId, KitabWork>> = { "al-umm": AL_UMM };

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
      volumes: work.edition.volumes,
      note: work.edition.note,
    },
    // The rights flag travels with the rows too: an answer rendered from them can
    // never claim a licence the register does not carry.
    transcriptionLicence: work.rights.transcriptionLicence,
    upstream: work.upstream,
  };
}
