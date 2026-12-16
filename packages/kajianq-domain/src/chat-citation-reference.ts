import type { Chunk } from "@app/rag-core";
import { questionCitationSpans } from "./chat-citation-prose";
import { citationLabelsOf } from "./chat-citation-validator";
import { parseHadithCitation } from "./hadith-source";
import { parseQuranCitation } from "./quran-source";

/**
 * Citation references named by a question (KajianQ domain pack, ADR-0058). A citation
 * label is an **identifier**: `HR. <collection> no. <n>` names one stored passage, so
 * retrieval reads the address the caller wrote. Detection reads the grammar's spans plus
 * the **prose forms a reader writes** the grammar cannot spell (`Bukhari 735`,
 * `Sahih al-Bukhari 735`): prose is RETRIEVAL only, never what the gate grounds, while
 * each parsed address maps onto **the corpus's ingest metadata identity** — collection
 * and number, surah and ayah — which the engine never interprets. The reference is read
 * off the **verbatim question**, never a router sub-query; a form not naming one stored
 * address is not resolved (un-ingested Kitab, Quran range, named-surah spelling,
 * dash- or slash-joined, bracketed number), and a joined form is read off the **written
 * text** (`no. 735/736` keeps its second). **A seen span the parser did not resolve is
 * reported, not dropped silently**: it records its reason ({@link DroppedCitationLabel}),
 * and the walk starts at the match's end and refuses the whole form — separator, slash
 * or bracket tail — instead of reading only the head.
 */

/** References one question may name; each costs one bounded store read and excess reports `budget`. */
export const MAX_CITATION_REFERENCES = 4;

/** One named citation label and the opaque metadata pairs that address it. */
export type CitationReference = {
  /** The label as the citation grammar normalized it — the comparison form. */
  label: string;
  /** Source type of the chunk owning the address; a derivative row copying the pairs is not it. */
  sourceType: "quran" | "hadith";
  /** Exact-match metadata pairs the store read is keyed on; opaque to the store. */
  match: Readonly<Record<string, string | number>>;
};

/** Why a citation-shaped span maps to no single stored address: `range` (dash or slash
 * join), `list` (separator or bracket-tail citation signal), `collection` (absent from
 * the corpus registry), `budget` (over the reference budget) or `unparsed` (no parser reduces it). */
export type DroppedLabelReason = "range" | "list" | "collection" | "budget" | "unparsed";

/** One span the citation grammar saw and the lookup did not resolve. */
export type DroppedCitationLabel = {
  /** The form as written (whitespace collapsed), keeping the range or list a head hides. */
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

type Reason = "range" | "list";

/** A range joiner: the pattern consumes only the dash; the walk confirms the following
 * address (`— 4700`, `- 3`), and a hadith number word (`5010—5011`) declines whole. */
const RANGE_CONTINUATION = /^\s*[-‐‑‒–—―−]\s*/u;

/** A list joiner (`;`, `,`, `&`, `+`, `~`, `dan`, `atau`, `s.d.`, `s/d`, `s/d.`; any
 * case): the pattern consumes only the joiner, the walk confirms the following address,
 * and a count (`~ 2 menit`) is still a list (ADR-0058 decision 2). */
const LIST_CONTINUATION = /^\s*(?:[,;&+~]\s*|(?:dan|atau|s\.d\.|s\/d\.?)\s+)/iu;

/** A slash joiner (`735 / 736`, `2:255/256`): the pattern consumes only the slash and
 * the walk confirms the following address; the span ends at its number word or `surah:ayah`. */
const SLASH_CONTINUATION = /^\s*\/+\s*/u;

/** One address-shaped token: a number, a `surah:ayah` pair, or a number with a word. */
const ADDRESS = /^\p{Nd}(?::\p{Nd}+)?[\p{L}\p{Nd}]*/u;

/** Tail groups: `()`, `[]`, `{}`, fullwidth `（）`, curly/straight quotes and `<...>`. A
 * bracket group is compound on any citation signal (number, `#`, `no`, `nomor`, `HR`,
 * `QS`) at any depth; bracketed numerals and unclosed or mismatched groups decline, and
 * `:1`/`¹` outside decorate. A quotation is prose: only a citation marker inside counts
 * and its inner brackets never balance; `<` opens an angle group only before a signal. */
const TAIL_SIGNAL = /([-‐‑‒–—―−/]\s*[\p{N}])|[\p{N}#]|\b(?:no|nomor|hr|qs)\b/iu;
const QUOTE_SIGNAL =
  /(?:#|\b(?:no|nomor)\b\.?)\s*[\p{N}]|[([{（]\s*[\p{N}]|<[\p{N}][^>]*>|[\p{N}]+:[\p{N}]+|\b(?:hr|qs)\b\.?/iu;
const DECORATION = /^(?:\s+|:+\s*[\p{Nd}\p{No}]+|[\p{No}\p{Cf}*_`)\]}»”’"'<>）]+)/u;
const BRACKETS = "()[]{}（）";
const QUOTE_CLOSERS: Readonly<Record<string, string>> = { "“": "”", "‘": "’", '"': '"' };
const ANGLE_START = /^(?:[\p{N}#]|\b(?:no|nomor|hr|qs)\b)/iu;

/** One joiner that makes a written form name more than one address: its pattern and
 * reason. Every pattern consumes only the joiner; the walk confirms the address. */
const COMPOUND_CONTINUATIONS: readonly [RegExp, "range" | "list"][] = [
  [RANGE_CONTINUATION, "range"],
  [LIST_CONTINUATION, "list"],
  // A slash followed by a citation, not a number (`no. 573/Muslim 735`), is not a range.
  [SLASH_CONTINUATION, "range"],
];

/** The closer of the quote before `from`, or `-1`; `’` inside a word is an apostrophe. */
function quoteEnd(text: string, from: number, close: string): number {
  if (close !== "’") {
    const at = text.indexOf(close, from);
    return at < 0 ? -1 : at + 1;
  }
  const at = text.slice(from).search(/(?<![\p{L}\p{Nd}])’|’(?![\p{L}\p{Nd}])/u);
  return at < 0 ? -1 : from + at + 1;
}

const strongerReason = (a: Reason | null, b: Reason | null): Reason | null =>
  a === "range" || b === "range" ? "range" : (a ?? b);

/** The end and reason of the group at `from`: quoted prose is skipped whole (`’` in a
 * word is an apostrophe), `<` opens only before a signal, and unclosed/mismatched decline. */
function groupEnd(text: string, from: number): { end: number; reason: Reason | null } {
  const opener = text.charAt(from);
  const quote = QUOTE_CLOSERS[opener];
  if (quote !== undefined) {
    const end = quoteEnd(text, from + 1, quote);
    if (end < 0) return { end: text.length, reason: "list" };
    const reason = QUOTE_SIGNAL.test(text.slice(from + 1, end - 1)) ? "list" : null;
    return { end, reason };
  }
  const stack = [opener === "<" ? ">" : BRACKETS.charAt(BRACKETS.indexOf(opener) + 1)];
  let bare = "",
    end = from + 1;
  while (end < text.length && stack.length > 0) {
    const char = text.charAt(end);
    if (char === stack[stack.length - 1]) {
      stack.pop();
      end += 1;
      continue;
    }
    const close = QUOTE_CLOSERS[char];
    if (close !== undefined) {
      const stop = quoteEnd(text, end + 1, close);
      if (stop < 0) break;
      bare += QUOTE_SIGNAL.test(text.slice(end + 1, stop - 1)) ? " # " : " ";
      end = stop;
      continue;
    }
    const open = BRACKETS.indexOf(char);
    if (char === "<" && ANGLE_START.test(text.slice(end + 1))) stack.push(">");
    else if (open >= 0 && open % 2 === 0) stack.push(BRACKETS.charAt(open + 1));
    else if (open >= 0) {
      stack.length = 1;
      break;
    }
    bare += char;
    end += 1;
  }
  const signal = TAIL_SIGNAL.exec(bare);
  const reason = signal?.[1] !== undefined ? "range" : signal !== null ? "list" : null;
  return { end, reason: stack.length === 0 ? reason : (reason ?? "list") };
}

/** The end and kind of every compound continuation a written address spells, or `null`
 * alone; decoration may follow a joiner and a signal-bearing group is compound. */
function compoundAfter(sourceText: string, from: number): { end: number; reason: Reason } | null {
  let cursor = from,
    end = from,
    reason: Reason | null = null,
    pending: Reason | null = null;
  for (;;) {
    let tail = 0;
    let groupReason: Reason | null = null;
    let rest = "";
    for (;;) {
      rest = sourceText.slice(cursor + tail);
      if (rest === "") break;
      const char = rest.charAt(0);
      const at = BRACKETS.indexOf(char);
      if (
        QUOTE_CLOSERS[char] !== undefined ||
        (char === "<" && ANGLE_START.test(rest.slice(1))) ||
        (at >= 0 && at % 2 === 0)
      ) {
        const group = groupEnd(sourceText, cursor + tail);
        if (group.reason !== null) groupReason = strongerReason(groupReason, group.reason);
        tail = group.end - cursor;
        continue;
      }
      const decoration = DECORATION.exec(rest);
      if (decoration === null) break;
      tail += decoration[0].length;
    }
    const address: RegExpExecArray | null =
      pending !== null && groupReason === null ? ADDRESS.exec(rest) : null;
    let match: { end: number; reason: Reason } | null = null;
    if (groupReason !== null) match = { end: cursor + tail, reason: groupReason };
    else if (address !== null)
      match = { end: cursor + tail + address[0].length, reason: pending ?? "list" };
    else
      for (const [pattern, next] of COMPOUND_CONTINUATIONS) {
        const matched = pattern.exec(rest);
        if (matched === null) continue;
        match = { end: cursor + tail + matched[0].length, reason: next };
        break;
      }
    if (match === null) break;
    cursor = match.end;
    if (groupReason !== null || address !== null) {
      reason = strongerReason(reason, strongerReason(pending, match.reason)) ?? "list";
      pending = null;
      end = cursor;
    } else pending = strongerReason(pending, match.reason) ?? "list";
  }
  return reason === null ? null : { end, reason };
}

/** Why a citation-shaped span no parser resolved: a hadith label whose collection the
 * registry lacks is `collection`, a dash-joined number `range`, everything else (an
 * un-ingested work, named-surah spelling, tailless core) `unparsed`. */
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

/** Every citation reference and unresolved citation-shaped span a question names; both
 * lists keep question order (a capped lookup spends budget on the earliest) and dedupe. */
export function citationLabelScan(sourceText: string): CitationLabelScan {
  const references: CitationReference[] = [],
    dropped: DroppedCitationLabel[] = [];
  // The grammar's readings plus the prose forms it cannot spell: the lookup must
  // recognise a source a reader names the way a reader names it.
  for (const span of questionCitationSpans(sourceText)) {
    const hadith = parseHadithCitation(span.label);
    const quran = hadith === null ? parseQuranCitation(span.label) : null;
    if (hadith === null && quran === null) {
      dropped.push({
        label: writtenSpan(sourceText, span.start, span.end),
        reason: unresolvedReason(span.label),
      });
      continue;
    }
    const compound = compoundAfter(sourceText, span.end);
    if (compound !== null || references.length >= MAX_CITATION_REFERENCES) {
      dropped.push(
        compound === null
          ? { label: span.label, reason: "budget" }
          : { label: writtenSpan(sourceText, span.start, compound.end), reason: compound.reason },
      );
      continue;
    }
    const match = hadith
      ? { collection: hadith.collection, hadithNo: hadith.hadithNo }
      : { surah: quran!.surah, ayah: quran!.ayah };
    references.push({ label: span.label, sourceType: (hadith ?? quran!).sourceType, match });
  }
  return { references, dropped };
}

/**
 * The citation labels the assembled context carries for the addresses the verbatim
 * question names — the deterministic "the asked passage is present" signal: a refusal
 * is contradicted by a chunk of that address's own source type the pipeline read, not
 * by another sample of the model (ADR-0055). Unlike the lookup, it joins the parsed
 * identity to chunks already assembled; an address the context lacks is not addressed
 * evidence, so the refusal stays the answer. Matching uses the lookup's opaque identity
 * pairs against stored metadata and requires the chunk's stored `sourceType` to be the
 * reference's own (a derivative row copying the pairs is not the passage). The returned
 * label is the matched chunk's rendered citation, the string the citation gate grounds;
 * the question's parsed label is only the fallback when a matched chunk carries none.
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
