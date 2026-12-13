/**
 * The edition facts an OpenITI transcription prints in its own header block.
 *
 * The header is metadata, never body text, and it is the only place the file
 * names the edition it was digitized from. The lexer reads it so the parser can
 * check it against the registry instead of trusting it.
 *
 * Two fields are carried **verbatim** because they are not always numbers:
 * `volumeStatement` is the header's own `022.BookVOLS` text and
 * `editionStatement` the line that states the print year. Reading either into a
 * number here would turn `16*6` into 16 or prose into a count, so the
 * interpretation belongs to the registry, which declares it, never to the file.
 */

/** The edition facts the transcription's own header prints. */
export type KitabFileMeta = {
  present: boolean;
  titleAr: string | null;
  authorDiedHijri: number | null;
  publisher: string | null;
  /**
   * The line that states the print year: `045.EdYEAR`, else `041.EdNUMBER`
   * (some transcriptions print the year in the edition number line).
   */
  editionStatement: string | null;
  /** The header's `022.BookVOLS` text, verbatim; null when it states none. */
  volumeStatement: string | null;
};

const META_LINE = /^#META#\s*([^\t]+?)\s*::\s*(.*)$/u;

/** Read one metadata line's key and value, or null when the line is not one. */
export function metaEntry(line: string): { key: string; value: string } | null {
  const match = META_LINE.exec(line);
  if (!match || match[1] === undefined) return null;
  return { key: match[1].trim(), value: (match[2] ?? "").trim() };
}

/** One header value, or null when the file states none (absent, empty, NODATA). */
function metaValue(
  entries: readonly { key: string; value: string }[],
  prefix: string,
): string | null {
  const hit = entries.find((entry) => entry.key.startsWith(prefix));
  const text = (hit?.value ?? "").trim();
  return text.length > 0 && text !== "NODATA" && text !== "NOTGIVEN" ? text : null;
}

/** The line that states the print year: `045.EdYEAR`, else `041.EdNUMBER`. */
function editionLine(entries: readonly { key: string; value: string }[]): string | null {
  return metaValue(entries, "045.EdYEAR") ?? metaValue(entries, "041.EdNUMBER");
}

/** Read the header block's entries into the edition facts they name, if any. */
export function readMeta(entries: readonly { key: string; value: string }[]): KitabFileMeta {
  const died = metaValue(entries, "011.AuthorDIED");
  return {
    present: entries.length > 0,
    titleAr: metaValue(entries, "020.BookTITLE"),
    authorDiedHijri: died !== null && /^\d+$/u.test(died) ? Number(died) : null,
    publisher: metaValue(entries, "043.EdPUBLISHER"),
    editionStatement: editionLine(entries),
    volumeStatement: metaValue(entries, "022.BookVOLS"),
  };
}
