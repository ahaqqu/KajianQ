import type { Chunk } from "@app/rag-core";
import { questionCitationSpans } from "./chat-citation-prose";
import { citationLabelsOf } from "./chat-citation-validator";
import { parseHadithCitation } from "./hadith-source";
import { parseQuranCitation } from "./quran-source";

/**
 * Citation references named by a question (KajianQ domain pack, ADR-0058).
 *
 * A citation label is an **identifier**, not a topic: `HR. <collection> no. <n>`
 * names one stored passage whether or not its wording resembles the question,
 * so retrieval has to recognise the label the caller wrote and read its
 * address rather than hope dense similarity surfaces it. Detection reads the
 * grammar's own spans plus the **prose forms a reader writes** and the grammar
 * cannot spell (`Bukhari 735`, `Sahih al-Bukhari 735`) — a prose reading is a
 * RETRIEVAL reading only: it widens which stored rows the lookup reads and
 * which refusals get ADR-0055's directed reread, never what the gate grounds,
 * and a draft still grounds solely on a label the grammar compares. Each parsed
 * address is mapped onto **the metadata identity the corpus wrote at ingest**: a
 * hadith's collection and number, an ayah's surah and ayah. Those pairs are
 * what the store's generic metadata read matches; the engine never learns what
 * they mean.
 *
 * The reference is read off the **verbatim question**, never off a router
 * sub-query, so a paraphrase cannot move it. A form whose identity is not a
 * single stored address is deliberately not resolved — a Kitab citation (not
 * ingested yet), a Quran range or a named-surah spelling this parser does not
 * resolve, and a dash- or slash-joined hadith number all yield no reference —
 * the lookup never guesses an address the label does not name. A joined form is
 * read off the **written text**, not the comparison label: the comparison form
 * reduces `no. 735/736` to its head, while the written text keeps the second.
 *
 * **A span the scan saw but the parser did not resolve is reported, not
 * dropped silently.** "The question named no label" and "it named one the arm
 * deliberately did not resolve" are different states, and only the first may
 * leave the trace without a lookup: every unresolved span is recorded with its
 * reason ({@link DroppedCitationLabel}). The same rule covers a **continuation**
 * the grammar left outside its match — `no. 191, 192`, `no. 4697 — 4700`,
 * `no. 191 dan 192`, `no. 191 s.d. 193`, `no. 735 / 736` — and a joiner the
 * grammar's trailing tail absorbed into its span (`no. 735/736`, `no. 735/ 736`).
 * The hadith number word reads only the head and stops at the joiner; the tail
 * takes it and what follows until whitespace, so a written span carries the
 * whole second number or ends inside the joiner. The parser walks from the head
 * number's own end and refuses the whole form instead of reading the head.
 */

/** How many references one question may name before the lookup stops reading:
 * each costs one bounded store read, and a question naming more addresses than
 * this is not an address question. Over-budget spans are reported as unresolved
 * (`budget`), so a budget cut is never mistaken for a question with no label. */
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

/** Why a citation-shaped span the scan saw maps to no single stored address:
 * `range` (a dash keeps the written form compound — inside or after the span —
 * or a slash joins it to another number), `list` (`, n` / `dan n` / `s.d. n`
 * continues it), `collection` (a hadith the corpus registry does not carry),
 * `budget` (the fixed reference budget stopped the lookup first), or `unparsed`
 * (no parser reduces it to one stored address). */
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

/** A dash inside a hadith number word: its first segment is the address, the rest a continuation. */
const DASH_JOINED = /[-‐‑‒–—―−]/u;

/** A dash-joined number anywhere in a label (the Quran range keeps its whole
 * form in one span, so the dash is not at a fixed position). */
const RANGE_SHAPED = /[-‐‑‒–—―−]\s*\p{Nd}/u;

/** A range continuation: `— 4700`, `- 3`, and the dash a hadith number word
 * keeps (`5010—5011`). */
const RANGE_CONTINUATION = /^\s*[-‐‑‒–—―−]\s*\p{Nd}+(?:\s*[-‐‑‒–—―−]\s*\p{Nd}+)*/u;

/** A list continuation: `, 192, 193`, ` dan 192`, ` s.d. 193`. */
const LIST_CONTINUATION = /^\s*(?:,\s*\p{Nd}+(?:\s*,\s*\p{Nd}+)*|(?:dan|s\.d\.)\s+\p{Nd}+)/iu;

/** A slash joining the address to another number: the hadith number word stops
 * before it and the grammar's trailing tail takes it from there. A glued joiner
 * carries the second number (`no. 735/736`), the tail stops after one whitespace
 * follows (`no. 735/ 736`), and a spaced joiner stays outside. Read from the
 * number's own end, all three are one continuation. */
const SLASH_CONTINUATION = /^\s*\/+\s*\p{Nd}+(?:\s*\/+\s*\p{Nd}+)*/u;

/** One joiner that makes a written form name more than one address: the spelling
 * it matches at the address's own end, the reason the trace names, and the
 * grammars that read it. A new compound spelling is one row; a grammar that
 * starts reading an existing one widens `sourceTypes`. */
const COMPOUND_CONTINUATIONS: readonly {
  readonly pattern: RegExp;
  readonly reason: "range" | "list";
  readonly sourceTypes: readonly CitationReference["sourceType"][];
}[] = [
  { pattern: RANGE_CONTINUATION, reason: "range", sourceTypes: ["hadith", "quran"] },
  { pattern: LIST_CONTINUATION, reason: "list", sourceTypes: ["hadith", "quran"] },
  // The Quran grammar's span ends at its `surah:ayah`; the hadith number word is
  // what hands the trailing tail a slash to absorb, so the slash row is hadith's.
  { pattern: SLASH_CONTINUATION, reason: "range", sourceTypes: ["hadith"] },
];

/** The end and kind of every compound continuation a written address spells,
 * walked from the address's own end, or `null` when it stands alone. The walk
 * continues to the last joiner, so the record covers the whole form; a range
 * anywhere in it names the reason, whichever list it sits in. */
function compoundAfter(
  sourceText: string,
  from: number,
  sourceType: CitationReference["sourceType"],
): { end: number; reason: "range" | "list" } | null {
  let cursor = from;
  let reason: "range" | "list" | null = null;
  for (;;) {
    const rest = sourceText.slice(cursor);
    let match: { end: number; reason: "range" | "list" } | null = null;
    for (const continuation of COMPOUND_CONTINUATIONS) {
      if (!continuation.sourceTypes.includes(sourceType)) continue;
      const matched = continuation.pattern.exec(rest);
      if (matched !== null) {
        match = { end: cursor + matched[0].length, reason: continuation.reason };
        break;
      }
    }
    if (match === null) break;
    reason = reason === "range" || match.reason === "range" ? "range" : "list";
    cursor = match.end;
  }
  return reason === null ? null : { end: cursor, reason };
}

/** Where the address's own number word ends in the written text, so a joiner the
 * trailing tail absorbed (`no. 735/736`) is read from the number, not the
 * match's end. A span with no number word (a Quran address) ends at its own end. */
function addressEnd(
  sourceText: string,
  span: { readonly start: number; readonly end: number },
  hadithNo: string,
): number {
  const head = hadithNo.split(DASH_JOINED)[0] ?? hadithNo;
  const at = sourceText.indexOf(head, span.start);
  return at === -1 || at + head.length > span.end ? span.end : at + head.length;
}

/** Why a citation-shaped span no parser resolved. A hadith-shaped label whose
 * collection the registry lacks is `collection`; a dash-joined number is a
 * `range`; everything else (an un-ingested work, a named-surah spelling, a tail
 * with no address core) is `unparsed`. */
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
 * named that maps to no single stored address. References keep the order the
 * question wrote them (so a capped lookup spends its budget on the earliest);
 * dropped spans keep it too, and neither list contains a label twice.
 */
export function citationLabelScan(sourceText: string): CitationLabelScan {
  const references: CitationReference[] = [];
  const dropped: DroppedCitationLabel[] = [];
  // The grammar's readings plus the prose forms it cannot spell: the lookup must
  // recognise a source a reader names the way a reader names it.
  for (const span of questionCitationSpans(sourceText)) {
    const hadith = parseHadithCitation(span.label);
    if (hadith !== null) {
      const compound = compoundAfter(
        sourceText,
        addressEnd(sourceText, span, hadith.hadithNo),
        hadith.sourceType,
      );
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
      const compound = compoundAfter(sourceText, span.end, quran.sourceType);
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
 * signal.
 *
 * A refusal is the generator's claim that the evidence cannot answer. When the
 * question names an address and the context holds a chunk of that address's own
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
