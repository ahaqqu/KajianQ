import { HADITH_COLLECTION_NAMES, type HadithCollection } from "./hadith-source";
import { citationSpansIn } from "./chat-citation-normalize";

/**
 * The hadith references a question names in **prose**, which the citation
 * grammar cannot see (ADR-0058, and #808).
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
 * **This widens retrieval, never grounding.** The spans here are read by the
 * label lookup and by the addressed-evidence read — both decide *which stored
 * rows are read*. A draft still grounds only on a label the citation grammar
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
 * forms the question never wrote as citations.
 */

/** One span, in the shape the citation scan produces. */
export type ProseCitationSpan = { start: number; end: number; label: string };

/**
 * A collection name followed by an optional connector and an address. The
 * pattern is literal, never built from the registry: a constructed pattern is
 * the ReDoS shape the security scan blocks. It over-matches on purpose — the
 * registry check below is what decides, and it is the only authority on which
 * names are collections.
 */
const PROSE_HADITH = /\b([\p{L}'-]+(?:\s+[\p{L}'-]+)?)\s+(?:no\.?\s*|nomor\s*|#\s*)?(\d{1,6})\b/giu;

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

/** The collection a matched name phrase ends with, preferring the longest form:
 * "Abu Dawud" resolves whole, while "hadis Bukhari" resolves on its last word. */
function collectionOfPhrase(
  phrase: string,
): { collection: HadithCollection; offset: number } | null {
  const words = phrase.split(/\s+/);
  while (words.length > 1 && CONNECTOR_WORDS.has((words.at(-1) ?? "").toLowerCase())) {
    words.pop();
  }
  for (let take = words.length; take >= 1; take -= 1) {
    const candidate = words.slice(words.length - take).join(" ");
    const collection = COLLECTIONS_BY_FOLDED_NAME.get(foldCollectionName(candidate));
    if (collection === undefined) continue;
    return { collection, offset: phrase.length - candidate.length };
  }
  return null;
}

/**
 * Every hadith reference the text names in prose, as canonical labels the store
 * read matches, in the order the text wrote them. Overlap with a span the
 * citation grammar already found is the caller's to remove: the grammar's
 * reading owns the spelling it recognised.
 */
export function proseHadithSpansIn(text: string): ProseCitationSpan[] {
  const spans: ProseCitationSpan[] = [];
  for (const match of text.matchAll(PROSE_HADITH)) {
    const phrase = match[1];
    const address = match[2];
    if (phrase === undefined || address === undefined) continue;
    const resolved = collectionOfPhrase(phrase);
    if (resolved === null) continue;
    const name = HADITH_COLLECTION_NAMES[resolved.collection];
    const start = (match.index ?? 0) + resolved.offset;
    spans.push({
      start,
      end: (match.index ?? 0) + match[0].length,
      // The canonical label, not the prose: this is what the store's identity
      // read matches and what the trace should show was resolved.
      label: `HR. ${name} no. ${address}`,
    });
  }
  return spans;
}

/** A citation span the question carries — the grammar's reading or a prose one. */
export type QuestionCitationSpan = { start: number; end: number; label: string };

/**
 * Every citation span the question names, in the order it wrote them: the
 * grammar's own readings first, then the prose forms the grammar cannot spell,
 * with a prose span dropped where it overlaps one the grammar already read (the
 * grammar owns the spelling it recognised, and one address must not be read
 * twice). One owner for "what did this question name", so the lookup and the
 * addressed-evidence read cannot disagree about it.
 */
export function questionCitationSpans(text: string): QuestionCitationSpan[] {
  const grammarSpans = citationSpansIn(text);
  const proseSpans = proseHadithSpansIn(text).filter(
    (prose) => !grammarSpans.some((span) => prose.start < span.end && span.start < prose.end),
  );
  return [...grammarSpans, ...proseSpans].sort((a, b) => a.start - b.start);
}
