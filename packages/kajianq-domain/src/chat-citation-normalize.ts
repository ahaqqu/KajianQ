import { CITATION_GRAMMARS } from "./chat-citation-grammar";
import { reduceCitationLabel } from "./chat-citation-reduce";
import {
  canonicalizeCitationSpelling,
  foldAddressDigits,
  stripCitationFormatting,
  stripCitationFormattingWithOffsets,
} from "./chat-citation-spelling";

/**
 * The comparison form of a citation label, and the grammar scan that finds the
 * citation-shaped spans inside a draft — the half of the gate that turns text
 * into normalized addresses, split from `chat-citation-validator` (which
 * decides what a grounded citation IS) for the file-size cap.
 *
 * Everything here is pure and effect-free; the normalization ORDER is
 * load-bearing and is documented at {@link normalizeCitationLabel}, because the
 * two directions of the gate must normalize both sides identically or a
 * grounded citation is refused for its spelling.
 */
/**
 * Trailing citation noise: any run of non-address characters at the tail —
 * punctuation, markdown markers/quotes, symbols and whitespace. This is the
 * **fallback** rule, for labels that do not begin with a citation grammar (a
 * full Kitab chunk label carries its work and author before `Jilid …`): such a
 * label is not an address with a tail, so it is cleaned lexically. A label
 * that does begin with a grammar is reduced to the address that grammar
 * identified instead — see {@link normalizeCitationLabel}.
 *
 * One negated character class, anchored: linear, with no alternation that
 * could match the same tail two ways (model-controlled text makes an ambiguous
 * tail pattern a ReDoS shape).
 */
const TRAILING_CITATION_NOISE = /[^\p{L}\p{N}]+$/u;
/**
 * Strip the trailing `(Grade)` suffix the hadith formatter appends. It is
 * reachable for a label that does **not** begin with a citation grammar — a
 * full Kitab chunk label (`Al-Umm, … , Jilid 1, Hal. 102 (Sahih)`) is the shape
 * it exists for — **or for a grammar-initial label that is kept whole**: a
 * dash-joined compound reduces to itself, so this pass is what removes the
 * grade from `HR. Bukhari no. 5010—5011 (Dhaif)`. Every other grammar-initial
 * label is reduced to its grammar's address before this pass is reached, and
 * that reduction already removes the grade: `formatHadithCitation` writes
 * `HR. X no. N (Grade)`, whose address is the number word after `no.`.
 *
 * On the draft side only the **spaced** form is out of reach: the grammar's
 * number token stops at whitespace, so `HR. X no. 573 (Sahih)` and
 * `HR. X no. 573: (Sahih)` never enter a span. The **glued** form does:
 * `citationSpansIn("HR. Bukhari no. 573(Sahih) …")` yields the span
 * `HR. Bukhari no. 573(Sahih` (the token absorbs `(`, stops at `)`), which
 * {@link normalizeCitationLabel}'s grammar-address rule reduces.
 */
function stripGradeSuffix(label: string): string {
  return label.replace(/\s*\([^()]*\)\s*$/, "");
}
/**
 * Reduce a label that does **not** begin with a citation grammar to its
 * address-adjacent form: drop the grade parenthetical the chunk formatter
 * appends, then the punctuation, markdown or quote noise a draft wraps around
 * it. Both patterns are linear and anchored, and neither can match what the
 * other matched first. Labels that DO begin with a grammar are reduced to that
 * grammar's address instead — the tail there is whatever the grammar's token
 * absorbed, and only the grammar knows whether a given tail character is
 * address or noise.
 */
function trimCitationTail(label: string): string {
  return stripGradeSuffix(label).replace(TRAILING_CITATION_NOISE, "").trim();
}
/**
 * Normalize a label for comparison: collapse whitespace, drop markdown
 * emphasis and invisible formatting, fold the fullwidth digit block, reduce the
 * label to the **address its own citation grammar identifies**, then
 * canonicalize the address's separator spelling.
 *
 * The reduction is grammar-driven rather than a punctuation rule, because a
 * tail cannot be recognized by its characters alone: the footnote
 * `HR. Bukhari no. 5010:1` must reduce to `HR. Bukhari no. 5010`, while
 * `QS. 2:255` must keep its colon and both numbers. No trailing-character rule
 * can separate those two — the hadith grammar already knows its address ends
 * at the number word after `no.`, and the Quran grammar knows its address IS
 * the `surah:ayah` pair. So each grammar names its address (`addressOf` in
 * `chat-citation-grammar`) and {@link reduceCitationLabel} trims the match to
 * it.
 *
 * Two things survive the reduction on purpose, both fail-closed (the reasons
 * are on their declarations in `chat-citation-grammar`):
 *
 * - a dash joined to a number, kept whole — the precision-for-safety trade-off,
 *   which covers the Quran compound (`QS. 2:255—256`) as well as the hadith
 *   one;
 * - letters and digits glued straight onto the number, which are part of the
 *   address token itself, so `… no. 5010a` and `… no. 50102` stay distinct
 *   from `… no. 5010` instead of grounding on it.
 *
 * Labels that do not begin with a grammar keep the lexical strip
 * ({@link trimCitationTail}): the grade parenthetical the chunk formatter
 * appends, then the trailing punctuation.
 *
 * Only the TAIL is touched, so the colon inside `QS. 2:255` and the comma
 * inside `Jilid 1, Hal. 102` survive: a naive `replace(/:.*$/, "")` would
 * erase every Quran citation.
 */
export function normalizeCitationLabel(label: string): string {
  const flattened = foldAddressDigits(stripCitationFormatting(label)).replace(/\s+/g, " ").trim();
  const reduction = reduceCitationLabel(flattened);
  const reduced =
    reduction === null || reduction.keepWhole ? trimCitationTail(flattened) : reduction.address;
  return canonicalizeCitationSpelling(reduced);
}
/**
 * Every citation-shaped span in the text, normalized and de-duplicated in
 * first-appearance order. Grammar matches inside brackets are found by the
 * same scan (`[QS. 2:255]` matches `\bQS\.`), so no separate bracket rule is
 * needed — and no non-citation bracketed text is picked up.
 *
 * The span list keeps repeated occurrences (a citation's work is read from the
 * text beside it, so two occurrences of one address can name different works);
 * this list is the distinct set of address forms the draft wrote.
 */
export function citationCandidatesIn(text: string): string[] {
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (const citation of scanCitations(text)) {
    if (seen.has(citation.label)) continue;
    seen.add(citation.label);
    candidates.push(citation.label);
  }
  return candidates;
}
/** A citation-shaped span: the address's offsets in the text and its comparison
 * form. One shape for the grammar scan and every scan that composes with it. */
export type CitationSpan = { start: number; end: number; label: string };
/**
 * The same scan as {@link citationCandidatesIn}, but carrying each span's
 * offsets in the original text, ordered by **position in the text**, and kept
 * **per occurrence** — two citations of one address are two spans because the
 * work each names is read from its own span's surroundings.
 *
 * The offset+position form is what a consumer that must locate a groundable
 * citation *inside* the draft needs — the reviewer pre-gate keys its judgment
 * by citation position (ADR-0042) and must not split a claim span in the
 * middle of a citation. Each span covers the address the draft wrote, not the
 * formatting around it and not the grammar token's absorbed tail, so a
 * consumer that places a chip at the range draws it over the citation alone.
 * Both exports read the one scan, so the grammar, the normalization and the
 * span boundaries cannot drift between them; only the candidate list's
 * distinct-label projection differs.
 */
export function citationSpansIn(text: string): CitationSpan[] {
  return scanCitations(text)
    .map((citation) => ({ ...citation }))
    .sort((a, b) => a.start - b.start);
}
/**
 * The one grammar scan behind both citation-list exports, every occurrence kept
 * in grammar-major order.
 *
 * The scan reads the **formatting-stripped** text, not the raw draft: the
 * ungrounded direction must read the same characters the comparison form does,
 * or a fabricated `HR. Bukhari no\u200c. 99999` or `_QS. 9:99_` is invisible to
 * the gate and passes unseen. {@link stripCitationFormattingWithOffsets}
 * carries the one formatting set (invisible formatting and markdown emphasis)
 * and the offset policy that maps each span back onto the address's own first
 * and last character, so the span is neither the grammar's absorbed tail nor
 * the marker run around it. The digits are folded to the comparison width
 * before the match, because the fold is length-preserving and the hadith
 * address read needs the number word a fullwidth-digit address spells; an
 * unwritten address width is a different spelling of the same address, never a
 * different match.
 *
 * **A marker's separator is a spelling axis, not a residual.** The hadith
 * grammar admits the ASCII dot, the fullwidth full stop (U+FF0E), the ideographic
 * full stop (U+3002) and any whitespace, and its tail stop admits the same set at
 * the pattern's second site, so a marker spelling the scan accepts is never one a
 * previous citation's tail swallows. The comparison fold maps every one of them
 * onto `HR. `. The two **omission** residuals below are spellings that omit a
 * separator, not spellings of it; the third is a different separator character,
 * not a spelling of the dot.
 *
 * **Accepted residual.** Two spellings and one separator family stay outside
 * every grammar, so the scan cannot see them at all and an answer carrying one is
 * never judged — the fail-open direction {@link CITATION_GRAMMARS} promises not
 * to take. That silence is not coverage: the scan judges the citation attempts it
 * can match, not every way a draft might write one, and a draft carrying any of
 * the rows below passes this gate unjudged.
 *
 * The two **omission** spellings are **accepted rather than closed** because
 * neither has an emitter: the prompt requires every citation to be the retrieved
 * label itself, and a label is a spelling the corpus generates —
 * `formatQuranCitation` writes the separator after the Quran marker,
 * `formatHadithCitation` the dot after the address word — so a draft that follows
 * the prompt cannot drop either. Closing one is a grammar widening — a spelling
 * rule the match pattern, the address extraction and the comparison fold would all
 * have to carry — and for the separator-less form it reverses the boundary the
 * Quran grammar is built on. The **non-period separator family** is accepted for
 * a different reason: a comma, colon or semicolon is not a width of the dot, so
 * admitting it would move the token boundary between marker, collection and
 * address rather than widen a rendering of the same period — a different rule,
 * not a spelling fold:
 *
 * - `QS9:99` (no separator between marker and address) — the grammar requires
 *   one, and {@link canonicalizeCitationSpelling} mirrors that exclusion instead
 *   of folding a spelling the scan cannot see;
 * - `HR. Bukhari no 99999` (dot-less address marker) — the hadith pattern
 *   requires `no.`;
 * - `HR，Muslim no. 224`, `HR：Muslim no. 224`, `HR；Muslim no. 224` (non-period
 *   separator) — the marker requires a period or whitespace, and the fold mirrors
 *   that exclusion too.
 *
 * **Recorded boundary, same direction, different cause.** A marker glued to a
 * preceding **visible** word character (`42HR. Muslim no. 224`, or in a previous
 * citation's tail `… no. 224”42HR. Muslim no. 224`) is invisible at **every**
 * scan position, because every grammar's start requires `\b` and that boundary
 * is read from the character before the marker, wherever the scan begins. No
 * token rule can reach it — the hadith tail stops only at a marker this grammar
 * could itself match — and closing it is a start-boundary widening of all three
 * grammars, which is what keeps `XHR.` and a word ending in `hr` (`Mohr. Bukhari
 * no. 1`) out of the scan. Markdown emphasis is not such a character: `_`, `*`
 * and `` ` `` are formatting the comparison form drops, so the scan drops them
 * with the same rule before it reads the boundary — `_HR. Bukhari no. 5010_` is
 * the label it wraps, and a fabricated `_QS. 9:99_` is named and refused like
 * the bare shape. A marker between two digits is the exception: it separates the
 * runs instead of vanishing, so a garbled address refuses as the head the draft
 * wrote (`QS. 2:2*55`) while a wrapper around the whole number still grounds
 * (`QS. 2:**255**`). The drop also means such a delimiter no longer supplies a
 * start boundary: a citation glued to a word character **through** it
 * (`hadits*QS. 9:99*` and its backtick twin, `42*HR. Muslim no. 224`,
 * `QS. 2:255*HR. Malik no. 185*`) scans as though the delimiter were not there,
 * so it joins the residual class above — the fabricated address is not named,
 * and a real one written the same way is not credited. The delimiters that are
 * not dropped (`~~`, `<em>`, `[`) still supply the boundary and keep those
 * shapes judged.
 *
 * **A marker is judged exactly when the scan reaches it**: the address word ended
 * before it (the character after its digits is not a letter or digit) and it has
 * the word boundary its grammar's start requires. A **letter** glued straight
 * onto the digits continues the address word (`… no. 224和HR. Muslim no. 224`), so
 * that marker is absorbed into a merged address — a different label that refuses
 * rather than being named, so the failure direction stays closed.
 *
 * **Recorded over-fire.** A bare marker in the prose between two citations
 * (`… no. 224”HR. “HR Muslim no. 224”`) starts a match whose collection name
 * absorbs the following dot-less marker (`“HR Muslim`), so the scan reports a
 * phantom label (`HR. “HR. Muslim no. 224`) beside the real citations: with both
 * real addresses retrieved the phantom is ungrounded and the draft refuses.
 * That is fail-closed, and it is recorded rather than suppressed because the
 * only clean suppression — making the collection group stop at a marker too —
 * would stop a doubled-marker fabrication (`HR. HR Muslim no. 999`) from forming
 * at all: a false pass traded for a false refusal, the direction this gate must
 * not take.
 *
 * **Scan limit.** On Bun/JSC a hadith match whose non-address tail is a roughly
 * 290k-character quote-bearing CJK run produces no match, and the
 * scan stops iterating from there — that match and every later hadith citation
 * in the draft are not found (a match attempt that hits the engine's limit
 * reports no match). The tail is the run of non-address characters after the
 * address word, so an answer-sized draft never carries one.
 *
 * The rows are pinned in the unit test, so widening one is a deliberate act
 * that updates this record and those rows together, never a silent one. Revisit
 * when a draft is observed writing any of them, when the prompt stops
 * requiring the retrieved label verbatim, when a corpus label drops the
 * separator or the dot, or when a draft can carry an uninterrupted non-address
 * tail longer than the scan can read.
 */
function scanCitations(text: string): CitationSpan[] {
  const found: CitationSpan[] = [];
  const { text: stripped, offsets } = stripCitationFormattingWithOffsets(text);
  const scanned = foldAddressDigits(stripped);
  for (const grammar of CITATION_GRAMMARS) {
    for (const match of scanned.matchAll(grammar.pattern())) {
      const label = normalizeCitationLabel(match[0]);
      if (label === "") continue;
      // A span covers the address, not the extent of the grammar's match: its
      // ends are the address's own first and last written character, so a
      // markdown marker the scan read through — and a non-address tail the
      // grammar's token absorbed beside the address — stay outside the span.
      const addressEnd = grammar.addressEndOf?.(match) ?? match.index + match[0].length;
      const start = offsets[match.index] ?? text.length;
      const end = (offsets[addressEnd - 1] ?? text.length - 1) + 1;
      found.push({ start, end, label });
    }
  }
  return found;
}
