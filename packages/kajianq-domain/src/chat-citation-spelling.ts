/**
 * How a citation address is **spelled** in the comparison form: the characters
 * and separators it compares in, and the collection name a hadith address
 * carries. Which address a label carries is the grammar's `addressOf`; whether it
 * is grounded is `chat-citation-validator`'s.
 */
import { canonicalCollectionName } from "./chat-citation-collection";
import { rewriteHadithCollections } from "./chat-citation-grammar";

/**
 * Invisible formatting (`\p{Cf}`) carries no address information but splits the
 * digit tokens around it, so `no. 50\u200c10` must compare as `no. 5010`.
 * Reached through a function, never a shared `g` regex: `lastIndex` state would
 * make the gate order-dependent.
 */
const INVISIBLE_FORMATTING_CHAR = /\p{Cf}/u;

/**
 * Markdown emphasis wrappers: the other characters a citation's comparison form
 * drops. They are formatting, not address — `_HR. Bukhari no. 5010_` says what
 * the bare label says — and **one rule decides that for both directions of the
 * gate**: the comparison form drops them from a label, and the scan that finds
 * citation spans reads through them the same way. A wrapper the scan did not
 * read through would hide the answer's own italic citation from the grounded
 * direction (a false refusal) and leave a fabricated italic citation unjudged
 * (the fail-open direction), because the two sides would disagree about what is
 * formatting.
 *
 * **A marker between two digits is not a wrapper.** The draft wrote two digit
 * runs, and dropping the marker would join them into one address — `QS. 2:2*55`
 * would compare as `QS. 2:255` and ground a garbled citation. It becomes a
 * separator instead, so the runs stay two addresses and the garbled citation
 * refuses. A marker beside a non-digit — the wrapper around a whole number
 * (`QS. 2:**255**`) or around an address — drops as a wrapper and grounds.
 */
const MARKDOWN_EMPHASIS_CHAR = /[*_`]/u;

/** The digit class the grammars read an address in, for the between-digits rule. */
const DIGIT_CHAR = /\p{Nd}/u;

/** True for the characters a citation's comparison form drops as formatting. */
function isFormatting(character: string): boolean {
  return INVISIBLE_FORMATTING_CHAR.test(character) || MARKDOWN_EMPHASIS_CHAR.test(character);
}

/**
 * Whether the marker at `index` sits between two digits the draft wrote apart:
 * the last kept character is a digit, and the next character the comparison form
 * keeps is one too. The lookahead skips the rest of the marker run, so
 * `2**55` and `2*\u200c*55` split once.
 */
function sitsBetweenDigits(text: string, index: number, before: string | undefined): boolean {
  let next = index + 1;
  while (next < text.length && isFormatting(text[next] ?? "")) next += 1;
  const after = text[next];
  return (
    before !== undefined && DIGIT_CHAR.test(before) && after !== undefined && DIGIT_CHAR.test(after)
  );
}

/**
 * Drop the characters a citation's comparison form treats as formatting —
 * invisible formatting and markdown emphasis wrappers — from a label or an
 * answer. Both directions of the gate read through this one set, so what the
 * comparison form calls formatting is never a character the scan reads as
 * address. The one exception is a markdown marker **between two digits**, which
 * becomes a separator instead of vanishing (see {@link MARKDOWN_EMPHASIS_CHAR}).
 */
export function stripCitationFormatting(text: string): string {
  return stripCitationFormattingWithOffsets(text).text;
}

/**
 * {@link stripCitationFormatting}, carrying the **offset policy** a scan of the
 * stripped text needs: `offsets[i]` is the index in `text` of the character at
 * `i` in the returned string, plus a final sentinel at `text.length`, so each
 * match maps back to where the draft wrote it and dropped characters inside the
 * match stay inside the mapped span. The separator the between-digits rule
 * inserts maps to the first marker it replaced, so a span ends where the draft
 * stopped naming one address.
 */
export function stripCitationFormattingWithOffsets(text: string): {
  text: string;
  offsets: number[];
} {
  let stripped = "";
  const offsets: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index] ?? "";
    if (INVISIBLE_FORMATTING_CHAR.test(character)) continue;
    if (MARKDOWN_EMPHASIS_CHAR.test(character)) {
      // A marker between two digits keeps them apart; any other marker is a
      // wrapper and vanishes. The second marker of a run sees the inserted space
      // as its `before`, so a run inserts one separator, not one per character.
      if (sitsBetweenDigits(text, index, stripped[stripped.length - 1])) {
        stripped += " ";
        offsets.push(index);
      }
      continue;
    }
    stripped += character;
    offsets.push(index);
  }
  offsets.push(text.length);
  return { text: stripped, offsets };
}

/**
 * Fullwidth digits (U+FF10–U+FF19) are the one `\p{Nd}` block that is a
 * rendering variant of the ASCII digits the corpus labels carry, so they fold to
 * ASCII. Other blocks stay unfolded — a general fold needs a per-block zero
 * table — leaving them recognised and refused (posture on `CITATION_GRAMMARS`).
 */
const FULLWIDTH_DIGITS = /[\uFF10-\uFF19]/g;

/** Fold the fullwidth digit block to the ASCII digits the corpus labels use. */
export function foldAddressDigits(text: string): string {
  return text.replace(FULLWIDTH_DIGITS, (digit) =>
    String.fromCharCode(digit.charCodeAt(0) - 0xfee0),
  );
}

/**
 * Canonicalize a citation's **spelling** to the product's forms, so two spellings
 * of one address compare equal: the dotted `Q.S.` variant folds to `QS.`, the
 * hadith marker's separator folds to `HR. ` in every width and spacing the
 * grammar admits (ASCII dot, fullwidth and ideographic stops, any whitespace —
 * and no space after the dot), while a marker with no separator at all is left
 * alone (the grammar-excluded `QS2:255` stays `QS2:255`), separator spacing folds
 * (`no.5010`, `QS. 2: 255`, `Jilid 1,Hal. 102`), and the hadith collection name
 * folds to the corpus's own spelling of it (`Nasa'i` / `Tirmidzi` / `Ibnu Majah`
 * → `Nasai` / `Tirmidhi` / `Ibn Majah`). Every rule mirrors a form its grammar
 * makes mandatory and folds only the forms that grammar reads — the collection
 * name out of the grammar's own match (`rewriteHadithCollections`) — so a
 * spelling the scan cannot see is never rewritten into one that grounds. Folding
 * spelling never changes which digits an address carries, so a fabricated address
 * stays distinct from a retrieved one; the collection fold's own boundary is
 * stated on `canonicalCollectionName`.
 */
export function canonicalizeCitationSpelling(text: string): string {
  // Case-insensitive because the grammars are: a span they read is a citation, so
  // its comparison form has to be able to meet a retrieved label — a marker or
  // address word the scan accepts in any casing is not a different address. The
  // replacement carries the canonical casing, and no digit is ever rewritten.
  const separated = text
    .replace(/\bQ\.?S(?:\.|\s)\s*/gi, "QS. ")
    .replace(/\bHR(?:[.．。]|\s)\s*/gi, "HR. ")
    .replace(/\bno\.\s*/gi, "no. ")
    .replace(/\bJilid\s+/gi, "Jilid ")
    .replace(/\bHal\.\s*/gi, "Hal. ")
    .replace(/\s*,\s*/g, ", ")
    .replace(/\s*:\s*/g, ":");
  return rewriteHadithCollections(separated, canonicalCollectionName);
}
