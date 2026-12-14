import { KITAB_WORKS } from "./kitab-works";
import { normalizeCitationLabel, normalizeCitationPrefix } from "./chat-citation-normalize";
import type { WorkClaims } from "./chat-citation-labels";

/**
 * The **work a draft names beside a claimed address** — the draft-side half of
 * the kitab attribution rule.
 *
 * A kitab address is not unique across works: `Al-Umm` and `Al-Mudawwana` both
 * print `Jilid 1, Hal. 32`, so an address alone names no single printed page.
 * The label side counts the works that claim an address
 * ({@link WorkClaims}); this module reads the other half, the work text a draft
 * writes immediately before the address, so the gate can decide an address the
 * retrieved set cannot: the draft's own attribution.
 *
 * **The work text is the label's own prefix, never a second notion of it.** A
 * printed label is `<Work>, <Author>, Jilid N, Hal. M, Bab …`, and the text the
 * label carries before its address is exactly what a draft copies when it names
 * the work. The vocabulary this module reads against is therefore the prefixes
 * of the retrieved labels, plus the corpus registry the label writer prints
 * those prefixes from — a work the retrieved set does not carry still has to be
 * recognisable as a work, or naming it would read as naming nothing.
 *
 * **The read is narrow on purpose.** Only the text immediately before the
 * address counts, and only when it ends with a work text in the label's own
 * order. A work mentioned earlier in the sentence, or anywhere else in the
 * answer, does not attribute the address: an answer naming three works in
 * passing must not have its citations assigned to whichever one the gate found
 * first. A work text with prose in front of it still counts when the work text
 * is the suffix (`Menurut Al-Umm, Imam Syafi'i, `), and a label-shaped prefix
 * no retrieved work matches is reported as unrecognised rather than guessed —
 * the fail-closed direction the gate defaults to.
 */

/** One work text a draft may write, and the label prefix it names. */
export interface WorkText {
  /** The normalized work text (`Al-Umm`, `Imam Syafi'i`, `Al-Umm, Imam Syafi'i`). */
  readonly text: string;
  /** The normalized label prefix the work's addresses are claimed under. */
  readonly work: string;
}

/** What the draft wrote immediately before a claimed address. */
export type CitedWork =
  | { readonly kind: "named"; readonly work: string }
  /** A label-shaped prefix no retrieved work text matches: never guessed. */
  | { readonly kind: "unrecognised" }
  /** No work text immediately before the address: the set's claim rule decides. */
  | { readonly kind: "none" };

/** How far before a citation the work text is read. A label prefix is short;
 * prose further back is not the attribution and must not be scanned for a name. */
const ATTRIBUTION_WINDOW = 160;

/** A work text is a name, not a sentence: bounded words and characters, opening
 * with a capital or a digit, and carrying no sentence or bracket punctuation. */
const MAX_WORK_FIELD_WORDS = 5;
const MAX_WORK_FIELD_CHARS = 48;

/** The label prefix every corpus work prints, and the texts a draft may write
 * for it: the title alone, the author alone, and the `title, author` prefix the
 * citation label carries. Registry order is not significant; the read sorts by
 * length so the most specific suffix wins. */
function registryWorkTexts(): readonly WorkText[] {
  const texts: WorkText[] = [];
  const seen = new Set<string>();
  for (const work of Object.values(KITAB_WORKS)) {
    const prefix = normalizeCitationLabel(`${work.title}, ${work.author}`);
    for (const raw of [work.title, work.author, `${work.title}, ${work.author}`]) {
      const text = normalizeCitationLabel(raw);
      if (text === "" || seen.has(text)) continue;
      seen.add(text);
      texts.push({ text, work: prefix });
    }
  }
  return texts;
}

const REGISTRY_WORK_TEXTS = registryWorkTexts();

/**
 * The work texts a draft is read against: every prefix the retrieved labels
 * claim their addresses under, then the corpus registry's own texts.
 *
 * A retrieved prefix comes first so a label that spells its work in a form the
 * registry does not carry is still read as that label's work; the registry
 * follows so a work the retrieved set **does not carry** is still recognised as
 * a work when the draft names it. The longest matching text wins, so
 * `Al-Umm, Imam Syafi'i` is preferred over `Al-Umm` and `Imam Syafi'i`.
 */
export function workTextsOf(workClaims: WorkClaims): readonly WorkText[] {
  const texts: WorkText[] = [];
  const seen = new Set<string>();
  for (const byWork of workClaims.values()) {
    for (const prefix of byWork.keys()) {
      if (prefix === "" || seen.has(prefix)) continue;
      seen.add(prefix);
      texts.push({ text: prefix, work: prefix });
    }
  }
  for (const entry of REGISTRY_WORK_TEXTS) {
    if (seen.has(entry.text)) continue;
    seen.add(entry.text);
    texts.push(entry);
  }
  return texts.sort((a, b) => b.text.length - a.text.length);
}

/**
 * The work a draft names immediately before the citation span starting at
 * `start`, read against `workTexts`.
 *
 * The text read is the draft's own characters before the span, bounded to
 * {@link ATTRIBUTION_WINDOW}, because a work name is written in the label's
 * order beside its address and a name further back is prose about the answer,
 * not an attribution of this citation. Only the prefix's **tail** is compared —
 * a work-text suffix and the trailing label-shaped fields — so a work named
 * earlier in the sentence cannot attribute the address unless it abuts it.
 */
export function citedWorkAt(
  draft: string,
  start: number,
  workTexts: readonly WorkText[],
): CitedWork {
  const prefix = normalizeCitationPrefix(attributionPrefixAt(draft, start));
  if (prefix === "") return { kind: "none" };
  for (const text of workTexts) {
    if (endsAtWordBoundary(prefix, text.text)) return { kind: "named", work: text.work };
  }
  return isLabelPrefixShaped(prefix) ? { kind: "unrecognised" } : { kind: "none" };
}

/**
 * The draft's text before `start`, bounded to the attribution window.
 *
 * There is deliberately no sentence cut: a period is part of the address
 * vocabulary this read sits beside (`Hal.`, `no.`), so cutting on one would
 * slice the prefix mid-address. The window alone keeps the read linear, and
 * both reads over the result — the work-text suffix and the label shape — only
 * look at the prefix's tail, so text from an earlier sentence cannot change the
 * answer unless the work text itself abuts the address.
 */
function attributionPrefixAt(draft: string, start: number): string {
  return draft.slice(Math.max(0, start - ATTRIBUTION_WINDOW), start);
}

/** Whether `prefix` ends with `text` as a whole word — `bukanAl-Umm` is not a
 * mention of the work `Al-Umm`. Case is significant, like every comparison form:
 * a differently cased work text is not the retrieved work's own spelling. */
function endsAtWordBoundary(prefix: string, text: string): boolean {
  if (text === "" || !prefix.endsWith(text)) return false;
  const before = prefix[prefix.length - text.length - 1];
  return before === undefined || !/[\p{L}\p{N}]/u.test(before);
}

/** A name-shaped comma-separated field: bounded, capital- or digit-led, and no
 * punctuation that would make it prose. Apostrophes and dashes stay part of a
 * name (`Imam Syafi'i`, `Al-Umm`). */
function isNameField(field: string): boolean {
  if (field === "" || field.length > MAX_WORK_FIELD_CHARS) return false;
  if (field.split(" ").length > MAX_WORK_FIELD_WORDS) return false;
  if (!/^[\p{Lu}\p{N}]/u.test(field)) return false;
  return !/[.!?;:()[\]"“”]/u.test(field);
}

/**
 * Whether the prefix is written in the label's own order — `<Work>, <Author>`
 * immediately before the address — without matching a work text. This is the
 * state that must refuse: a work name the gate cannot attest is not the same as
 * no work name, and the fail-closed direction keeps a made-up work from
 * inheriting a retrieved address.
 */
function isLabelPrefixShaped(prefix: string): boolean {
  const fields = prefix.split(",").map((field) => field.trim());
  return fields.length >= 2 && fields.slice(-2).every(isNameField);
}
