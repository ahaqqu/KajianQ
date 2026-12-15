import type { Chunk } from "@app/rag-core";
import { questionCitationSpans } from "./chat-citation-prose";
import { citationLabelsOf } from "./chat-citation-validator";
import { parseHadithCitation } from "./hadith-source";
import { parseQuranCitation } from "./quran-source";

/**
 * Citation references named by a question (KajianQ domain pack, ADR-0058).
 *
 * A citation label is an **identifier**, not a topic: `HR. <collection> no. <n>`
 * names one stored passage whether or not its wording resembles the question, so
 * retrieval must recognise the label the caller wrote and read its address rather
 * than hope dense similarity surfaces it. Detection reads the grammar's spans plus
 * the **prose forms a reader writes** and the grammar cannot spell (`Bukhari 735`,
 * `Sahih al-Bukhari 735`): a prose reading is RETRIEVAL only — it widens which
 * stored rows the lookup reads and which refusals get ADR-0055's directed reread,
 * never what the gate grounds; a draft still grounds solely on a label the grammar
 * compares. Each parsed address maps onto **the metadata identity the corpus wrote
 * at ingest** — a hadith's collection and number, an ayah's surah and ayah — the
 * pairs the store's generic metadata read matches; the engine never learns their meaning.
 *
 * The reference is read off the **verbatim question**, never off a router
 * sub-query, so a paraphrase cannot move it. A form whose identity is not one
 * stored address is not resolved — an un-ingested Kitab citation, a Quran range
 * or named-surah spelling this parser does not resolve, and a dash- or
 * slash-joined number, hadith or Quran — so the lookup never guesses an address
 * the label does not name. A joined form is read off the **written text**, not
 * the comparison label: the comparison form reduces `no. 735/736` to its head,
 * while the written text keeps the second.
 *
 * **A span the scan saw but the parser did not resolve is reported, not dropped
 * silently.** "The question named no label" and "it named one the arm deliberately
 * did not resolve" are different states, and only the first may leave the trace
 * without a lookup: every unresolved span is recorded with its reason
 * ({@link DroppedCitationLabel}). The same rule covers a **continuation** the
 * grammar left outside its match — `no. 191, 192`, `no. 4697 — 4700`, `no. 191
 * dan 192`, `no. 191 s.d. 193`, `no. 735 / 736` — and a joiner the grammar's
 * trailing tail absorbs (`no. 735/736`, `no. 735/ 736`): the walk starts at the
 * matched span's end and refuses the whole form instead of reading the head.
 */

/** How many references one question may name before the lookup stops reading:
 * each costs one bounded store read; over-budget spans are reported as `budget`. */
export const MAX_CITATION_REFERENCES = 4;

/** One named citation label and the opaque metadata pairs that address it. */
export type CitationReference = {
  /** The label as the citation grammar normalized it — the comparison form. */
  label: string;
  /** The source type whose chunk owns that address. A derivative row — commentary
   * or a parallel ingest — may copy the same pairs without being the passage the
   * label names, so the lookup join is scoped to the reference's own source type. */
  sourceType: "quran" | "hadith";
  /** Exact-match metadata pairs the store read is keyed on; opaque to the store. */
  match: Readonly<Record<string, string | number>>;
};

/** Why a citation-shaped span maps to no single stored address: `range` (a dash
 * keeps it compound — inside or after the span — or a slash joins another number),
 * `list` (a separator or a bracket tail's citation signal continues it to an
 * address-shaped number), `collection` (not in the corpus registry), `budget`
 * (stopped by the reference budget), or `unparsed` (no parser reduces it to one). */
export type DroppedLabelReason = "range" | "list" | "collection" | "budget" | "unparsed";

/** One span the citation grammar saw and the lookup did not resolve. */
export type DroppedCitationLabel = {
  /** The form as the question wrote it (whitespace collapsed), so a reader can
   * see the whole range or list the head belonged to. */
  label: string;
  reason: DroppedLabelReason;
};

/** Every citation reference a question names, plus every span it named that the
 * lookup did not resolve. */
export type CitationLabelScan = {
  references: CitationReference[];
  dropped: DroppedCitationLabel[];
};

/** A dash-joined number anywhere in a label (the Quran range keeps its whole form). */
const RANGE_SHAPED = /[-‐‑‒–—―−]\s*\p{Nd}/u;

/** A range continuation: `— 4700`, `- 3`, and the dash a hadith number word keeps
 * (`5010—5011`). Both grammars reach it; a Quran dash is normally absorbed into
 * the span and declined, but one after a non-address tail is read here. */
const RANGE_CONTINUATION = /^\s*[-‐‑‒–—―−]\s*\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*/u;

/** A list continuation joining the address to another one: a separator the
 * reader writes between addresses — `,`, `;`, `&`, `+`, `~` (glued or spaced) —
 * or a word joiner (`dan`, `atau`, `s.d.`, `s/d` or `s/d.`, any case), then an
 * address-shaped number. A count after one (`~ 2 menit`) is still a list and
 * declines the head: the form is never half-read (ADR-0058 decision 2). */
const LIST_CONTINUATION =
  /^\s*(?:[,;&+~]\s*\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*|(?:dan|atau|s\.d\.|s\/d\.?)\s+\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*)/iu;

/** A slash joining the address to another number, whichever grammar read it:
 * glued (`735/736`, `2:255/256`), spaced (`735 / 736`) and one-sided air are one
 * continuation. The hadith span ends at its number word (`addressEndOf`); a Quran
 * span ends at `surah:ayah` for every parsed label, because its only post-address
 * text is a dash chain that does not parse (a Quran dash range is declined before
 * the walk). The walk uses `span.end`. */
const SLASH_CONTINUATION = /^\s*\/+\s*\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*/u;

/** A bracket group is compound when its content carries a citation signal — a
 * number, `#`, `no`/`nomor`/`HR`/`QS` — at any depth. Bracketed numerals,
 * unclosed and mismatched groups decline; `:1`/`¹` outside decorate. */
const TAIL_SIGNAL = /([-‐‑‒–—―−/]\s*[\p{N}])|[\p{N}#]|\b(?:no|nomor|hr|qs)\b/iu;
const DECORATION = /^(?:\s+|:+\s*[\p{Nd}\p{No}]+|[\p{No}\p{Cf}*_`)\]}»”’"']+)/u;

/** One joiner that makes a written form name more than one address: the spelling
 * it matches and the reason. A new compound spelling is one row; every
 * continuation number reads a number, word or full `surah:ayah` pair. */
const COMPOUND_CONTINUATIONS: readonly [RegExp, "range" | "list"][] = [
  [RANGE_CONTINUATION, "range"],
  [LIST_CONTINUATION, "list"],
  // A slash followed by a citation, not a number (`no. 573/Muslim 735`), is not a range.
  [SLASH_CONTINUATION, "range"],
];

/** The end and kind of every compound continuation a written address spells,
 * walked from the matched span's end, or `null` alone. It skips decoration,
 * treats a bracket group carrying a citation signal as compound, and continues. */
function compoundAfter(
  sourceText: string,
  from: number,
): { end: number; reason: "range" | "list" } | null {
  let cursor = from;
  let reason: "range" | "list" | null = null;
  for (;;) {
    let tail = 0;
    let unsafe: "range" | "list" | null = null;
    let rest = "";
    for (;;) {
      rest = sourceText.slice(cursor + tail);
      if (rest[0] === "(" || rest[0] === "[") {
        let end = cursor + tail + 1;
        const stack = [rest[0] === "(" ? ")" : "]"];
        for (; end < sourceText.length && stack.length > 0; end += 1) {
          const char = sourceText[end];
          if (char === "(" || char === "[") stack.push(char === "(" ? ")" : "]");
          else if ((char === ")" || char === "]") && stack.pop() !== char) {
            stack.length = 1;
            break;
          }
        }
        if (stack.length > 0) unsafe = unsafe ?? "list";
        const signal = TAIL_SIGNAL.exec(rest.slice(0, end - cursor - tail));
        if (signal !== null) unsafe = signal[1] !== undefined ? "range" : (unsafe ?? "list");
        tail = end - cursor;
      } else {
        const decoration = DECORATION.exec(rest);
        if (decoration === null) break;
        tail += decoration[0].length;
      }
    }
    let match = unsafe === null ? null : { end: cursor + tail, reason: unsafe };
    if (match === null)
      for (const [pattern, next] of COMPOUND_CONTINUATIONS) {
        const matched = pattern.exec(rest);
        if (matched === null) continue;
        match = { end: cursor + tail + matched[0].length, reason: next };
        break;
      }
    if (match === null) break;
    reason = match.reason === "range" ? "range" : (reason ?? "list");
    cursor = match.end;
  }
  return reason === null ? null : { end: cursor, reason };
}

/** Why a citation-shaped span no parser resolved: a hadith-shaped label whose
 * collection the registry lacks is `collection`, a dash-joined number `range`,
 * everything else (an un-ingested work, named-surah spelling, tailless core)
 * `unparsed`. */
function unresolvedReason(label: string): DroppedLabelReason {
  if (/^HR[.．。]\s/u.test(label)) return "collection";
  if (RANGE_SHAPED.test(label)) return "range";
  return "unparsed";
}

/** The span as the question wrote it, whitespace collapsed: a dropped form is
 * provenance, so it keeps the range or list the head alone would hide. */
function writtenSpan(sourceText: string, start: number, end: number): string {
  return sourceText.slice(start, end).replace(/\s+/g, " ").trim();
}

/**
 * Every citation reference a question names, and every citation-shaped span it
 * named that maps to no single stored address. Both lists keep the question's
 * order (a capped lookup spends its budget on the earliest) and are deduplicated.
 */
export function citationLabelScan(sourceText: string): CitationLabelScan {
  const references: CitationReference[] = [];
  const dropped: DroppedCitationLabel[] = [];
  // The grammar's readings plus the prose forms it cannot spell: the lookup must
  // recognise a source a reader names the way a reader names it.
  for (const span of questionCitationSpans(sourceText)) {
    const hadith = parseHadithCitation(span.label);
    if (hadith !== null) {
      const compound = compoundAfter(sourceText, span.end);
      if (compound !== null) {
        dropped.push({
          label: writtenSpan(sourceText, span.start, compound.end),
          reason: compound.reason,
        });
        continue;
      }
      if (references.length >= MAX_CITATION_REFERENCES) {
        dropped.push({ label: span.label, reason: "budget" });
        continue;
      }
      references.push({
        label: span.label,
        sourceType: hadith.sourceType,
        match: { collection: hadith.collection, hadithNo: hadith.hadithNo },
      });
      continue;
    }
    const quran = parseQuranCitation(span.label);
    if (quran !== null) {
      const compound = compoundAfter(sourceText, span.end);
      if (compound !== null) {
        dropped.push({
          label: writtenSpan(sourceText, span.start, compound.end),
          reason: compound.reason,
        });
        continue;
      }
      if (references.length >= MAX_CITATION_REFERENCES) {
        dropped.push({ label: span.label, reason: "budget" });
        continue;
      }
      references.push({
        label: span.label,
        sourceType: quran.sourceType,
        match: { surah: quran.surah, ayah: quran.ayah },
      });
      continue;
    }
    dropped.push({
      label: writtenSpan(sourceText, span.start, span.end),
      reason: unresolvedReason(span.label),
    });
  }
  return { references, dropped };
}

/**
 * The citation labels the assembled context carries for the addresses the
 * verbatim question names — the deterministic "the asked passage is present"
 * signal. A refusal is the generator's claim that the evidence cannot answer. When
 * the question names an address and the context holds a chunk of that address's own
 * source type, a refusal is contradicted by a fact the pipeline read, not by
 * another sample of the same model (ADR-0055). This is not the retrieval lookup:
 * the lookup reads the corpus for a label the fused hits missed, while this
 * joins the same parsed identity to the chunks already assembled. A label the
 * context does not carry is not addressed evidence, so the refusal remains the
 * delivered answer.
 *
 * Matching uses the opaque identity pairs the lookup reads — a hadith's
 * collection and number, an ayah's surah and ayah — against the chunk's stored
 * metadata, and requires the chunk's stored `sourceType` to be the reference's
 * own: a derivative row that copies the pairs is not the passage the label
 * names. The label returned is the matched chunk's rendered citation, the
 * string the citation gate grounds; the question's parsed label is only the
 * fallback for a matched chunk that carries none.
 */
export function addressedEvidenceIn(
  sourceText: string,
  chunks: readonly Chunk[],
): readonly string[] {
  if (chunks.length === 0) return [];
  const labels: string[] = [];
  for (const reference of citationLabelScan(sourceText).references) {
    const matched = chunks.filter((chunk) => carriesAddress(chunk, reference));
    if (matched.length === 0) continue;
    const rendered = matched.flatMap((chunk) => citationLabelsOf(chunk));
    for (const label of rendered.length > 0 ? rendered : [reference.label]) {
      if (!labels.includes(label)) labels.push(label);
    }
  }
  return labels;
}

/** True when a chunk of the reference's own source type carries every identity pair. */
function carriesAddress(chunk: Chunk, reference: CitationReference): boolean {
  const metadata = chunk.metadata ?? {};
  if (metadata["sourceType"] !== reference.sourceType) return false;
  return Object.entries(reference.match).every(([key, value]) => {
    const carried = metadata[key];
    return (
      (typeof carried === "string" || typeof carried === "number") &&
      String(carried) === String(value)
    );
  });
}
