import type { ChatCitation } from "@app/contracts";
import { LIST_LINE, STYLED_SPAN } from "./chat-markup";

/**
 * Rendering rules for an assistant answer. The citation payload comes
 * from the server's structured frame — this module never decides what IS a
 * citation (no grammar parsing): it only LOCATES the frame's labels in the
 * answer text so they render as chips. The rule-peel half — the dhaif warning,
 * the ulama disclaimer and the ADR-0073 MT label, matched from the product's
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
 * The citation rows still to be handed out, keyed by label. The answer text is
 * all a location can be found by — it carries labels, never carriers — so the
 * label here is a LOCATOR, not the row's identity: one address cited under two
 * works is two frame rows with the same label and different carriers, and a
 * location is paired with the NEXT row of its label in frame order. The frame
 * emits one row per cited span occurrence, in text order (`citedSourcesOf` walks
 * the answer's spans), so the first occurrence of a label opens the first row and
 * the third its own row again, each with its own carrier.
 */
type CitationPairing = {
  readonly rowsByLabel: ReadonlyMap<string, readonly ChatCitation[]>;
  readonly taken: Map<string, number>;
};

function pairingFor(citations: readonly ChatCitation[]): CitationPairing {
  const rowsByLabel = new Map<string, ChatCitation[]>();
  for (const citation of citations) {
    const rows = rowsByLabel.get(citation.label) ?? [];
    rows.push(citation);
    rowsByLabel.set(citation.label, rows);
  }
  return { rowsByLabel, taken: new Map() };
}

function nextCitation(pairing: CitationPairing, label: string): ChatCitation {
  const rows = pairing.rowsByLabel.get(label) ?? [];
  const taken = pairing.taken.get(label) ?? 0;
  pairing.taken.set(label, taken + 1);
  // A repeat the gate could not ground has no row of its own, so the frame can
  // carry fewer rows of a label than the text has occurrences: the repeat reuses
  // the last row rather than leaving the chip without a passage.
  return rows[Math.min(taken, rows.length - 1)]!;
}

/**
 * Locate the frame's labels in a plain-text run: a chip replaces the whole
 * bracketed span `[label]` when present, else the bare label. A frame label
 * that does not occur in the text produces nothing — the text stays
 * verbatim, and no chip is invented. Each located chip carries the frame row it
 * belongs to, so two rows sharing a label open their own passages.
 */
function locateCitations(text: string, pairing: CitationPairing): AnswerInline[] {
  const matches: { start: number; end: number; label: string }[] = [];
  for (const label of pairing.rowsByLabel.keys()) {
    for (const form of [`[${label}]`, label]) {
      let from = 0;
      for (;;) {
        const at = text.indexOf(form, from);
        if (at === -1) break;
        matches.push({ start: at, end: at + form.length, label });
        from = at + form.length;
      }
      if (matches.some((m) => m.label === label)) break;
    }
  }
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const inlines: AnswerInline[] = [];
  let cursor = 0;
  for (const match of matches) {
    if (match.start < cursor) continue; // overlapping — first (leftmost) wins
    if (match.start > cursor) {
      inlines.push({ kind: "text", text: text.slice(cursor, match.start) });
    }
    inlines.push({
      kind: "citation",
      label: match.label,
      citation: nextCitation(pairing, match.label),
    });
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
  citations: readonly ChatCitation[],
  pairing: CitationPairing = pairingFor(citations),
): AnswerInline[] {
  const match = STYLED_SPAN.exec(text);
  if (match === null) return locateCitations(text, pairing);
  const prefix = parseInline(text.slice(0, match.index), citations, pairing);
  const inner = (match[1] ?? match[2] ?? match[3] ?? match[4])!;
  const children = parseInline(inner, citations, pairing);
  const bold = match[1] !== undefined || match[2] !== undefined;
  return [
    ...prefix,
    bold
      ? {
          kind: "bold",
          children: match[1] !== undefined ? [{ kind: "em", children }] : children,
        }
      : { kind: "em", children },
    ...parseInline(text.slice(match.index + match[0].length), citations, pairing),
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
export function renderBodyBlocks(body: string, citations: readonly ChatCitation[]): AnswerBlock[] {
  const pairing = pairingFor(citations);
  const blocks: AnswerBlock[] = [];
  let paraLines: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushPara = () => {
    if (paraLines.length > 0) {
      blocks.push({
        kind: "para",
        inlines: parseInline(paraLines.join("\n"), citations, pairing),
      });
      paraLines = [];
    }
  };
  const flushList = () => {
    if (list !== null) {
      blocks.push({
        kind: "list",
        ordered: list.ordered,
        items: list.items.map((item) => parseInline(item, citations, pairing)),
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
