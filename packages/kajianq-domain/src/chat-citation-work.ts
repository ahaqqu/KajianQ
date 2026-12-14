import { KITAB_GRAMMAR } from "./chat-citation-grammar";
import { stripCitationFormatting } from "./chat-citation-spelling";
import {
  CITATION_WORK_FORMS,
  normalizeWorkName,
  resolveWorkName,
  type CitationWorkForm,
  type WorkFormKind,
} from "./chat-citation-work-forms";
import type { KitabWorkId } from "./kitab-source";

/**
 * The **work lookup** the citation gate reads when a kitab citation names a work:
 * the token immediately before the address that names one, and the deterministic
 * read of that token. The vocabulary it resolves against lives in
 * `chat-citation-work-forms`, next to the registry-derived forms and the
 * comparison form's spelling fold.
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

// The vocabulary lives in `chat-citation-work-forms` (the file-size split); this
// module is its consumer and re-exports it, so a caller still reads the lookup
// through one import path.
export {
  CITATION_WORK_FORMS,
  normalizeWorkName,
  resolveWorkName,
  type CitationWorkForm,
} from "./chat-citation-work-forms";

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
  return /(?:^|[\s,;:.])Hal\.\s*\p{Nd}+(?:[-‐‑‒–—―−]\p{Nd}+)?$/iu.test(normalized);
}

/**
 * The separators and closing delimiters that can trail the field immediately
 * before an address: whitespace, the punctuation a sentence or list uses, dashes
 * and the bracket/quote family a citation is wrapped in. Markdown emphasis is
 * already gone (`stripCitationFormatting`). A separator is **not** part of the
 * field it separates: the token read has to see the same token whether the draft
 * wrote `Al-Umm, Jilid …`, `Al-Umm. Jilid …` or `Al-Umm — Jilid …`.
 */
const TRAILING_SEPARATOR = /[\s,;:.!?…·•\-‐‑‒–—―−)\]}>»”"'`]+$/u;

/**
 * A boundary between the fields a draft writes before an address: comma,
 * semicolon, colon, a sentence stop followed by space or end, a line break, a
 * bracket/quote family member, or a spaced dash. A dash inside a name
 * (`al-Kubra`, `al-Darimi`) is not a boundary — only one with whitespace on both
 * sides is.
 */
const FIELD_BOUNDARY = /[,;:\n]|[.!?](?=\s|$)|[[\](){}<>«»“”"]|\s[-‐‑‒–—―−]\s/gu;

/**
 * The text after the last field boundary — the field the trailing token read
 * inspects when no registered form ends at the address. The whole window when it
 * carries no boundary.
 */
function trailingField(text: string): string {
  let start = 0;
  for (const match of text.matchAll(FIELD_BOUNDARY)) {
    start = match.index + match[0].length;
  }
  return text.slice(start);
}

/** Whether a word carries a capital letter — the shape a proper name's words have. */
function hasCapital(word: string): boolean {
  return /\p{Lu}/u.test(word);
}

/** One field word in the vocabulary's comparison form, without the punctuation
 * a word carries from the written field (`Al-Umm,` → `al-umm`). */
function normalizedWord(word: string): string {
  return normalizeWorkName(word).replace(/[,\s.]+$/u, "");
}

/**
 * Whether a field is **name-shaped**: text that occupies the label slot and can
 * only be an attribution the lookup failed to resolve — never ordinary prose
 * that happens to precede an address.
 *
 * The test is registry-anchored, so it decides *where a token is*, never what
 * counts as a work name:
 *
 * - a word is a glued variant of a registered form (`XAl-Umm`, `Al-Ummi`);
 * - a registered form occurs in the field beside more text (`Al-Mudawwana
 *   al-Kubra`, `Al-Umm lain`) — an extension of a declared name, the near-miss a
 *   prefix or fuzzy match would resolve to the wrong work;
 * - the field carries Arabic script (`الأم`), which is how a work is named in
 *   Arabic rather than a spelling of prose;
 * - two or more consecutive words carry a capital (`Imam Nawawi`, `Fath
 *   al-Bari`) — a written proper name the registry does not declare.
 *
 * Everything else is prose: `Lihat`, `Menurutnya`, `Sebagaimana disebutkan`,
 * `Dalam pembahasan ini`. Those leave no token, so the address stays bare.
 */
function nameShaped(field: string, forms: readonly CitationWorkForm[]): boolean {
  const words = field
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== "");
  if (words.length === 0) return false;
  if (/\p{Script=Arabic}/u.test(field)) return true;
  const normalized = words.map(normalizedWord);
  for (const word of normalized) {
    if (word === "") continue;
    if (forms.some((entry) => entry.form === word)) continue;
    // A name glued to an extra character is a different name: a prefix or suffix
    // of a declared form is the near-miss the exact read refuses.
    if (forms.some((entry) => word.startsWith(entry.form) || word.endsWith(entry.form))) {
      return true;
    }
  }
  // A declared name with more text around it in the same field: the field is an
  // extension of a name, not the name, so it is refused rather than read as prose.
  const whole = normalizeWorkName(field);
  for (const entry of forms) {
    for (let from = 0; ;) {
      const at = whole.indexOf(entry.form, from);
      if (at === -1) break;
      from = at + 1;
      const before = whole[at - 1];
      if (at > 0 && before !== undefined && /[\p{L}\p{N}]/u.test(before)) continue;
      // A form that ends the field would have resolved above; an occurrence
      // before the field's end is an extension.
      if (at + entry.form.length < whole.length) return true;
    }
  }
  // A run of capitalized words is a written proper name, not a sentence's own
  // first word: one capitalized word alone is how Indonesian prose starts.
  let run = 0;
  for (const word of words) {
    run = hasCapital(word) ? run + 1 : 0;
    if (run >= 2) return true;
  }
  return false;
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
 * **Where the token ends.** The separator between a token and the address is
 * not part of either: a comma, a period, a colon, a dash, a newline, whitespace
 * or a closing delimiter all end the token the same way, so
 * `Al-Umm, Jilid …` and `Al-Umm. Jilid …` are one token. The read strips that
 * trailing separator before matching and never depends on it being a comma.
 *
 * **A bare address.** Text that ends in no registered form and carries no
 * name-shaped field before the address is the bare-address path (`Lihat
 * Jilid …`, `; Jilid …`, `dan Jilid …`, and a citation list's later address):
 * the existing ambiguity rule decides it. A name-shaped field the lookup cannot
 * resolve (`Al-Mudawwana al-Kubra`, `الأم`, `Imam Nawawi`) is refused, never
 * treated as bare — that would ground the address by elimination.
 */
export function writtenWorkBefore(
  textBefore: string,
  forms: readonly CitationWorkForm[] = CITATION_WORK_FORMS,
): WrittenWork {
  const window = stripCitationFormatting(
    textBefore.slice(Math.max(0, textBefore.length - WORK_WINDOW_CHARS)),
  );
  const trimmed = window.replace(TRAILING_SEPARATOR, "");
  const normalized = normalizeWorkName(trimmed);
  if (normalized === "") return { kind: "none" };

  const matched = longestSuffixMatch(normalized, forms);
  if (matched === null) {
    const field = trailingField(trimmed);
    if (field.trim() === "") return { kind: "none" };
    if (endsWithAddress(normalizeWorkName(field))) return { kind: "none" };
    return nameShaped(field, forms) ? { kind: "unresolved" } : { kind: "none" };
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
