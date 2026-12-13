/**
 * The reading track of an OpenITI transcription: the passage with the format's
 * own markers, the digitization's manuscript folio markers and the stray markup
 * removed, and the comparable form of a heading label.
 *
 * The cleaning never touches `raw`: the verbatim span is the immutable evidence
 * and the reading track is what a reader is shown, so the two are produced from
 * the same bytes and kept apart.
 */

/** A printed page marker anywhere in a line — milestone form or inline. The
 * widths are fixed: a zero-padded 2–3 digit volume and a 3-digit page. A
 * truncated match would silently re-page the file (`PageV01P1234` read as page
 * 123), so `(?!\d)` refuses a longer digit run instead of stopping inside it. */
export const PAGE_MARKER = /PageV(\d{2,3})P(\d{3,4})(?!\d)/u;

/** A manuscript folio marker inserted by the digitization; not the work's words. */
const FOLIO_MARKER = /\bms\d+\b/gu;

/** Stray markup tags the conversion left behind (a transcription carries `</span>`). */
const MARKUP_TAG = /<\/?[a-zA-Z][^>]*>/gu;

/** The reading track: the passage with the format's markers and stray markup removed. */
export function cleanKitabText(text: string): string {
  return text
    .replace(PAGE_MARKER, " ")
    .replace(FOLIO_MARKER, " ")
    .replace(MARKUP_TAG, " ")
    .replace(/\s+/gu, " ")
    .trim();
}

/** True when a line carries nothing but markup — the tail of a wrapped heading. */
export function isMarkupOnly(text: string): boolean {
  return text.replace(MARKUP_TAG, " ").trim().length === 0;
}

/**
 * Unclosed brackets in a wrapped heading's label: the label continues on the
 * next line. Both the conversion's `[...]` wrap and the printed `(...)` wrap
 * are signals, so both count.
 */
export function unclosedBrackets(text: string): number {
  return [...text].reduce((n, ch) => {
    if (ch === "[" || ch === "(") return n + 1;
    if (ch === "]" || ch === ")") return n - 1;
    return n;
  }, 0);
}

/** Depth pipes are hierarchy markup (`### |||` is a level), and `&lt;/` is a
 * broken tag the conversion left in the label. Neither is the printed heading. */
const HEADING_DEPTH_PIPES = /^\s*\|+\s*/u;
const ESCAPED_MARKUP = /&(?:lt|gt|quot|apos);\/?|&amp;/gu;

/** The heading label without its pipes, wrapping brackets, entities or markup. */
export function cleanHeadingLabel(text: string): string {
  return text
    .replace(MARKUP_TAG, " ")
    .replace(ESCAPED_MARKUP, " ")
    .replace(/[[\]]/gu, " ")
    .replace(HEADING_DEPTH_PIPES, "")
    .replace(/\s+/gu, " ")
    .trim();
}
