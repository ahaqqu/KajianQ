import type { ChatCitation, ChatCitationOccurrence } from "@app/contracts";
import { LIST_LINE, STYLED_SPAN } from "./chat-markup";

/**
 * Rendering rules for an assistant answer. The citation payload comes from the
 * server's structured frame — this module never decides what IS a citation (no
 * grammar parsing): it only LOCATES the frame's occurrence labels in the answer
 * text so they render as chips, pairing each located occurrence with the
 * server's entry at that ordinal. The rule-peel half — the dhaif warning, the
 * ulama disclaimer and the ADR-0073 MT label, matched from the product's
 * canonical copy — lives in `chat-peel.ts`.
 *
 * Inline markdown: the model still spontaneously wraps spans in
 * `**bold**` / `*emphasis*` and emits lists, and the card must render them as
 * rich text, never as literal markers. Display-only: citation extraction runs
 * on the raw text upstream and is unaffected.
 */

export {
  DISCLAIMER_MARKERS,
  MACHINE_TRANSLATION_LABEL,
  type SplitAnswer,
  splitAnswerBlocks,
  WARNING_MARKERS,
} from "./chat-peel";

/**
 * The markdown grammar is owned once, in `chat-markup.ts`: the renderer and the rule peel
 * both read it, and the peel consumes that module directly because this file re-exports the
 * peel (importing it back would close a cycle).
 */
export { INLINE_DELIMITERS, LINE_MARKERS, LIST_LINE, STYLED_SPAN } from "./chat-markup";

export type AnswerInline =
  | { kind: "text"; text: string }
  | { kind: "citation"; label: string; citation: ChatCitation }
  | { kind: "bold"; children: AnswerInline[] }
  | { kind: "em"; children: AnswerInline[] };

export type AnswerBlock =
  | { kind: "para"; inlines: AnswerInline[] }
  | { kind: "list"; ordered: boolean; items: AnswerInline[][] };

/**
 * The citation data the server decided: the passage payload (one per carrier)
 * and the occurrence list (one per grounded span, in text order). This module
 * never re-derives which occurrence is grounded — that would count TEXT
 * occurrences while the frame carries only GROUNDED ones, letting a refused
 * earlier repeat consume a later grounded repeat's passage.
 */
export type CitationFrame = {
  readonly citations: readonly ChatCitation[];
  readonly occurrences: readonly ChatCitationOccurrence[];
};

const EMPTY_FRAME: CitationFrame = { citations: [], occurrences: [] };

/**
 * The frame indexed for the two lookups a located chip needs: the occurrence at
 * (label, ordinal), and the passage at its carrier. `seen` counts the occurrences
 * this renderer has located per label, in document order, so each match asks for
 * the server's entry at that position — never for "the next available row".
 */
type CitationPairing = {
  readonly passages: ReadonlyMap<string, ChatCitation>;
  readonly occurrencesByLabel: ReadonlyMap<string, ReadonlyMap<number, ChatCitationOccurrence>>;
  readonly seen: Map<string, number>;
};

function pairingFor(frame: CitationFrame = EMPTY_FRAME): CitationPairing {
  const occurrencesByLabel = new Map<string, Map<number, ChatCitationOccurrence>>();
  for (const occurrence of frame.occurrences) {
    const byOrdinal = occurrencesByLabel.get(occurrence.label) ?? new Map();
    byOrdinal.set(occurrence.ordinal, occurrence);
    occurrencesByLabel.set(occurrence.label, byOrdinal);
  }
  return {
    passages: new Map(frame.citations.map((citation) => [citation.carrier, citation])),
    occurrencesByLabel,
    seen: new Map(),
  };
}

/**
 * The row a located text occurrence opens, or null when the server emitted no
 * grounded occurrence at that position. A null is not a fallback: the occurrence
 * the gate refused has no entry, so the label stays plain text rather than
 * opening another occurrence's passage.
 */
function citationAt(pairing: CitationPairing, label: string): ChatCitation | null {
  const ordinal = pairing.seen.get(label) ?? 0;
  pairing.seen.set(label, ordinal + 1);
  const occurrence = pairing.occurrencesByLabel.get(label)?.get(ordinal);
  if (occurrence === undefined) return null;
  const passage = pairing.passages.get(occurrence.carrier);
  if (passage === undefined) return null;
  // The chip and the sheet carry the occurrence's own label; the passage's label
  // is only its first occurrence's, and a range and its head share a carrier.
  return { ...passage, label: occurrence.label };
}

/**
 * Locate the occurrence list's labels in a plain-text run: a chip replaces the
 * whole bracketed span `[label]` when present, else the bare label. A label the
 * frame's occurrence list does not carry produces nothing — the text stays
 * verbatim, and no chip is invented. Each located occurrence takes the row at
 * its own ordinal, so a refused repeat leaves its span as text and a later
 * grounded repeat still opens its own passage.
 */
function locateCitations(text: string, pairing: CitationPairing): AnswerInline[] {
  const matches: { start: number; end: number; label: string }[] = [];
  for (const label of pairing.occurrencesByLabel.keys()) {
    for (const form of [`[${label}]`, label]) {
      let from = 0;
      for (;;) {
        const at = text.indexOf(form, from);
        if (at === -1) break;
        matches.push({ start: at, end: at + form.length, label });
        from = at + form.length;
      }
    }
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const inlines: AnswerInline[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start < cursor) continue; // overlapping — first (leftmost) wins
    const citation = citationAt(pairing, match.label);
    if (citation === null) continue; // no grounded occurrence at this position
    if (match.start > cursor) {
      inlines.push({ kind: "text", text: text.slice(cursor, match.start) });
    }
    inlines.push({ kind: "citation", label: match.label, citation });
    cursor = match.end;
  }
  if (cursor < text.length) inlines.push({ kind: "text", text: text.slice(cursor) });
  return inlines;
}

/**
 * Split a plain-text run into inline nodes: styled spans (`***bold italic***`,
 * `**bold**`, `*emphasis*`, `_emphasis_`) wrap the citation-aware parse of
 * their content — so `**[QS. 2:255]**` renders the chip inside bold — and
 * the gaps between them go through citation location directly. An unclosed
 * marker finds no span and stays verbatim text. The pairing is consumed in
 * DOCUMENT order (prefix, span content, suffix), so a chip inside a styled span
 * still takes its own occurrence's row.
 */
export function parseInline(
  text: string,
  frame: CitationFrame = EMPTY_FRAME,
  pairing: CitationPairing = pairingFor(frame),
): AnswerInline[] {
  const match = STYLED_SPAN.exec(text);
  if (match === null) return locateCitations(text, pairing);
  const prefix = parseInline(text.slice(0, match.index), frame, pairing);
  const inner = (match[1] ?? match[2] ?? match[3] ?? match[4])!;
  const children = parseInline(inner, frame, pairing);
  const bold = match[1] !== undefined || match[2] !== undefined;
  return [
    ...prefix,
    bold
      ? {
          kind: "bold",
          children: match[1] !== undefined ? [{ kind: "em", children }] : children,
        }
      : { kind: "em", children },
    ...parseInline(text.slice(match.index + match[0].length), frame, pairing),
  ];
}

/**
 * Split the answer body into display blocks: consecutive list lines become
 * one `<ul>`/`<ol>` block, a blank line separates blocks, and every other
 * line run stays one paragraph (joined by `\n` — the card renders it
 * pre-wrap, so single newlines inside e.g. quoted Arabic keep their visual
 * breaks). An indented continuation line under a list item is not modeled:
 * it becomes its own paragraph. One pairing spans the whole body, so rows are
 * consumed in the order the chips appear across paragraphs and list items.
 */
export function renderBodyBlocks(body: string, frame: CitationFrame = EMPTY_FRAME): AnswerBlock[] {
  const pairing = pairingFor(frame);
  const blocks: AnswerBlock[] = [];
  let paraLines: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushPara = () => {
    if (paraLines.length > 0) {
      blocks.push({
        kind: "para",
        inlines: parseInline(paraLines.join("\n"), frame, pairing),
      });
      paraLines = [];
    }
  };
  const flushList = () => {
    if (list !== null) {
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        items: list.items.map((item) => parseInline(item, frame, pairing)),
      });
      list = null;
    }
  };
  for (const line of body.split("\n")) {
    const listItem = LIST_LINE.exec(line);
    if (listItem !== null) {
      flushPara();
      const ordered = listItem[2] !== undefined;
      if (list === null || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      list.items.push(listItem[3]!);
    } else if (line.trim() === "") {
      // A blank line separates blocks: it never renders as a leading or
      // trailing blank row inside a paragraph.
      flushList();
      flushPara();
    } else {
      flushList();
      paraLines.push(line);
    }
  }
  flushList();
  flushPara();
  return blocks;
}
