import { KITAB_WORKS, type KitabWork, type KitabWorkId } from "./kitab-source";

/**
 * The **citation work forms**: every name a corpus work is cited by, in the
 * comparison form the gate reads, and the exact lookup over them.
 *
 * The vocabulary is data on `KITAB_WORKS`, the same registry the label writer
 * prints from (`formatKitabCitation`), so a work's citation name and the gate's
 * recognition of it are one fact. The short title is curated on each entry for
 * exactly that reason: it is a citation form, never a computed abbreviation.
 *
 * A name is **whole token** or it is no name: the comparison is exact after
 * {@link normalizeWorkName}, so a token carrying an extra word resolves to
 * nothing rather than to the work it resembles. Split out for the file-size cap,
 * not a new seam: the token read that consumes it is `chat-citation-work`, which
 * re-exports this vocabulary so the lookup has one import path. Neither module is
 * on the pack's public surface — `groundingLabelsFor` is what a caller outside
 * this package reads.
 */

/** The kind of name a work form is: the label's two slots, and their pair. */
export type WorkFormKind = "title" | "short-title" | "author" | "title-author";

/** One normalized name a work is cited by, and the work it names. */
export type CitationWorkForm = {
  readonly form: string;
  readonly workId: KitabWorkId;
  readonly kind: WorkFormKind;
};

/**
 * Fold a written work name to its comparison form: Unicode compatibility,
 * the apostrophe family Indonesian prose writes (`Imam Syafi’i` vs the
 * registry's `Imam Syafi'i`), comma spacing, whitespace and case. Only
 * spelling is folded; every letter that names the work stays, so a
 * near-miss is not a match.
 */
export function normalizeWorkName(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02bc\u02bb]/gu, "'")
    .replace(/\s*,\s*/gu, ", ")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();
}

/** The names one work is cited by, in the order the printed label uses them. */
function formsOfWork(work: KitabWork): readonly (readonly [string, WorkFormKind])[] {
  const forms: (readonly [string, WorkFormKind])[] = [
    [work.title, "title"],
    [work.author, "author"],
    [`${work.title}, ${work.author}`, "title-author"],
  ];
  if (work.shortTitle !== null) forms.push([work.shortTitle, "short-title"]);
  return forms;
}

/**
 * Every citation name the corpus's works carry, normalized. Built from
 * `KITAB_WORKS`, so adding a work adds its names to the lookup in one edit and
 * a name can never drift from the title the label writer prints.
 */
export const CITATION_WORK_FORMS: readonly CitationWorkForm[] = Object.values(KITAB_WORKS).flatMap(
  (work) =>
    formsOfWork(work).map(([form, kind]) => ({
      form: normalizeWorkName(form),
      workId: work.id,
      kind,
    })),
);

/**
 * The works one written name resolves to: exactly one work for a citation name
 * the registry carries once, several when two works share a name (the caller
 * refuses — ambiguity is not a choice the lookup may make), none when the
 * registry does not carry it.
 */
export function resolveWorkName(
  name: string,
  forms: readonly CitationWorkForm[] = CITATION_WORK_FORMS,
): readonly KitabWorkId[] {
  const normalized = normalizeWorkName(name).replace(/[,\s]+$/u, "");
  if (normalized === "") return [];
  const works = new Set<KitabWorkId>();
  for (const entry of forms) {
    if (entry.form === normalized) works.add(entry.workId);
  }
  return [...works];
}
