/**
 * The way a transcription fails to be one document's page-marked text.
 *
 * Every reason names what could not be established, so a malformed file is
 * reported as the specific thing it is missing rather than ingested as a
 * document with a plausible-looking page one.
 */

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
  | "volume-set-unestablished"
  | "volume-coverage"
  | "coverage-insufficient"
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
