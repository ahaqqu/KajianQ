/**
 * The edition facts an OpenITI transcription prints in its own header block.
 *
 * The header is metadata, never body text, and it is the only place the file
 * names the edition it was digitized from. The lexer reads it so the parser can
 * check it against the registry instead of trusting it.
 */

/** The edition facts the transcription's own header prints. */
export type KitabFileMeta = {
  present: boolean;
  titleAr: string | null;
  authorDiedHijri: number | null;
  publisher: string | null;
  year: string | null;
  volumes: number | null;
};

const META_LINE = /^#META#\s*([^\t]+?)\s*::\s*(.*)$/u;

/** Read one metadata line's key and value, or null when the line is not one. */
export function metaEntry(line: string): { key: string; value: string } | null {
  const match = META_LINE.exec(line);
  if (!match || match[1] === undefined) return null;
  return { key: match[1].trim(), value: (match[2] ?? "").trim() };
}

/** Read the header block's entries into the edition facts they name, if any. */
export function readMeta(entries: readonly { key: string; value: string }[]): KitabFileMeta {
  const value = (prefix: string): string | null => {
    const hit = entries.find((e) => e.key.startsWith(prefix));
    const text = hit?.value ?? "";
    return text.length > 0 && text !== "NODATA" && text !== "NOTGIVEN" ? text : null;
  };
  const died = value("011.AuthorDIED");
  const volumes = value("022.BookVOLS");
  return {
    present: entries.length > 0,
    titleAr: value("020.BookTITLE"),
    authorDiedHijri: died !== null && /^\d+$/u.test(died) ? Number(died) : null,
    publisher: value("043.EdPUBLISHER"),
    year: value("045.EdYEAR"),
    volumes: volumes !== null && /^\d+$/u.test(volumes) ? Number(volumes) : null,
  };
}
