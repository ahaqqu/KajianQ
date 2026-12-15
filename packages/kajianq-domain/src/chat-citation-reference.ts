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
 * `Sahih al-Bukhari 735`) — a prose reading is a RETRIEVAL reading only: it widens
 * which stored rows the lookup reads and which refusals get ADR-0055's directed
 * reread, never what the gate grounds; a draft still grounds solely on a label the
 * grammar compares. Each parsed address maps onto **the metadata identity the
 * corpus wrote at ingest** — a hadith's collection and number, an ayah's surah and
 * ayah — the pairs the store's generic metadata read matches; the engine never
 * learns what they mean.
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
 * matched span's end, past any grade, bracket or formatting tail, so it refuses
 * the whole form instead of reading the head.
 */

/** How many references one question may name before the lookup stops reading:
 * each costs one bounded store read, and a question naming more is not an
 * address question. Over-budget spans are reported as `budget`, never silently cut. */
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
 * or a slash joins it to another number), `list` (a separator continues it:
 * `,`, `;`, `&`, `+`, `~` (glued or spaced), or `dan`, `atau`, `s.d.`, `s/d` or
 * `s/d.` (any case), followed by an address-shaped number), `collection` (a
 * hadith the corpus registry does not carry), `budget` (the reference budget
 * stopped the lookup first), or `unparsed` (no parser reduces it to one). */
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

/** A dash-joined number anywhere in a label (the Quran range keeps its whole
 * form in one span, so the dash is not at a fixed position). */
const RANGE_SHAPED = /[-‐‑‒–—―−]\s*\p{Nd}/u;

/** A range continuation: `— 4700`, `- 3`, and the dash a hadith number word
 * keeps (`5010—5011`). Both grammars reach it: a Quran dash is normally absorbed
 * into the span and declined as unresolved, but one after a non-address tail is
 * read from the parsed address's span end. */
const RANGE_CONTINUATION = /^\s*[-‐‑‒–—―−]\s*\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*/u;

/** A list continuation joining the address to another one: a separator the
 * reader writes between addresses — `,`, `;`, `&`, `+`, `~` (glued or spaced) —
 * or a word joiner (`dan`, `atau`, `s.d.`, `s/d` or `s/d.`, any case). A count
 * (`5 ayat`, `2 menit`) is prose, not a list: {@link COUNT_UNIT}. */
const LIST_CONTINUATION =
  /^\s*(?:[,;&+~]\s*\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*|(?:dan|atau|s\.d\.|s\/d\.?)\s+\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*)/iu;

/** A slash joining the address to another number, whichever grammar read the
 * address: glued (`735/736`, `2:255/256`), spaced (`735 / 736`) and one-sided
 * air are one continuation. The hadith span ends at its number word (the
 * grammar's `addressEndOf`); a Quran span ends at `surah:ayah` for every parsed
 * label, because its only post-address text is a dash chain that does not parse
 * (a Quran dash range is declined before the walk). The walk uses `span.end`. */
const SLASH_CONTINUATION = /^\s*\/+\s*\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*/u;

/** Decoration a written label can put between its address and a joiner: a grade
 * parenthetical, a footnote or closing bracket/quote/brace, and the markdown
 * emphasis the gate reads through. */
const ADDRESS_TAIL = /^(?:\s*(?:\([^()]*\)|\[[^[\]]*\]|\p{Cf}|[*_`]|[)\]}»”’"']))*/u;

/** A count's unit after a continuation number (`5 ayat`, `2 menit`): the number
 * is a quantity, not a second address, so the walk stops there. A count whose
 * number closes the form still declines it; a list followed by a unit resolves its head. */
const COUNT_UNIT =
  /^\s+(?:ayat|menit|detik|jam|hari|minggu|bulan|tahun|kali|hadis|hadits|surah|rakaat|orang|buah|lembar|halaman|baris|kata|kalimat|paragraf|bab|jilid|persen|ribu|juta|poin|butir|doa|tasbih|verses?|minutes?|seconds?|hours?|days?|times?|pages?|words?|chapters?|hadiths?)\b/iu;

/** One joiner that makes a written form name more than one address: the spelling
 * it matches after the address, the reason the trace names, and the grammars
 * that read it. A new compound spelling is one row; a grammar that starts
 * reading an existing one widens `sourceTypes`. Every continuation number reads
 * a bare number, a number word or a full `surah:ayah` pair. */
const COMPOUND_CONTINUATIONS: readonly {
  readonly pattern: RegExp;
  readonly reason: "range" | "list";
  readonly sourceTypes: readonly CitationReference["sourceType"][];
}[] = [
  { pattern: RANGE_CONTINUATION, reason: "range", sourceTypes: ["hadith", "quran"] },
  { pattern: LIST_CONTINUATION, reason: "list", sourceTypes: ["hadith", "quran"] },
  // A slash followed by a citation rather than a number (`no. 573/Muslim 735`)
  // continues nothing and is not a range.
  { pattern: SLASH_CONTINUATION, reason: "range", sourceTypes: ["hadith", "quran"] },
];

/** The end and kind of every compound continuation a written address spells,
 * walked from the matched span's end, or `null` when it stands alone. The walk
 * skips a grade, bracket or formatting tail before each joiner and continues to
 * the last, so the record covers the whole form; a range anywhere in it names
 * the reason, whichever list it sits in. */
function compoundAfter(
  sourceText: string,
  from: number,
  sourceType: CitationReference["sourceType"],
): { end: number; reason: "range" | "list" } | null {
  let cursor = from;
  let reason: "range" | "list" | null = null;
  for (;;) {
    const tail = ADDRESS_TAIL.exec(sourceText.slice(cursor))?.[0].length ?? 0;
    const rest = sourceText.slice(cursor + tail);
    let match: { end: number; reason: "range" | "list" } | null = null;
    for (const continuation of COMPOUND_CONTINUATIONS) {
      if (!continuation.sourceTypes.includes(sourceType)) continue;
      const matched = continuation.pattern.exec(rest);
      if (matched === null) continue;
      if (continuation.reason === "list" && COUNT_UNIT.test(rest.slice(matched[0].length))) {
        continue;
      }
      match = { end: cursor + tail + matched[0].length, reason: continuation.reason };
      break;
    }
    if (match === null) break;
    reason = reason === "range" || match.reason === "range" ? "range" : "list";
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
      const compound = compoundAfter(sourceText, span.end, hadith.sourceType);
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
