/**
 * The **label-level reads** over the citation grammars: which grammar a label
 * begins with, the address it carries, whether its grammar declares an address
 * list, every address the label names, and the addresses a label **contains**
 * when it begins with no grammar at all. The grammars and their patterns are
 * `chat-citation-grammar`'s; this module only asks them — split out for the
 * file-size cap, on the same terms as `chat-citation-range` (internal to the
 * domain pack, its public surface re-exported from the domain barrel through
 * `chat-citation-validator`).
 */
import { CITATION_GRAMMARS, type CitationGrammar } from "./chat-citation-grammar";
import { surahNumberForName } from "./surah-reference";

function grammarAtStart(
  label: string,
): { grammar: CitationGrammar; match: RegExpExecArray } | null {
  for (const grammar of CITATION_GRAMMARS) {
    const match = grammar.pattern().exec(label);
    if (match?.index !== 0) continue;
    return { grammar, match };
  }
  return null;
}

/**
 * The address a citation grammar identifies at the **start** of a label — the
 * head of an address list, and the read `chat-citation-reduce` reduces with.
 */
export function addressAtStart(label: string): string | null {
  const at = grammarAtStart(label);
  if (at === null) return null;
  const address = at.grammar.addressOf(at.match);
  return address !== null && address !== "" ? address : null;
}

/**
 * Whether the grammar a label **begins** with declares an address list
 * ({@link CitationGrammar.addressesOf}) — read from the grammar's own
 * structure, never inferred from the shape of the addresses {@link
 * addressesNamedBy} named. A consumer that decides a citation **per address**
 * must branch on this and on nothing else, and **this docstring is the one owner
 * of why**: the comparison site in `chat-citation-validator` points here instead
 * of restating it, and `SPECS.md` §3.7 keeps the reader-facing form.
 *
 * `false` covers both `[]` states, "no grammar at all" and "the grammar declares
 * no list": each names exactly one address and takes the extension rule.
 */
export function declaresAddressList(label: string): boolean {
  return grammarAtStart(label)?.grammar.addressesOf !== undefined;
}

/**
 * Every address the **first** citation grammar in a label names, `[]` when the
 * label begins with no grammar at all, or **`null`** when the grammar declares
 * a list it cannot enumerate. One entry for an ordinary citation; several for a
 * grammar whose form is a list ({@link CitationGrammar.addressesOf}) — the
 * Quran range, where the label is a set of addresses and grounding is decided
 * per address (ADR-0049), the range's **interior** included.
 *
 * A grammar that declares **no** list names exactly one address, and that
 * address is the label itself — not the shorter address {@link
 * CitationGrammar.addressOf} reduces it to. That keeps a consumer comparing
 * labels as **sets** honest: the hadith compound (`HR. Bukhari no. 5010—5011`)
 * names that compound, which no retrieved label equals, so
 * `HR. Bukhari no. 5010` retrieved never grounds it; a match with no address
 * core names nothing and still refuses.
 *
 * **The three states are distinct on purpose.** `[]` is "no grammar, or names
 * no address"; a non-empty list is the declared addresses; **`null` is
 * "declared, and unenumerable"**, which the caller refuses — never a
 * one-element list, the shape of a single-address declaration.
 *
 * The addresses come back in the grammar's own spelling (a range in ascending
 * ayah order); canonicalizing them for comparison belongs to
 * `chat-citation-validator`, which owns the comparison form.
 */
export function addressesNamedBy(label: string): readonly string[] | null {
  const at = grammarAtStart(label);
  if (at === null) return [];
  const declared = at.grammar.addressesOf?.(at.match);
  if (declared === null) return null;
  if (declared !== undefined) return declared.filter((address) => address !== "");
  const address = at.grammar.addressOf(at.match);
  return address === null || address === "" ? [] : [label];
}

/**
 * The Quran address shape whose surah slot is written by name. The address is
 * the one the Quran grammar already identified (`addressesNamedBy`), so this
 * read interprets only its `QS. <surah>:<ayah>` slot — never a second scan of
 * the draft.
 */
const QURAN_ADDRESS = /^Q\.?S(?:\.|\s)\s*([^\s:,[\]()]+)\s*:\s*(\p{Nd}+)$/iu;

/**
 * The corpus's numeric label for a Quran address whose surah is written by name
 * (`QS. Al-Baqarah:286` → `QS. 2:286`), or `null` when the address is already
 * numeric or names a surah the reviewed table does not carry.
 *
 * A named spelling addresses the same stored identity as its numeric label, so
 * it grounds exactly when the numeric label is retrieved. An unknown name maps
 * to nothing and stays refused — it is never guessed into a surah the draft did
 * not name. The ayah digits are left exactly as written; an ayah the corpus does
 * not carry still refuses because no retrieved label matches it.
 */
export function resolveNamedSurahAddress(address: string): string | null {
  const match = QURAN_ADDRESS.exec(address);
  if (match === null) return null;
  const token = match[1];
  const ayah = match[2];
  if (token === undefined || ayah === undefined) return null;
  if (/^\p{Nd}+$/u.test(token)) return null;
  const surah = surahNumberForName(token);
  if (surah === null) return null;
  return `QS. ${surah}:${ayah}`;
}

/**
 * One address a printed label contains, and the label text before it.
 *
 * {@link prefix} is the work and author a kitab label carries ahead of the
 * address. Two labels of **one** work share it whether or not they name the same
 * bab (a printed page can hold two chapters), so it is what tells one work's page
 * from another work's.
 */
export interface LabelAddress {
  /** The address the grammar read, in the grammar's own spelling. */
  readonly address: string;
  /** The label text before the address, as the label spells it. */
  readonly prefix: string;
}

/**
 * Every address the grammars read **inside** a label that does not itself begin
 * with one, in the grammar's own spelling, with the label text each one follows.
 *
 * A kitab label is `<Work>, <Author>, Jilid N, Hal. M, Bab …`: the printed label
 * a reader turns to, whose work and author precede the address by design. The
 * string a draft can copy is the whole label, while the string the gate compares
 * is the address inside it, so the gate has to know the address belongs to that
 * label — this read is what names it, and {@link LabelAddress.prefix} is the
 * work it belongs to.
 *
 * A label that **begins** with a grammar is already an address — the ordinary
 * Quran and hadith labels, and a kitab chunk whose citation is its address — so
 * it contributes nothing here: its comparison form is the address itself, and a
 * second, narrower spelling of it would let a citation ground on a label the
 * retrieved chunk does not print.
 *
 * The readings are the grammars' own (`addressOf` and the match's position),
 * never a second pattern: a grammar that does not match contributes nothing, and
 * a match a grammar cannot reduce to an address contributes nothing to ground on.
 */
export function addressesInsideLabel(label: string): readonly LabelAddress[] {
  if (grammarAtStart(label) !== null) return [];
  const addresses: LabelAddress[] = [];
  for (const grammar of CITATION_GRAMMARS) {
    for (const match of label.matchAll(grammar.pattern())) {
      const address = grammar.addressOf(match);
      if (address !== null && address !== "") {
        addresses.push({ address, prefix: label.slice(0, match.index) });
      }
    }
  }
  return addresses;
}

/**
 * Every address a label names **when labels are compared as sets** — the read
 * the eval's injected grammar exposes: a label that begins with a grammar
 * declares through {@link addressesNamedBy} (the Quran range's addresses, or
 * itself), and a printed label whose address sits inside it
 * (`<Work>, <Author>, Jilid N, Hal. M, Bab …`) names the address
 * {@link addressesInsideLabel} reads there.
 *
 * The two are one answer, so a consumer comparing a required citation against
 * an accepted label needs one call and no second notion of what a label names.
 * A Quran surah spelled by name is compared as its numeric corpus label
 * ({@link resolveNamedSurahAddress}); an unknown name stays whole and matches
 * nothing. The citation gate keeps calling {@link addressesNamedBy} for its own
 * decision: a comparison form is not a claim about which address a span may
 * ground, and widening that read would let a printed label's work text decide a
 * span.
 */
export function addressesNamedByLabel(label: string): readonly string[] | null {
  const named = addressesNamedBy(label);
  if (named === null) return null;
  const addresses =
    named.length > 0 ? named : addressesInsideLabel(label).map((found) => found.address);
  return addresses.map((address) => resolveNamedSurahAddress(address) ?? address);
}
