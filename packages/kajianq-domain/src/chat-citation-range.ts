import { SURAH_AYAH_COUNTS } from "./surah-names";
import { surahNumberForName } from "./surah-reference";

/**
 * The addresses a Quran **range** names (ADR-0049).
 *
 * The gate's rule is strict-whole — a citation that names a list of addresses
 * grounds only when **every** address it names is in the retrieved context —
 * so "which addresses does this range name" must be answered the way a reader
 * answers it, not from the numbers the writer happened to type. `QS. 2:255-260`
 * names 255 through 260: the interior is what makes a range a range, and
 * enumerating only its endpoints grounds a citation on two retrieved verses
 * while four it names were never retrieved.
 *
 * Three properties are load-bearing:
 *
 * - **Bounded by the surah's own Tanzil ayah count.** The counts are the domain
 *   pack's static table (`SURAH_AYAH_COUNTS`, the same data
 *   `detectSurahReference` validates an explicit address against), so a span
 *   can never enumerate more addresses than the surah has. A surah written by
 *   **name** resolves through the reviewed name table to the same Tanzil number
 *   ({@link surahNumberForName}), so its range is bounded by that surah's own
 *   count; a name outside the table is unenumerable and refuses like any other
 *   list that cannot be verified. Only the surah's bound is ever read here: this
 *   module learns nothing about what a chunk contains, and it is given the
 *   grammar's captures, not the draft.
 * - **The interior, and every number a chain writes.** One rule reads both
 *   shapes: the numbers are collected — the head's ayah then each dash-joined
 *   number — and the whole span from the smallest to the largest is named. So
 *   `QS. 2:255-260` names its four interior verses, and `QS. 3:1-2-3` names
 *   3:1, 3:2 **and** 3:3 instead of letting the trailing `-3` ride in un-named
 *   on a scanned `QS. 3:1-2`.
 * - **Fail-closed on anything it cannot enumerate.** An ayah the surah cannot
 *   have (`QS. 2:1-999`, `QS. 2:0-5`), a surah number outside the table, a
 *   number written in another script's digits (the digit posture refuses those
 *   at the comparison site): a list that cannot be enumerated is a list the
 *   gate **cannot verify**, so the citation must refuse rather than ground on a
 *   shorter reading of it.
 *
 *   That refusal is returned as **`null`** — the third state of the naming
 *   declaration, not a list at all. A **one-element list** means "this grammar
 *   declares a single address", so an unverifiable span encoded that way is
 *   indistinguishable from it at the comparison site: the per-address rule
 *   would skip the span and the shortened-label rule would ground it on its
 *   head, so a spaced `QS. 2:255 - 999` would ground on `QS. 2:255` while its
 *   glued twin refuses — the spaced form weaker than the glued one at exactly
 *   the address ADR-0049 names as the refusal case. `null` carries the one
 *   meaning a list cannot ("declared, and unverifiable"), and
 *   `addressesNamedBy` passes it through so the refusal is decided where the
 *   declaration is read.
 *
 *   Returning the written numbers instead would make the refusal depend on the
 *   impossible member being absent from a corpus that is supposed to hold only
 *   Tanzil-valid addresses: true today, but a refusal that rests on corpus
 *   purity is not a refusal a safety gate may rest on.
 */

/**
 * The Quran head's two address slots: the surah token as written (a number or a
 * name) and the ayah digits. The Quran grammar's pattern owns the address;
 * this parser reads the slots from the head that grammar captured, for every
 * consumer that needs them — the range bound below and the named-surah resolver
 * in `chat-citation-addresses` — so the comparison form carries no second
 * reading of the shape. The head is anchored at both ends: the head the grammar
 * captured is the whole address, or nothing is read.
 *
 * The ayah is read in the grammar's own `\p{Nd}` class. A head written in
 * another script's decimal digits is recognised, then fails closed where
 * `Number` cannot enumerate it.
 */
export interface QuranHead {
  /** The surah token as the label spells it: a number or a reviewed name. */
  readonly surah: string;
  /** The ayah digits as written, in the grammar's digit class. */
  readonly ayah: string;
  /** The index where {@link ayah} starts, for a range to substitute the number. */
  readonly ayahStart: number;
  /** The index just past {@link ayah}. */
  readonly ayahEnd: number;
}

const QURAN_HEAD = /^(Q\.?S(?:\.|\s)\s*)([^\s:,[\]()]+)(\s*:\s*)(\p{Nd}+)(\s*)$/iu;

/**
 * The two slots of a Quran head, or `null` when the text is not the head shape
 * the grammar captures. The surah token is returned as written, so a numeric
 * address stays numeric and a named one carries its spelling to the surah-name
 * table.
 */
export function quranHeadOf(head: string): QuranHead | null {
  const match = QURAN_HEAD.exec(head);
  const surah = match?.[2];
  const ayah = match?.[4];
  if (match === null || surah === undefined || ayah === undefined) return null;
  const ayahEnd = match[0].length - (match[5] ?? "").length;
  return { surah, ayah, ayahStart: ayahEnd - ayah.length, ayahEnd };
}

/** Replace the head's ayah with another, keeping the surah exactly as written. */
function withAyah(head: string, ayah: string): string {
  const parsed = quranHeadOf(head);
  if (parsed === null) return head;
  return `${head.slice(0, parsed.ayahStart)}${ayah}${head.slice(parsed.ayahEnd)}`;
}

/**
 * The ayah bound for a surah token: its Tanzil count when the token is a number
 * or a name in the reviewed surah-name table, or `null` when it names no surah
 * the table holds (an impossible surah or an unknown name, which refuses like
 * any other unenumerable list).
 */
function boundFor(surahToken: string): number | null {
  const surah = Number(surahToken);
  if (Number.isInteger(surah)) return SURAH_AYAH_COUNTS[surah - 1] ?? null;
  const named = surahNumberForName(surahToken);
  return named === null ? null : (SURAH_AYAH_COUNTS[named - 1] ?? null);
}

/**
 * Every address the Quran grammar's match names: the range's whole span in
 * ascending ayah order, `[head]` for a single address (no chain), or **`null`**
 * when the form declares a list it cannot enumerate.
 *
 * `null` is the fail-closed signal documented above, deliberately not a list: a
 * one-element list means "this form names exactly this one address" (the
 * ordinary single address, and a grammar that declares no list at all), so the
 * refusal is a state of the declaration rather than a one-element reading of the
 * text — which is why the function does not take the written label.
 *
 * `head` and `chain` are the grammar's two captures — the `surah:ayah` head and
 * the raw dash-joined tail (`-2`, `-2-3`, `—256`), empty when the citation is a
 * single address. A single address comes back as itself, so a caller can
 * compare labels as sets without special-casing the ordinary form.
 */
export function quranRangeAddresses(
  head: string | undefined,
  chain: string | undefined,
): readonly string[] | null {
  if (head === undefined || head === "") return [];
  const tails = (chain ?? "").match(/\p{Nd}+/gu) ?? [];
  if (tails.length === 0) return [head];
  const parsed = quranHeadOf(head);
  const ayah = parsed === null ? Number.NaN : Number(parsed.ayah);
  const bound = parsed === null ? null : boundFor(parsed.surah);
  if (bound === null || !Number.isInteger(ayah)) return null;
  let low = ayah;
  let high = ayah;
  for (const tail of tails) {
    const n = Number(tail);
    if (!Number.isInteger(n)) return null;
    if (n < low) low = n;
    if (n > high) high = n;
  }
  // An address the surah cannot have makes the span unenumerable as a set of
  // real addresses, and an unverifiable list refuses (never a shorter reading).
  if (low < 1 || high > bound) return null;
  const named: string[] = [];
  for (let n = low; n <= high; n += 1) named.push(withAyah(head, String(n)));
  return named;
}
