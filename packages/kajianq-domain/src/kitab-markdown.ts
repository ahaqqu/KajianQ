import {
  PAGE_MARKER,
  cleanHeadingLabel,
  cleanKitabText,
  isMarkupOnly,
  unclosedBrackets,
} from "./kitab-clean";
import { KitabParseError } from "./kitab-error";
import { metaEntry, readMeta, type KitabFileMeta } from "./kitab-header";

export { cleanHeadingLabel, cleanKitabText } from "./kitab-clean";
export type { KitabFileMeta } from "./kitab-header";

/**
 * The mARkdown lexer for OpenITI transcriptions.
 *
 * The format is line-oriented and closed: every line is the file's header
 * marker, a metadata line, a page marker, a structural heading, a paragraph
 * start or a continuation. A line the lexer cannot place fails the parse — a
 * passage that silently disappears is a corpus the reader cannot audit.
 *
 * **A heading is either marked or printed as a chapter title.** The `###` form
 * is explicit; the other is a paragraph whose body opens with `|`, how the
 * al-Jāmiʿ al-Kabīr files print every chapter title. A heading is read whole
 * while its bracketed label is open, within a bound; a paragraph must close it.
 *
 * A **page marker** is a milestone, not content: it ends the paragraph before it
 * and starts the next page. Its shape is fixed (2–3 digit volume, 3-digit page),
 * and marker-shaped text of another shape fails the parse rather than inheriting
 * a neighbour's page. A marker printed without `# ` is still that marker.
 *
 * `raw` is the verbatim evidence; the reading track drops the format's markers.
 */

/** One structural mark of the document, in document order. */
export type KitabMark =
  | { kind: "page"; volume: number; page: number; line: number }
  | { kind: "heading"; label: string; line: number }
  | { kind: "text"; text: string; raw: string; line: number };

export type KitabLexStats = {
  headings: number;
  /** Headings that carried no label at all and therefore structure nothing. */
  emptyHeadings: number;
  paragraphs: number;
  continuations: number;
  /** Paragraph separators the conversion printed as a bare `#`. */
  emptyParagraphs: number;
  /** Page markers the conversion printed without their `# ` prefix. */
  barePageMarkers: number;
  /** Paragraphs whose reading text was only markers (`ms` folios, stray markup). */
  cleanedEmpty: number;
};

export type KitabLex = { meta: KitabFileMeta; marks: readonly KitabMark[]; stats: KitabLexStats };

/** A page marker standing alone on its own line, with or without the `# ` prefix. */
const PAGE_LINE = /^(?:#\s*)?PageV\d{2,3}P\d{3,4}(?!\d)\s*$/u;

/** Marker-shaped text, well-formed or not: never the work's words. */
const MARKER_SHAPED = /\bpagev[0-9a-z]*p/iu;

const HEADING_LINE = /^###(?!#)\s*(?:\|\s?)?(.*)$/u;
const PARAGRAPH_LINE = /^#\s(.*)$/u;
/** A paragraph separator the conversion printed with no text after it. */
const EMPTY_PARAGRAPH_LINE = /^#\s*$/u;
const CONTINUATION_LINE = /^~~(.*)$/u;
const HEADER_END = /^#META#Header#End#\s*$/u;
const FORMAT_LINE = /^######/u;
const MAX_HEADING_WRAP = 6;

/** A heading that starts with `|` is a chapter title printed in the text stream. */
function isChapterTitle(body: string): boolean {
  return body.trimStart().startsWith("|");
}

function readHeading(
  lines: readonly string[],
  start: number,
  firstBody: string,
): { label: string; end: number } {
  let label = firstBody.replace(/^\|\s?/u, "");
  let end = start;
  for (let j = start + 1; j < lines.length; j += 1) {
    const next = lines[j] ?? "";
    if (next.trim().length === 0 || FORMAT_LINE.test(next) || HEADER_END.test(next)) break;
    if (metaEntry(next) !== null) break;
    if (PAGE_LINE.test(next)) break;
    const nextHeading = HEADING_LINE.exec(next);
    const nextParagraph = nextHeading === null ? PARAGRAPH_LINE.exec(next) : null;
    const nextContinuation =
      nextHeading === null && nextParagraph === null ? CONTINUATION_LINE.exec(next) : null;
    const body = nextHeading?.[1] ?? nextParagraph?.[1] ?? nextContinuation?.[1];
    if (body === undefined) break;
    const content = body.replace(/^\|\s?/u, "");
    const open = unclosedBrackets(label);
    // A paragraph that does not close the bracket is body text; a heading may continue.
    if (open > 0 && !isMarkupOnly(content)) {
      if (nextHeading === null && unclosedBrackets(`${label} ${content}`) >= open) break;
    }
    if (open <= 0 && !isMarkupOnly(content)) break;
    if (end - start >= MAX_HEADING_WRAP) break;
    label = `${label} ${content}`;
    end = j;
  }
  return { label: cleanHeadingLabel(label), end };
}

/**
 * Lex one transcription into its document-ordered marks.
 *
 * The header block before `#META#Header#End#` is metadata, never body text; the
 * body begins at the first line after it. Blank lines separate paragraphs.
 */
export function lexKitabText(source: string): KitabLex {
  const lines = source.split("\n").map((l) => (l.endsWith("\r") ? l.slice(0, -1) : l));
  const marks: KitabMark[] = [];
  const stats: KitabLexStats = {
    headings: 0,
    emptyHeadings: 0,
    paragraphs: 0,
    continuations: 0,
    emptyParagraphs: 0,
    barePageMarkers: 0,
    cleanedEmpty: 0,
  };
  const entries: { key: string; value: string }[] = [];
  let inHeader = true;
  let current: { text: string[]; raw: string[]; line: number } | null = null;

  const flush = (): void => {
    if (current === null) return;
    const text = cleanKitabText(current.text.join(" "));
    const raw = current.raw.join("\n");
    const line = current.line;
    current = null;
    if (text.length === 0) {
      stats.cleanedEmpty += 1;
      return;
    }
    if (raw.trim().length === 0) {
      throw new Error(
        "kitab lexer: a passage with reading text has no raw span, so its evidence would be lost",
      );
    }
    marks.push({ kind: "text", text, raw, line });
  };

  /** Refuse marker-shaped text the canonical marker did not read: a line the
   * lexer cannot place is a parse failure, never body text, and a page must
   * never advance by a truncated marker or let the next one inherit this page. */
  const assertNoStrayMarker = (body: string, lineNo: number): void => {
    if (!MARKER_SHAPED.test(body)) return;
    throw new KitabParseError(
      "unclassified-line",
      `marker-shaped text is not a page marker this format defines: ${body.trim().slice(0, 40)}`,
      lineNo,
    );
  };

  /**
   * End the open paragraph at every inline page marker, so each span keeps the
   * page its own closing marker names. A line can carry two markers with words
   * between them, and stopping at the first would lose the second page.
   */
  const takeText = (body: string, rawLine: string, lineNo: number): void => {
    // The raw line is this line with its own format prefix removed, so a marker
    // sits at the same offset after that prefix. Splitting there keeps each
    // span's raw text to exactly the bytes that span was read from.
    const prefix = rawLine.length - body.length;
    let index = 0;
    // Where the current span starts in the raw line. The first span keeps the
    // line's own format prefix, so `raw` stays the verbatim source line.
    let rawOffset = 0;
    for (;;) {
      const inline = PAGE_MARKER.exec(body.slice(index));
      if (inline === null) {
        const tail = body.slice(index);
        assertNoStrayMarker(tail, lineNo);
        if (tail.length > 0) {
          current ??= { text: [], raw: [], line: lineNo };
          current.text.push(tail);
          current.raw.push(rawLine.slice(rawOffset));
        }
        return;
      }
      const before = body.slice(index, index + inline.index);
      const markerStart = index + inline.index;
      assertNoStrayMarker(before, lineNo);
      current ??= { text: [], raw: [], line: lineNo };
      current.text.push(before);
      current.raw.push(rawLine.slice(rawOffset, prefix + markerStart));
      flush();
      marks.push({
        kind: "page",
        volume: Number(inline[1]),
        page: Number(inline[2]),
        line: lineNo,
      });
      index = markerStart + inline[0].length;
      rawOffset = prefix + index;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? "";
    const lineNo = i + 1;

    if (FORMAT_LINE.test(line)) continue;
    if (HEADER_END.test(line)) {
      inHeader = false;
      continue;
    }
    const meta = metaEntry(line);
    if (inHeader && meta !== null) {
      entries.push(meta);
      continue;
    }
    if (line.trim().length === 0) {
      flush();
      continue;
    }

    const pageLine = PAGE_LINE.exec(line);
    if (pageLine !== null) {
      flush();
      if (!line.startsWith("#")) stats.barePageMarkers += 1;
      const marker = PAGE_MARKER.exec(line.replace(/^#\s*/u, ""));
      if (marker !== null) {
        marks.push({
          kind: "page",
          volume: Number(marker[1]),
          page: Number(marker[2]),
          line: lineNo,
        });
      }
      continue;
    }

    const heading = HEADING_LINE.exec(line);
    if (heading !== null) {
      flush();
      const { label, end } = readHeading(lines, i, heading[1] ?? "");
      i = end;
      if (label.length === 0) {
        stats.emptyHeadings += 1;
        continue;
      }
      assertNoStrayMarker(label, lineNo);
      stats.headings += 1;
      marks.push({ kind: "heading", label, line: lineNo });
      continue;
    }

    const paragraph = PARAGRAPH_LINE.exec(line);
    if (paragraph !== null) {
      flush();
      const body = paragraph[1] ?? "";
      if (isChapterTitle(body)) {
        const { label, end } = readHeading(lines, i, body);
        i = end;
        if (label.length === 0) {
          stats.emptyHeadings += 1;
          continue;
        }
        assertNoStrayMarker(label, lineNo);
        stats.headings += 1;
        marks.push({ kind: "heading", label, line: lineNo });
        continue;
      }
      stats.paragraphs += 1;
      current = { text: [], raw: [], line: lineNo };
      takeText(body, line, lineNo);
      continue;
    }

    if (EMPTY_PARAGRAPH_LINE.test(line)) {
      flush();
      stats.emptyParagraphs += 1;
      continue;
    }

    const continuation = CONTINUATION_LINE.exec(line);
    if (continuation !== null) {
      stats.continuations += 1;
      takeText(continuation[1] ?? "", line, lineNo);
      continue;
    }

    throw new KitabParseError(
      "unclassified-line",
      `line carries no marker this format defines: ${line.slice(0, 40)}`,
      lineNo,
    );
  }
  flush();

  return { meta: readMeta(entries), marks, stats };
}
