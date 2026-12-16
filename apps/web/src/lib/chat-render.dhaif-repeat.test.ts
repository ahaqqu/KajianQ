import { describe, expect, it } from "vite-plus/test";
import {
  type AnswerInline,
  MACHINE_TRANSLATION_LABEL,
  renderBodyBlocks,
  type SplitAnswer,
  splitAnswerBlocks,
} from "./chat-render";
import { ulamaDisclaimer } from "../../../../packages/kajianq-domain/src/chat-postprocess";
import { messages } from "./i18n-messages";

/**
 * A trailing paragraph that repeats the canonical dhaif line is still that one
 * canonical line: the peel collapses its whitespace-separated repeats into the
 * card's single copy, so the sentence renders once — never zero — and no
 * paragraph becomes the card just because it opens with a warning marker.
 *
 * The repeat is whitespace-normalised, not byte-identical: CRLF and padded
 * lines collapse too. Two newline-joined ID copies are 187 chars (under
 * `RULE_LINE_MAX` 200) and three are 281 (over it); both collapse because the
 * repeat equals the canonical copy.
 */

/** The product's canonical copies — read from the i18n copy the card renders. */
const WARNING_ID = messages.id.dhaifWarningCard;
const WARNING_EN = messages.en.dhaifWarningCard;
const DISCLAIMER = ulamaDisclaimer("id");
const MT = `[${MACHINE_TRANSLATION_LABEL}]`;
const PROSE = "Surat Al-Ikhlas menegaskan keesaan Allah.";

/** Occurrences of `needle` in a string, so "exactly once" is measurable. */
const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1;

const inlineText = (inlines: readonly AnswerInline[]): string =>
  inlines
    .map((inline) =>
      inline.kind === "citation"
        ? inline.label
        : inline.kind === "text"
          ? inline.text
          : inlineText(inline.children),
    )
    .join("");

/** What `body` actually draws: every block's text, as the card renders it. */
const bodyText = (body: string): string =>
  renderBodyBlocks(body)
    .flatMap((block) =>
      block.kind === "para" ? [inlineText(block.inlines)] : block.items.map(inlineText),
    )
    .join("\n\n");

/**
 * The split's own fields — `body` as prose, the peeled warning, the footer —
 * NOT the page: when `body` still carries a copy the frame-flag card
 * (`AnswerCard.tsx`) can draw the canonical copy again. Page counts live in
 * `AnswerCard.test.ts`.
 */
const splitSurfaces = (split: SplitAnswer): string =>
  [split.body, split.warning ?? "", split.disclaimer ?? ""].join("\n\n");

describe("splitAnswerBlocks — a trailing paragraph that repeats the canonical line (#348)", () => {
  // One paragraph carrying two copies of the canonical line, short enough for
  // `RULE_LINE_MAX`.
  const delivered = (copy: string) => [PROSE, DISCLAIMER, `${copy}\n${copy}`].join("\n\n");

  it("pins the geometry: the two-copy ID paragraph is 187 chars, three copies 281", () => {
    // Characters in the newline-joined canonical ID paragraph — copy length ×
    // copies plus the separators — not the whole answer. 187 is inside
    // `RULE_LINE_MAX` (200); 281 is over it.
    const two = [WARNING_ID, WARNING_ID].join("\n");
    const three = [WARNING_ID, WARNING_ID, WARNING_ID].join("\n");
    expect(WARNING_ID).toHaveLength(93);
    expect(two).toHaveLength(187);
    expect(three).toHaveLength(281);
  });

  it.each([
    ["ID", WARNING_ID],
    ["EN", WARNING_EN],
  ])(
    "peels the delivered tail and leaves the %s sentence on exactly one split surface",
    (_locale, copy) => {
      const split = splitAnswerBlocks(delivered(copy));
      // The card's value is ONE copy — not the paragraph, whose second copy the
      // card would then draw a second time.
      expect(split.warning).toBe(copy);
      expect(split.body).toBe(PROSE);
      expect(split.disclaimer).toBe(DISCLAIMER);
      expect(occurrences(splitSurfaces(split), copy)).toBe(1);
    },
  );

  it("leaves no body block carrying the sentence", () => {
    // The render seam, not just the string: `renderBodyBlocks` must produce no
    // paragraph that draws the canonical sentence, whichever surface wins.
    const split = splitAnswerBlocks(delivered(WARNING_ID));
    expect(occurrences(bodyText(split.body), WARNING_ID)).toBe(0);
    expect(bodyText(split.body)).toBe(PROSE);
  });

  it("collapses a three-copy paragraph to one split-surface copy — exactly once, never zero", () => {
    const split = splitAnswerBlocks(
      [PROSE, [WARNING_ID, WARNING_ID, WARNING_ID].join("\n")].join("\n\n"),
    );
    expect(split.warning).toBe(WARNING_ID);
    expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(1);
  });

  it.each([3, 4, 20])(
    "drops an identical duplicate disclaimer beside a %i-copy repeat (A1)",
    (copies) => {
      // Shape [prose][disclaimer][copy×N][disclaimer]: the walk passes through
      // the repeat to the earlier disclaimer; the footer already renders that
      // exact line, so the duplicate paragraph leaves `body` and the line still
      // renders once — not zero.
      const split = splitAnswerBlocks(
        [
          PROSE,
          DISCLAIMER,
          Array.from({ length: copies }, () => WARNING_ID).join("\n"),
          DISCLAIMER,
        ].join("\n\n"),
      );
      expect(split.warning).toBe(WARNING_ID);
      expect(split.body).toBe(PROSE);
      expect(split.disclaimer).toBe(DISCLAIMER);
      expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(1);
      expect(occurrences(splitSurfaces(split), DISCLAIMER)).toBe(1);
    },
  );

  it("collapses a whitespace-normalised repeat: CRLF and padded lines are the same copy (A3)", () => {
    // The repeat equality is whitespace-normalised, not byte-identical: each
    // line trims before the whole-line comparison, so a CRLF terminator or
    // leading/trailing whitespace still collapses to the card's one copy.
    for (const { text, body } of [
      { text: `${WARNING_ID}\r\n${WARNING_ID}`, body: "" },
      { text: [PROSE, `${WARNING_ID} \n  ${WARNING_ID}`].join("\n\n"), body: PROSE },
    ]) {
      const split = splitAnswerBlocks(text);
      expect(split.warning).toBe(WARNING_ID);
      expect(split.body).toBe(body);
      expect(split.disclaimer).toBeNull();
      expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(1);
    }
  });

  it("drops the repeat when a single canonical line follows it", () => {
    // The walk reads right-to-left, so the later single line sets the card; the
    // earlier repeat paragraph must not survive in `body` beside it.
    const split = splitAnswerBlocks(
      [PROSE, `${WARNING_ID}\n${WARNING_ID}`, WARNING_ID].join("\n\n"),
    );
    expect(split.warning).toBe(WARNING_ID);
    expect(split.body).toBe(PROSE);
    expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(1);
  });

  it("peels the repeat paragraph with the MT label after it (#292's shape, new form)", () => {
    const split = splitAnswerBlocks([PROSE, `${WARNING_ID}\n${WARNING_ID}`, MT].join("\n\n"));
    expect(split.warning).toBe(WARNING_ID);
    expect(split.body).toBe([PROSE, MT].join("\n\n"));
    expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(1);
  });

  it("keeps the disclaimer above the repeat in every position", () => {
    // The disclaimer must still reach its footer, whichever side of the repeat
    // paragraph it sits on; a peel that stops the walk loses it.
    for (const text of [
      [PROSE, DISCLAIMER, `${WARNING_ID}\n${WARNING_ID}`].join("\n\n"),
      [PROSE, `${WARNING_ID}\n${WARNING_ID}`, DISCLAIMER].join("\n\n"),
    ]) {
      const split = splitAnswerBlocks(text);
      expect(split.disclaimer).toBe(DISCLAIMER);
      expect(split.warning).toBe(WARNING_ID);
      expect(split.body).toBe(PROSE);
    }
  });
});

describe("splitAnswerBlocks — the A2 guard on a repeated paragraph (#348)", () => {
  it("keeps a repeated marker-prefixed prose paragraph as prose, whole", () => {
    // The paragraph opens with `[Peringatan]` twice and is short enough to
    // classify, but no line of it is the product's copy — so it is prose, and it
    // must stay byte-for-byte.
    const prose = "[Peringatan] Sebagian ulama menilai riwayat ini lemah.";
    const paragraph = `${prose}\n${prose}`;
    const split = splitAnswerBlocks([PROSE, paragraph, MT].join("\n\n"));
    expect(split.warning).toBeNull();
    expect(split.body).toBe([PROSE, paragraph, MT].join("\n\n"));
    expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(0);
  });

  it("keeps a paragraph that mixes the copy with prose whole — no content is dropped", () => {
    // Not a repeat of the canonical line, so it is not the card's copy: the
    // peel may not eat the prose line to reach the copy (constraint: no body
    // paragraph is dropped unless the card renders that copy).
    const paragraph = `${WARNING_ID}\n[Peringatan] Sebagian ulama menilai riwayat ini lemah.`;
    const split = splitAnswerBlocks([PROSE, paragraph, MT].join("\n\n"));
    expect(split.warning).toBeNull();
    expect(split.body).toBe([PROSE, paragraph, MT].join("\n\n"));
    expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(1); // the prose copy only
  });

  it("does not treat a reworded repeat as the copy", () => {
    const reworded = "[Peringatan] Hadits ini lemah, jangan dijadikan dalil.";
    const paragraph = `${reworded}\n${reworded}`;
    const split = splitAnswerBlocks([PROSE, paragraph].join("\n\n"));
    expect(split.warning).toBeNull();
    expect(split.body).toBe([PROSE, paragraph].join("\n\n"));
  });
});

/**
 * The both-locale case (A2). One copy per card is the invariant: the card's
 * warning value is always one canonical literal, never a repeated paragraph.
 * When the answer carries both locales' copies, the card takes one locale and
 * the other literal stays in `body` exactly as delivered, so both render at
 * least once; the invariant is one copy per card, not one copy in the answer.
 */
describe("splitAnswerBlocks — both locales keep one copy per card (A2)", () => {
  it("cards one locale's single copy and leaves the answer's own repeat in the body", () => {
    const split = splitAnswerBlocks(
      [PROSE, WARNING_ID, WARNING_ID, `${WARNING_EN}\n${WARNING_EN}`].join("\n\n"),
    );
    expect(split.warning).toBe(WARNING_EN); // one copy on the card
    expect(split.body).toBe([PROSE, WARNING_ID, WARNING_ID].join("\n\n"));
    expect(occurrences(splitSurfaces(split), WARNING_EN)).toBe(1);
    expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(2); // as delivered, in body
  });

  it("keeps a paragraph carrying both locales whole, so neither literal is zeroed", () => {
    const paragraph = `${WARNING_ID}\n${WARNING_EN}`;
    const split = splitAnswerBlocks([PROSE, paragraph].join("\n\n"));
    expect(split.warning).toBeNull(); // no literal the card cannot draw is dropped
    expect(split.body).toBe([PROSE, paragraph].join("\n\n"));
    expect(occurrences(splitSurfaces(split), WARNING_ID)).toBe(1);
    expect(occurrences(splitSurfaces(split), WARNING_EN)).toBe(1);
  });
});
