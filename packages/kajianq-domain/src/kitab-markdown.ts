/**
 * The mARkdown lexer for OpenITI transcriptions.
 *
 * The format is line-oriented and closed: every line is the file's own header
 * marker, a metadata line, a printed page marker, a structural heading, a
 * paragraph start or a line continuation. A line the lexer cannot place is a
 * parse failure, never dropped — a passage that silently disappears is a corpus
 * the reader cannot audit.
 *
 * A **page marker** is a milestone, not content: it can stand on its own line or
 * fall inside a printed paragraph, so it ends the paragraph before it and starts
 * the next page, and is never written into the reading text. Its shape is fixed
 * (zero-padded 2–3 digit volume, 3-digit page); marker-shaped text of any other
 * shape is a parse failure rather than a paragraph that inherits a neighbour's
 * page.
 *
 * A **heading** can be wrapped over several lines, and the wrapped lines carry
 * paragraph or heading markers of their own. A heading is read whole while its
 * bracketed label is still open, and a following markup-only line belongs to it.
 *
 * The lexer produces raw and cleaned text together: `raw` is the verbatim span
 * (the immutable evidence) and the cleaned text is the reading track with the
 * format's own markers, manuscript folio markers and stray markup removed.
 */

import { metaEntry, readMeta, type KitabFileMeta } from "./kitab-header";

export type { KitabFileMeta } from "./kitab-header";

/** Why a transcription could not be read as one document's page-marked text. */
export type KitabParseErrorReason =
  | "unclassified-line"
  | "no-pages"
  | "page-order"
  | "unpaged-text"
  | "unheaded-text"
  | "no-headings"
  | "edition-mismatch"
  | "edition-unconfirmed"
  | "volume-coverage"
  | "empty-work";

/** A parse failure that names what could not be established, so it never becomes a guess. */
export class KitabParseError extends Error {
  readonly reason: KitabParseErrorReason;
  /** 1-based source line the failure was found on, when there is one. */
  readonly line: number | null;

  constructor(reason: KitabParseErrorReason, detail: string, line: number | null = null) {
    super(`kitab parse (${reason}): ${detail}${line === null ? "" : ` [line ${line}]`}`);
    this.name = "KitabParseError";
    this.reason = reason;
    this.line = line;
  }
}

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
  /** Paragraphs whose reading text was only markers (`ms` folios, stray markup). */
  cleanedEmpty: number;
};

export type KitabLex = { meta: KitabFileMeta; marks: readonly KitabMark[]; stats: KitabLexStats };

/** A printed page marker anywhere in a line — milestone form or inline. The
 * widths are fixed: a zero-padded 2–3 digit volume and a 3-digit page. A
 * truncated match would silently re-page the file (`PageV01P1234` read as page
 * 123), so `(?!\d)` refuses a longer digit run instead of stopping inside it. */
const PAGE_MARKER = /PageV(\d{2,3})P(\d{3})(?!\d)/u;

/** A page marker standing alone on its own line. */
const PAGE_LINE = /^#\s*PageV\d{2,3}P\d{3}(?!\d)\s*$/u;

/** Text that is trying to be a page marker, whether or not it is one: a
 * malformed or unrecognised marker must never be read as the work's words. */
const MARKER_SHAPED = /\bpagev[0-9a-z]*p/iu;

/** A manuscript folio marker inserted by the digitization; not the work's words. */
const FOLIO_MARKER = /\bms\d+\b/gu;

/** Stray markup tags the conversion left behind (the transcription carries `</span>`). */
const MARKUP_TAG = /<\/?[a-zA-Z][^>]*>/gu;

const HEADING_LINE = /^###(?!#)\s*(?:\|\s?)?(.*)$/u;
const PARAGRAPH_LINE = /^#\s(.*)$/u;
const CONTINUATION_LINE = /^~~(.*)$/u;
const HEADER_END = /^#META#Header#End#\s*$/u;
const FORMAT_LINE = /^######/u;

/** The reading track: the passage with the format's own markers and stray markup removed. */
export function cleanKitabText(text: string): string {
  return text
    .replace(PAGE_MARKER, " ")
    .replace(FOLIO_MARKER, " ")
    .replace(MARKUP_TAG, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** True when a line carries nothing but markup — the tail of a wrapped heading. */
function isMarkupOnly(text: string): boolean {
  return text.replace(MARKUP_TAG, " ").trim().length === 0;
}

/** Unclosed `[` in a wrapped heading's label: the label continues on the next line. */
function unclosedBrackets(text: string): number {
  return [...text].reduce((n, ch) => (ch === "[" ? n + 1 : ch === "]" ? n - 1 : n), 0);
}

/** The heading label without its pipe, its wrapping brackets, or its markup. */
export function cleanHeadingLabel(text: string): string {
  return text.replace(MARKUP_TAG, " ").replace(/[[\]]/gu, " ").replace(/\s+/gu, " ").trim();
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

  /** Take a body line into the open paragraph, ending it at an inline page marker. */
  const takeText = (body: string, rawLine: string, lineNo: number): void => {
    PAGE_MARKER.lastIndex = 0;
    const inline = PAGE_MARKER.exec(body);
    if (inline === null) {
      assertNoStrayMarker(body, lineNo);
      current ??= { text: [], raw: [], line: lineNo };
      current.text.push(body);
      current.raw.push(rawLine);
      return;
    }
    const before = body.slice(0, inline.index);
    const after = body.slice(inline.index + inline[0].length);
    assertNoStrayMarker(before, lineNo);
    assertNoStrayMarker(after, lineNo);
    // The raw line is this line with its own format prefix removed, so the
    // marker sits at the same offset after that prefix. Splitting there keeps
    // each half's raw span to exactly the bytes that half was read from.
    const markerStart = rawLine.length - body.length + inline.index;
    const markerEnd = markerStart + inline[0].length;
    current ??= { text: [], raw: [], line: lineNo };
    current.text.push(before);
    current.raw.push(rawLine.slice(0, markerStart));
    flush();
    marks.push({
      kind: "page",
      volume: Number(inline[1]),
      page: Number(inline[2]),
      line: lineNo,
    });
    if (after.trim().length > 0) {
      current = { text: [after], raw: [rawLine.slice(markerEnd)], line: lineNo };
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

    if (PAGE_LINE.test(line)) {
      flush();
      PAGE_MARKER.lastIndex = 0;
      const marker = PAGE_MARKER.exec(line);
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
      let label = (heading[1] ?? "").replace(/^\|\s?/u, "");
      for (let j = i + 1; j < lines.length; j += 1) {
        const next = lines[j] ?? "";
        if (next.trim().length === 0 || FORMAT_LINE.test(next) || HEADER_END.test(next)) break;
        if (metaEntry(next) !== null) break;
        if (PAGE_LINE.test(next)) break;
        const nextHeading = HEADING_LINE.exec(next);
        const nextParagraph = nextHeading === null ? PARAGRAPH_LINE.exec(next) : null;
        const body = nextHeading?.[1] ?? nextParagraph?.[1];
        if (body === undefined) break;
        const content = body.replace(/^\|\s?/u, "");
        if (unclosedBrackets(label) <= 0 && !isMarkupOnly(content)) break;
        label = `${label} ${content}`;
        i = j;
      }
      const cleaned = cleanHeadingLabel(label);
      if (cleaned.length === 0) {
        stats.emptyHeadings += 1;
        continue;
      }
      assertNoStrayMarker(label, lineNo);
      stats.headings += 1;
      marks.push({ kind: "heading", label: cleaned, line: lineNo });
      continue;
    }

    const paragraph = PARAGRAPH_LINE.exec(line);
    if (paragraph !== null) {
      flush();
      stats.paragraphs += 1;
      current = { text: [], raw: [], line: lineNo };
      takeText(paragraph[1] ?? "", line, lineNo);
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
