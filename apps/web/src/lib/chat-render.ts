import type { ChatCitation, ChatCitationOccurrence } from "@app/contracts";
import { LIST_LINE, STYLED_SPAN } from "./chat-markup";

/**
 * Rendering rules for an assistant answer. The citation payload comes from the
 * server's structured frame — this module never decides what IS a citation (no
 * grammar parsing): it only places each occurrence's chip at the range the
 * server recorded. The rule-peel half — the dhaif warning, the ulama disclaimer
 * and the ADR-0073 MT label, matched from the product's canonical copy — lives
 * in `chat-peel.ts`.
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
 * and the occurrence list (one per grounded span, in text order, with the span's
 * range in the answer). This module never decides which occurrence is grounded
 * and never searches for the normalized label literally: the server's range is
 * the authority, so a folded spelling or stripped markdown cannot shift a chip.
 */
export type CitationFrame = {
  readonly citations: readonly ChatCitation[];
  readonly occurrences: readonly ChatCitationOccurrence[];
};

const EMPTY_FRAME: CitationFrame = { citations: [], occurrences: [] };

/** The passage a carrier names, or null when the frame does not carry it. */
function passageFor(frame: CitationFrame, carrier: string): ChatCitation | null {
  return frame.citations.find((citation) => citation.carrier === carrier) ?? null;
}

/**
 * Place the occurrence entries whose ranges fall inside this text run. The run
 * starts at `baseOffset` in the answer body, so the server's offsets become the
 * run's local indices without re-reading the text. A range that crosses a
 * markdown or block boundary is not rendered here; every range lies inside one
 * run for the shapes the server emits. A refused occurrence has no entry, so
 * its span stays text and a later grounded repeat is untouched.
 */
function locateCitations(text: string, frame: CitationFrame, baseOffset: number): AnswerInline[] {
  const inlines: AnswerInline[] = [];
  let cursor = 0;
  for (const occurrence of frame.occurrences) {
    if (occurrence.start < baseOffset || occurrence.end > baseOffset + text.length) continue;
    let start = occurrence.start - baseOffset;
    let end = occurrence.end - baseOffset;
    if (start < cursor) continue; // overlapping — first (leftmost) wins
    const passage = passageFor(frame, occurrence.carrier);
    if (passage === null) continue;
    // The grammar's span starts at the address; the chip replaces the brackets
    // the answer wrote around it too.
    if (start > 0 && text[start - 1] === "[" && text[end] === "]") {
      start -= 1;
      end += 1;
    }
    if (start > cursor) inlines.push({ kind: "text", text: text.slice(cursor, start) });
    inlines.push({
      kind: "citation",
      label: occurrence.label,
      citation: { ...passage, label: occurrence.label },
    });
    cursor = end;
  }
  if (cursor < text.length) inlines.push({ kind: "text", text: text.slice(cursor) });
  return inlines;
}

/**
 * Split a plain-text run into inline nodes: styled spans (`***bold italic***`,
 * `**bold**`, `*emphasis*`, `_emphasis_`) wrap the citation-aware parse of
 * their content — so `**QS. 2:255**` renders the chip inside bold — and
 * the gaps between them go through citation placement directly. An unclosed
 * marker finds no span and stays verbatim text. `baseOffset` is the run's start
 * in the answer body, so a nested run keeps the server's span offsets aligned.
 */
export function parseInline(
  text: string,
  frame: CitationFrame = EMPTY_FRAME,
  baseOffset = 0,
): AnswerInline[] {
  const match = STYLED_SPAN.exec(text);
  if (match === null) return locateCitations(text, frame, baseOffset);
  const prefix = parseInline(text.slice(0, match.index), frame, baseOffset);
  const inner = (match[1] ?? match[2] ?? match[3] ?? match[4])!;
  const innerOffset = baseOffset + match.index + match[0].indexOf(inner);
  const children = parseInline(inner, frame, innerOffset);
  const bold = match[1] !== undefined || match[2] !== undefined;
  return [
    ...prefix,
    bold
      ? {
          kind: "bold",
          children: match[1] !== undefined ? [{ kind: "em", children }] : children,
        }
      : { kind: "em", children },
    ...parseInline(
      text.slice(match.index + match[0].length),
      frame,
      baseOffset + match.index + match[0].length,
    ),
  ];
}

/**
 * Split the answer body into display blocks: consecutive list lines become
 * one `<ul>`/`<ol>` block, a blank line separates blocks, and every other
 * line run stays one paragraph (joined by `\n` — the card renders it
 * pre-wrap, so single newlines inside e.g. quoted Arabic keep their visual
 * breaks). An indented continuation line under a list item is not modeled:
 * it becomes its own paragraph. The body's offsets are tracked as it is split,
 * so every paragraph and list item hands `parseInline` the start of its own
 * substring and the server's occurrence ranges stay aligned.
 */
export function renderBodyBlocks(body: string, frame: CitationFrame = EMPTY_FRAME): AnswerBlock[] {
  const blocks: AnswerBlock[] = [];
  let paraLines: string[] = [];
  let paraStart = 0;
  let list: { ordered: boolean; items: { text: string; offset: number }[] } | null = null;
  const flushPara = () => {
    if (paraLines.length > 0) {
      blocks.push({
        kind: "para",
        inlines: parseInline(paraLines.join("\n"), frame, paraStart),
      });
      paraLines = [];
    }
  };
  const flushList = () => {
    if (list !== null) {
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        items: list.items.map((item) => parseInline(item.text, frame, item.offset)),
      });
      list = null;
    }
  };
  let offset = 0;
  for (const line of body.split("\n")) {
    const listItem = LIST_LINE.exec(line);
    if (listItem !== null) {
      flushPara();
      const ordered = listItem[2] !== undefined;
      if (list === null || list.ordered !== ordered) {
        flushList();
        list = { ordered, items: [] };
      }
      const text = listItem[3]!;
      list.items.push({ text, offset: offset + (listItem[0].length - text.length) });
    } else if (line.trim() === "") {
      // A blank line separates blocks: it never renders as a leading or
      // trailing blank row inside a paragraph.
      flushList();
      flushPara();
    } else {
      flushList();
      if (paraLines.length === 0) paraStart = offset;
      paraLines.push(line);
    }
    offset += line.length + 1;
  }
  flushList();
  flushPara();
  return blocks;
}
