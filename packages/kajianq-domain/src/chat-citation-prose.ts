import {
  HADITH_COLLECTION_NAMES,
  parseHadithCitation,
  type HadithCollection,
} from "./hadith-source";
import { citationSpansIn, type CitationSpan } from "./chat-citation-normalize";
import { parseQuranCitation } from "./quran-source";

/**
 * The hadith references a question names in **prose**, which the citation
 * grammar cannot see (ADR-0058).
 *
 * The grammar's hadith form is `HR. <collection> no. <n>` because that is the
 * label the gate compares a draft's citations against. A reader writes
 * something else: "Bukhari 735", "Sahih al-Bukhari 735", "hadis Muslim 8". Those
 * spellings name the same stored passage, and dense search cannot be relied on
 * to surface an exact number — the identifier is not a topic, so its neighbours
 * outscore it. Left unrecognised, the lookup arm adds nothing, the passage the
 * question named never reaches the generator, and a question whose evidence the
 * corpus holds is refused.
 *
 * **This widens retrieval, never grounding.** The label lookup decides which
 * stored rows are read; the addressed-evidence read reads no rows — it joins
 * the parsed address to the chunks already assembled and decides whether a
 * refusal gets ADR-0055's directed second reading, an extra paid generation on
 * the refusal path. A draft still grounds only on a label the citation grammar
 * compares, which is why this module synthesizes the canonical label for the
 * store read and never teaches the gate a spelling the corpus does not print.
 * The same rule keeps `citationSpansIn` untouched: it feeds the citation gate,
 * so a prose form added there would be a grounding change by accident.
 *
 * **Recognition is conservative by construction.** A candidate is only a span
 * when the name resolves against the curated collection registry
 * ({@link HADITH_COLLECTION_NAMES}) and the number is a plain address; anything
 * else yields nothing at all rather than a dropped span, because prose mentions
 * numbers constantly ("the year 735") and the lookup's trace must not fill with
 * forms the question never wrote as citations. A number is a plain address only
 * as a whole number: a digit run continued by a separator and another digit is
 * a decimal, thousands, section or list number, or a slash-joined range
 * (`7.272`, `1.500`, `735,736`, `735/736`), and one followed by a Hijri or
 * Masehi year marker is a year (`194 H`, `194 M`, `1365 Hijriah`, `256 AH`,
 * `256 CE`, `256 SM`). Neither names a hadith number, so both yield nothing
 * rather than the leading digits.
 */

/**
 * A collection name followed by an optional connector and an address. The
 * pattern is literal, never built from the registry: a constructed pattern is
 * the ReDoS shape the security scan blocks. It over-matches on purpose — the
 * registry check below decides which names are collections, and the two guards
 * on the number decide whether it is a plain address.
 */
const PROSE_HADITH = /\b([\p{L}'-]+(?:\s+[\p{L}'-]+)?)\s+(?:no\.?\s*|nomor\s*|#\s*)?(\d{1,6})\b/giu;

/** A digit run that a separator continues with another digit is part of a
 * longer number — a decimal, thousands, section or list number, or a
 * slash-joined range — not an address. */
const NUMBER_CONTINUATION = /^[\d.,/]\d/u;

/** A Hijri or Masehi year marker after the number. A hadith number never
 * carries one, so the run is a year rather than an address. */
const YEAR_MARKER = /^\s*(?:[hm]|ah|ad|ce|bc|bce|sm|hijri(?:yah|ah)?|hijrah|masehi)\b/iu;

/** Words that introduce an address rather than name a collection. The name group
 * is greedy enough to swallow one ("Bukhari nomor 735"), so a trailing connector
 * is dropped before the registry decides. */
const CONNECTOR_WORDS: ReadonlySet<string> = new Set([
  "no",
  "no.",
  "nomor",
  "nomer",
  "number",
  "hadis",
  "hadits",
  "hadith",
]);

/** Fold a name to the form the registry is keyed by: case, the Arabic article a
 * reader prefixes ("al-Bukhari", "el-Bukhari") and the hyphen spelling it takes. */
function foldCollectionName(name: string): string {
  return name.toLowerCase().replace(/^(?:al|el|ash|ad|as)-/u, "");
}

/** Registry lookup by folded name; the registry's own spelling is the value. */
const COLLECTIONS_BY_FOLDED_NAME: ReadonlyMap<string, HadithCollection> = new Map(
  (Object.entries(HADITH_COLLECTION_NAMES) as [HadithCollection, string][]).map(([key, name]) => [
    foldCollectionName(name),
    key,
  ]),
);

/** The collection a matched name phrase ends with, preferring the longest form
 * ("Abu Dawud" resolves whole, while "hadis Bukhari" resolves on its last word),
 * and the offset where that collection name starts in the phrase. The offset is
 * the candidate's actual character position, so a dropped connector or irregular
 * whitespace cannot shift it. */
function collectionOfPhrase(
  phrase: string,
): { collection: HadithCollection; offset: number } | null {
  const words = [...phrase.matchAll(/\S+/gu)].map((word) => ({
    text: word[0],
    at: word.index ?? 0,
  }));
  while (words.length > 1 && CONNECTOR_WORDS.has((words.at(-1)?.text ?? "").toLowerCase())) {
    words.pop();
  }
  for (let take = words.length; take >= 1; take -= 1) {
    const from = words.length - take;
    const candidate = words
      .slice(from)
      .map((word) => word.text)
      .join(" ");
    const collection = COLLECTIONS_BY_FOLDED_NAME.get(foldCollectionName(candidate));
    if (collection === undefined) continue;
    return { collection, offset: words[from]?.at ?? 0 };
  }
  return null;
}

/**
 * Every hadith reference the text names in prose, as canonical labels the store
 * read matches, in the order the text wrote them. The span starts where the
 * resolved collection name starts in the phrase — a leading "Sahih", "Imam" or
 * "hadis" stays outside it — and ends after the number, so
 * `sourceText.slice(start, end)` is the written reference. Overlap with a span
 * the citation grammar already found is the caller's to remove: the grammar's
 * reading owns the spelling it recognised.
 */
export function proseHadithSpansIn(text: string): CitationSpan[] {
  const spans: CitationSpan[] = [];
  for (const match of text.matchAll(PROSE_HADITH)) {
    const phrase = match[1];
    const address = match[2];
    if (phrase === undefined || address === undefined) continue;
    const matchEnd = (match.index ?? 0) + match[0].length;
    const rest = text.slice(matchEnd);
    if (NUMBER_CONTINUATION.test(rest) || YEAR_MARKER.test(rest)) continue;
    const resolved = collectionOfPhrase(phrase);
    if (resolved === null) continue;
    const name = HADITH_COLLECTION_NAMES[resolved.collection];
    spans.push({
      start: (match.index ?? 0) + resolved.offset,
      end: matchEnd,
      // The canonical label, not the prose: this is what the store's identity
      // read matches and what the trace should show was resolved.
      label: `HR. ${name} no. ${address}`,
    });
  }
  return spans;
}

/** True when a grammar span reduces to an address the lookup can read. Its
 * collection group over-matches, so an intersecting span may have recognised no
 * address at all; such a phantom must not suppress a prose reading that does. */
function resolvesToAddress(label: string): boolean {
  return parseHadithCitation(label) !== null || parseQuranCitation(label) !== null;
}

/**
 * Every citation span the question names, in the order it wrote them: the
 * grammar's own readings plus the prose forms it cannot spell.
 *
 * A prose span is dropped where it overlaps a grammar span that **resolves to an
 * address** — the grammar owns the spelling it recognised, and the range head it
 * keeps whole must not be read as a single address. A grammar span that resolves
 * to nothing is a phantom and suppresses nothing. The merged list then keeps
 * each canonical label once, whichever spelling named it first, so one address
 * is read once — one owner for "what did this question name", so the lookup and
 * the addressed-evidence read cannot disagree about it.
 */
export function questionCitationSpans(text: string): CitationSpan[] {
  const grammarSpans = citationSpansIn(text);
  const proseSpans = proseHadithSpansIn(text).filter(
    (prose) =>
      !grammarSpans.some(
        (span) => prose.start < span.end && span.start < prose.end && resolvesToAddress(span.label),
      ),
  );
  const seen = new Set<string>();
  const spans: CitationSpan[] = [];
  for (const span of [...grammarSpans, ...proseSpans].sort((a, b) => a.start - b.start)) {
    if (seen.has(span.label)) continue;
    seen.add(span.label);
    spans.push(span);
  }
  return spans;
}
