import { KitabParseError, type KitabMark } from "./kitab-markdown";

/**
 * The page-bound document model: the marks a transcription lexes into, bound to
 * the printed page that closes each span.
 *
 * The producer of these files appends a page marker after the page it names
 * (OpenITI's Shamela conversion writes a page row's text and then its marker), so
 * a paragraph belongs to the page whose marker follows it, not to the marker
 * above it: the marker *closes* its page. Binding the other way makes every
 * citation one page low and hands each volume's first page to the volume before
 * it, so the direction is the one thing this module exists to get right.
 *
 * A marker closes every span between it and the previous marker: paragraphs,
 * headings and their sections. A span after the last marker has no closing page
 * and is refused — a citation needs a page the reader can turn to.
 */

export type KitabSectionKind = "kitab" | "bab";

/** One heading of the work, with the volume and page its first passage sits on. */
export type KitabSection = {
  /** Position of this heading among the headings that open in the same volume. */
  seq: number;
  kind: KitabSectionKind;
  label: string;
  /** The enclosing kitab heading, or this heading itself when it opens a kitab. */
  kitab: string;
  volume: number;
  page: number;
  line: number;
};

/** One paragraph, bound to the printed page whose closing marker follows it. */
export type KitabPassage = {
  volume: number;
  page: number;
  /** The volume and per-volume ordinal of the section this passage sits under. */
  sectionVolume: number;
  sectionSeq: number;
  kitab: string;
  section: string;
  /** The reading track: the paragraph with the format's markers removed. */
  text: string;
  /** The verbatim source span, kept as ingested and never rewritten. */
  raw: string;
  /** False when the closing marker places the text before volume 1 (volume 0). */
  citable: boolean;
  line: number;
};

type PageRef = { volume: number; page: number };

/** A heading whose first word is `كتاب` opens a book; every other heading is a chapter. */
function sectionKindOf(label: string): KitabSectionKind {
  const firstWord = label.split(/\s+/u)[0] ?? "";
  return firstWord === "كتاب" ? "kitab" : "bab";
}

/**
 * Bind every paragraph to the page whose marker closes it, and every section to
 * the first page its own text sits on.
 */
export function bindKitabMarks(marks: readonly KitabMark[]): {
  sections: KitabSection[];
  passages: KitabPassage[];
} {
  // The closing page of every mark: the next page marker after it (a marker
  // closes itself). Reading it once per mark keeps the direction in one place.
  const closing: (PageRef | null)[] = [];
  let nextPage: PageRef | null = null;
  for (let index = marks.length - 1; index >= 0; index -= 1) {
    const mark = marks[index];
    if (mark === undefined) continue;
    if (mark.kind === "page") nextPage = { volume: mark.volume, page: mark.page };
    closing[index] = nextPage;
  }

  const sections: KitabSection[] = [];
  const passages: KitabPassage[] = [];
  /** The page that closes a section's first passage; null until it has one. */
  const firstBinding: (PageRef | null)[] = [];
  /** The page that closes the heading itself, kept for a section with no text. */
  const headingBinding: (PageRef | null)[] = [];
  const passageSection: number[] = [];
  let section: KitabSection | null = null;
  let sectionIndex = -1;
  let kitab: string | null = null;
  let previous: PageRef | null = null;

  for (let index = 0; index < marks.length; index += 1) {
    const mark = marks[index];
    if (mark === undefined) continue;
    if (mark.kind === "page") {
      if (previous !== null) {
        const forward =
          mark.volume > previous.volume ||
          (mark.volume === previous.volume && mark.page > previous.page);
        if (!forward) {
          throw new KitabParseError(
            "page-order",
            `page marker ${mark.volume}:${mark.page} does not follow ${previous.volume}:${previous.page}`,
            mark.line,
          );
        }
      }
      previous = { volume: mark.volume, page: mark.page };
      continue;
    }

    if (mark.kind === "heading") {
      const kind = sectionKindOf(mark.label);
      if (kind === "kitab") kitab = mark.label;
      section = {
        seq: 0,
        kind,
        label: mark.label,
        kitab: kitab ?? mark.label,
        volume: 0,
        page: 0,
        line: mark.line,
      };
      sections.push(section);
      sectionIndex = sections.length - 1;
      firstBinding.push(null);
      headingBinding.push(closing[index] ?? null);
      continue;
    }

    if (section === null) {
      throw new KitabParseError(
        "unheaded-text",
        "body text appears before the first heading, so it belongs to no bab",
        mark.line,
      );
    }
    const binding = closing[index] ?? null;
    if (binding === null) {
      throw new KitabParseError(
        "unpaged-text",
        "body text has no page marker after it, so its page cannot be known",
        mark.line,
      );
    }
    const first = firstBinding[sectionIndex];
    if (first === null || first === undefined) firstBinding[sectionIndex] = binding;
    passages.push({
      volume: binding.volume,
      page: binding.page,
      sectionVolume: 0,
      sectionSeq: 0,
      kitab: section.kitab,
      section: section.label,
      text: mark.text,
      raw: mark.raw,
      citable: binding.volume >= 1 && binding.page >= 1,
      line: mark.line,
    });
    passageSection.push(sectionIndex);
  }

  // A section's volume comes from its first passage: a heading can be printed at
  // the end of one volume while the text it opens continues in the next, so the
  // marker above the heading names the wrong volume.
  for (let index = 0; index < sections.length; index += 1) {
    const target = sections[index];
    if (target === undefined) continue;
    const binding = firstBinding[index] ?? headingBinding[index] ?? null;
    if (binding === null) continue;
    target.volume = binding.volume;
    target.page = binding.page;
  }
  const perVolumeSeq = new Map<number, number>();
  for (const target of sections) {
    const seq = (perVolumeSeq.get(target.volume) ?? 0) + 1;
    perVolumeSeq.set(target.volume, seq);
    target.seq = seq;
  }
  for (let index = 0; index < passages.length; index += 1) {
    const target = sections[passageSection[index] ?? -1];
    const passage = passages[index];
    if (target === undefined || passage === undefined) continue;
    passage.sectionVolume = target.volume;
    passage.sectionSeq = target.seq;
  }

  return { sections, passages };
}
