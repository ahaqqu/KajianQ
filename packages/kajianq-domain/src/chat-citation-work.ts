import { KITAB_GRAMMAR } from "./chat-citation-grammar";
import { stripCitationFormatting } from "./chat-citation-spelling";
import { KITAB_WORKS, type KitabWork, type KitabWorkId } from "./kitab-source";

/**
 * The **work lookup** the citation gate reads when a kitab citation names a work:
 * the vocabulary every work is known by, the token immediately before the
 * address that names one, and the deterministic read of that token.
 *
 * A kitab citation is `<Work>, <Author>, Jilid N, Hal. M, Bab …`. The address
 * grammar reads only the address, so the printed label's work is a second fact
 * the gate has to read. The read is deliberately local: only the token that
 * **ends** where the address begins is resolved, by exact lookup against the
 * corpus registry's own names. A token the registry does not carry refuses; it
 * is never guessed, and the token's neighbours are read only to catch the one
 * conflict the printed form makes possible (a title in front of a different
 * author's name).
 *
 * The vocabulary is data on `KITAB_WORKS`, the same registry the label writer
 * prints from (`formatKitabCitation`), so a work's citation name and the gate's
 * recognition of it are one fact. The short title is curated on each entry for
 * exactly that reason: it is a citation form, never a computed abbreviation.
 */

/** The kind of name a work form is: the label's two slots, and their pair. */
type WorkFormKind = "title" | "short-title" | "author" | "title-author";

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
 *
 * The name must be the **whole** token, not a suffix of prose: the comparison
 * is exact after {@link normalizeWorkName}, so a token carrying an extra word
 * resolves to nothing rather than to the work it resembles.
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

/** The longest form ending at a word boundary, and every work that form names. */
type SuffixMatch = { readonly form: string; readonly workIds: readonly KitabWorkId[] };

function longestSuffixMatch(
  normalized: string,
  forms: readonly CitationWorkForm[],
  kind?: WorkFormKind,
): SuffixMatch | null {
  let best: SuffixMatch | null = null;
  for (const entry of forms) {
    if (kind !== undefined && entry.kind !== kind) continue;
    if (!normalized.endsWith(entry.form)) continue;
    const start = normalized.length - entry.form.length;
    // A form glued to a preceding word character is part of a longer name
    // (`XAl-Umm`), not a name of its own.
    if (start > 0 && /[\p{L}\p{N}]/u.test(normalized[start - 1] ?? "")) continue;
    if (best === null || entry.form.length > best.form.length) {
      best = { form: entry.form, workIds: [entry.workId] };
    } else if (entry.form.length === best.form.length) {
      best = { form: entry.form, workIds: [...new Set([...best.workIds, entry.workId])] };
    }
  }
  return best;
}

/**
 * Whether a normalized prefix ends with a kitab address rather than a work
 * name. A citation list can put a second address after a comma
 * (`… Jilid 1, Hal. 313, Jilid 4, Hal. 47`); that field is the address
 * grammar's own, so it is a bare address, not an unresolved work token.
 */
function endsWithAddress(normalized: string): boolean {
  return /(?:^|,\s*)Hal\.\s*\p{Nd}+$/iu.test(normalized);
}

/**
 * What the text immediately before an address says about the work it belongs to:
 * no work at all (a bare address), exactly one work, several works (an
 * ambiguous token), a label-shaped token the registry does not carry
 * (`unresolved`), or two works named in the printed form's two slots
 * (`conflict`).
 */
export type WrittenWork =
  | { readonly kind: "none" }
  | { readonly kind: "work"; readonly workId: KitabWorkId }
  | { readonly kind: "ambiguous"; readonly workIds: readonly KitabWorkId[] }
  | { readonly kind: "unresolved" }
  | { readonly kind: "conflict"; readonly workId: KitabWorkId; readonly otherWorkId: KitabWorkId };

/**
 * The window before an address the read inspects. A work name and the author
 * it pairs with are shorter than this, so the bound keeps the read local to the
 * citation span instead of scanning the answer; a name that needs a longer
 * window is not the token immediately before the address.
 */
const WORK_WINDOW_CHARS = 160;

/**
 * Read the work token that ends where the address begins.
 *
 * **The printed form.** A label writes `<title>, <author>, ` before the address.
 * The longest registered form ending there is the token — the pair for a full
 * printed label, the author when only that is written, the title or short title
 * for a work-only or short-title citation. A title immediately before a matched
 * author is the printed form's first slot, so it must name the same work; a
 * different one is a draft naming two works in one label, and it refuses.
 *
 * **A bare address.** Text that does not end in a registered form and has no
 * label comma is the bare-address path (`; Jilid …`, `dan Jilid …`): the
 * existing ambiguity rule decides it. A comma-delimited field that is not an
 * address and resolves to nothing is a label-shaped token the lookup cannot
 * read — refused, never treated as bare, because that would ground by
 * elimination.
 */
export function writtenWorkBefore(
  textBefore: string,
  forms: readonly CitationWorkForm[] = CITATION_WORK_FORMS,
): WrittenWork {
  const window = stripCitationFormatting(
    textBefore.slice(Math.max(0, textBefore.length - WORK_WINDOW_CHARS)),
  );
  const trimmed = window.trimEnd();
  const labelled = trimmed.endsWith(",");
  const normalized = normalizeWorkName(labelled ? trimmed.slice(0, -1) : trimmed);
  if (normalized === "") return { kind: "none" };

  const matched = longestSuffixMatch(normalized, forms);
  if (matched === null) {
    if (!labelled || endsWithAddress(normalized)) return { kind: "none" };
    return { kind: "unresolved" };
  }
  if (matched.workIds.length > 1) return { kind: "ambiguous", workIds: matched.workIds };
  const workId = matched.workIds[0]!;

  const before = normalized
    .slice(0, normalized.length - matched.form.length)
    .replace(/[^\p{L}\p{N}]+$/u, "");
  const previous = longestSuffixMatch(before, forms, "title");
  const previousShort = longestSuffixMatch(before, forms, "short-title");
  const prior = previous ?? previousShort;
  if (prior !== null) {
    if (prior.workIds.length > 1) return { kind: "ambiguous", workIds: prior.workIds };
    const other = prior.workIds[0]!;
    if (other !== workId) return { kind: "conflict", workId, otherWorkId: other };
  }
  return { kind: "work", workId };
}

/**
 * The work a printed label's own prefix names, for the label side of the gate:
 * the exact registered form its `<title>, <author>` (or title alone) equals.
 * Several works means the prefix is ambiguous and resolves to none; a prefix
 * the registry does not carry resolves to none — never to a guess.
 */
export function resolveWorkPrefix(prefix: string): KitabWorkId | null {
  const works = resolveWorkName(prefix);
  return works.length === 1 ? works[0]! : null;
}

/** Whether a comparison-form citation label is a kitab address. */
export function isKitabAddress(label: string): boolean {
  return KITAB_GRAMMAR.pattern().exec(label)?.index === 0;
}
