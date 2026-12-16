import fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";
import {
  type AnswerInline,
  MACHINE_TRANSLATION_LABEL,
  type SplitAnswer,
  WARNING_MARKERS,
  renderBodyBlocks,
  splitAnswerBlocks,
} from "./chat-render";
import { ulamaDisclaimer } from "../../../../packages/kajianq-domain/src/chat-postprocess";
import { messages } from "./i18n-messages";

/**
 * The render peel's trailing-run shape space, enumerated and asserted.
 *
 * A delivered answer here is a prose prefix followed by a trailing run of
 * paragraphs drawn from the alphabet below. The space is:
 *
 * - every run of length 1–3 over the 28-token alphabet (28 + 28² + 28³ =
 *   22,764 shapes), and
 * - every run of length 4 over the 9-token core (9⁴ = 6,561 shapes),
 *
 * each prefixed by the prose terminator: 29,325 shapes.
 *
 * The alphabet carries both canonical copies, newline- and space-separated,
 * at counts 2, 3 and 20 (4+ is represented by 20; three copies is the first
 * count over `RULE_LINE_MAX`); the whitespace/CRLF variant; the MT label; the
 * disclaimer (single and repeated); non-canonical marker prose (single and
 * repeated); a reworded repeat; a copy mixed with model prose; a copy beside
 * the disclaimer; a paragraph carrying both locales; a long marker paragraph;
 * and a bare marker.
 *
 * The laws, over that same space:
 * - never zero: every canonical literal the shape carries renders at least
 *   once across the page's surfaces (body prose, warning card, footer), with
 *   the frame flag on, in either UI locale;
 * - no shape worsens: a single-locale shape whose copy is the answer's own
 *   rule paragraph — not embedded in the model's prose — renders its carried
 *   copy exactly once, never twice and never zero;
 * - the A2 guard: the card's warning value is a canonical copy or null, never
 *   marker prose, and the prose prefix and every model/marker paragraph stays
 *   byte-identical in the body, counted as whole paragraph units with
 *   multiplicity. The widened-collapse row pins it: widening would card the
 *   marker paragraph, and the peel does not.
 *
 * One copy per card is the invariant: the card carries exactly one copy of the
 * canonical line. A text that carries both locales' copies can keep one locale
 * in `body` beside the card's other locale — the invariant is one copy per
 * card, not one copy in the answer — and both literals still render at least
 * once.
 *
 * Counts here are page counts: the frame-flag card (`AnswerCard.tsx`: the
 * warning is `split.warning ?? (flag ? locale copy : null)`) is one of the
 * surfaces, not only the split fields.
 */

const WARNING_ID = messages.id.dhaifWarningCard;
const WARNING_EN = messages.en.dhaifWarningCard;
const DISCLAIMER = ulamaDisclaimer("id");
const MT = `[${MACHINE_TRANSLATION_LABEL}]`;
const PROSE = "Surat Al-Ikhlas menegaskan keesaan Allah.";
const MARKER_PROSE = "[Peringatan] Sebagian ulama menilai riwayat ini lemah.";
const REWORDED = "[Peringatan] Hadits ini lemah, jangan dijadikan dalil.";
const LONG_MARKER =
  "[Peringatan] Sebagian ulama menilai riwayat ini lemah karena sanadnya terputus, " +
  "sehingga hadits ini tidak dapat dijadikan dalil utama dalam masalah akidah. " +
  "[Warning] Para ulama lain menguatkan riwayat ini melalui jalur yang berbeda, " +
  "dan mereka berbeda pendapat tentang kehujjahannya.";

const repeat = (text: string, times: number, separator = "\n"): string =>
  Array.from({ length: times }, () => text).join(separator);

type Token = {
  readonly name: string;
  readonly text: string;
  /** A paragraph the peel may not rewrite or drop: prose the model or a rule wrote. */
  readonly whole?: boolean;
};

const TOKENS: readonly Token[] = [
  { name: "prose", text: PROSE, whole: true },
  { name: "ID copy", text: WARNING_ID },
  { name: "EN copy", text: WARNING_EN },
  { name: "ID ×2", text: repeat(WARNING_ID, 2) },
  { name: "ID ×3", text: repeat(WARNING_ID, 3) },
  { name: "ID ×20", text: repeat(WARNING_ID, 20) },
  { name: "EN ×2", text: repeat(WARNING_EN, 2) },
  { name: "EN ×3", text: repeat(WARNING_EN, 3) },
  { name: "EN ×20", text: repeat(WARNING_EN, 20) },
  { name: "ID ×2 space", text: repeat(WARNING_ID, 2, " ") },
  { name: "ID ×3 space", text: repeat(WARNING_ID, 3, " ") },
  { name: "ID ×20 space", text: repeat(WARNING_ID, 20, " ") },
  { name: "EN ×2 space", text: repeat(WARNING_EN, 2, " ") },
  { name: "EN ×3 space", text: repeat(WARNING_EN, 3, " ") },
  { name: "EN ×20 space", text: repeat(WARNING_EN, 20, " ") },
  { name: "ID CRLF ×2", text: `${WARNING_ID}\r\n${WARNING_ID}` },
  { name: "ID whitespace ×2", text: `${WARNING_ID} \n  ${WARNING_ID}` },
  { name: "MT label", text: MT, whole: true },
  { name: "disclaimer", text: DISCLAIMER },
  { name: "disclaimer ×2", text: repeat(DISCLAIMER, 2) },
  { name: "marker prose", text: MARKER_PROSE, whole: true },
  { name: "marker prose ×2", text: repeat(MARKER_PROSE, 2), whole: true },
  { name: "reworded repeat", text: repeat(REWORDED, 2), whole: true },
  {
    name: "mixed copy+prose",
    text: `${WARNING_ID} Sebagian ulama menilai riwayat ini lemah.`,
    whole: true,
  },
  { name: "mixed copy+disclaimer", text: `${WARNING_ID} ${DISCLAIMER}` },
  { name: "both locales", text: `${WARNING_ID}\n${WARNING_EN}`, whole: true },
  { name: "long marker", text: LONG_MARKER, whole: true },
  { name: "bare marker", text: "Peringatan tanpa kurung sama sekali.", whole: true },
];

const CORE_NAMES = [
  "prose",
  "ID copy",
  "EN copy",
  "ID ×3",
  "MT label",
  "disclaimer",
  "marker prose",
  "mixed copy+prose",
  "both locales",
] as const;

const CORE = CORE_NAMES.map((name) => {
  const token = TOKENS.find((candidate) => candidate.name === name);
  if (token === undefined) throw new Error(`no token named ${name}`);
  return token;
});

const runs = (tokens: readonly Token[], length: number): Token[][] =>
  length === 0
    ? [[]]
    : runs(tokens, length - 1).flatMap((rest) => tokens.map((token) => [token, ...rest]));

const SHAPES: readonly (readonly Token[])[] = [
  ...runs(TOKENS, 1),
  ...runs(TOKENS, 2),
  ...runs(TOKENS, 3),
  ...runs(CORE, 4),
];

const nameOf = (run: readonly Token[]): string =>
  `prose + [${run.map((token) => token.name).join(", ")}]`;

const textOf = (run: readonly Token[]): string =>
  [PROSE, ...run.map((token) => token.text)].join("\n\n");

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

/** The page's draw for a carried copy: body prose, the card (flag on), and the footer. */
const pageText = (split: SplitAnswer, locale: "id" | "en"): string =>
  [
    bodyText(split.body),
    split.warning ?? (locale === "id" ? WARNING_ID : WARNING_EN),
    split.disclaimer ?? "",
  ].join("\n\n");

/** The collapse widened to "any marker-opening paragraph is the card's copy" — the mutation the A2 guard rejects. */
const widenedCollapse = (paragraph: string): string | null =>
  WARNING_MARKERS.some((marker) => paragraph.startsWith(marker)) ? paragraph.trim() : null;

describe("splitAnswerBlocks — the trailing-run shape space", () => {
  it("enumerates its stated 29,325 shapes", () => {
    expect(SHAPES).toHaveLength(29_325);
    expect(TOKENS).toHaveLength(28);
    expect(CORE).toHaveLength(9);
  });

  it("renders every carried canonical literal at least once over the space, in both UI locales", () => {
    const failures: string[] = [];
    for (const run of SHAPES) {
      const text = textOf(run);
      const split = splitAnswerBlocks(text);
      for (const copy of [WARNING_ID, WARNING_EN]) {
        if (!text.includes(copy)) continue;
        for (const locale of ["id", "en"] as const) {
          if (occurrences(pageText(split, locale), copy) === 0) {
            failures.push(`${nameOf(run)} [${locale}] lost ${copy === WARNING_ID ? "ID" : "EN"}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("worsens no single-locale rule shape: the carried copy renders exactly once", () => {
    const failures: string[] = [];
    for (const run of SHAPES) {
      const text = textOf(run);
      const idCount = occurrences(text, WARNING_ID);
      const enCount = occurrences(text, WARNING_EN);
      const singleLocale = idCount > 0 !== enCount > 0;
      const modelProseCarriesCopy = run.some((token) => token.name === "mixed copy+prose");
      if (!singleLocale || modelProseCarriesCopy) continue;
      const split = splitAnswerBlocks(text);
      for (const locale of ["id", "en"] as const) {
        const drawn = pageText(split, locale);
        if (idCount > 0 && occurrences(drawn, WARNING_ID) !== 1) {
          failures.push(
            `${nameOf(run)} [${locale}] rendered ID ${occurrences(drawn, WARNING_ID)}×`,
          );
        }
        if (enCount > 0 && occurrences(drawn, WARNING_EN) !== 1) {
          failures.push(
            `${nameOf(run)} [${locale}] rendered EN ${occurrences(drawn, WARNING_EN)}×`,
          );
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps the card's value canonical and every model/marker paragraph whole (A2)", () => {
    const failures: string[] = [];
    for (const run of SHAPES) {
      const split = splitAnswerBlocks(textOf(run));
      if (split.warning !== null && split.warning !== WARNING_ID && split.warning !== WARNING_EN) {
        failures.push(`${nameOf(run)} carded ${JSON.stringify(split.warning)}`);
      }
      const expected = [
        PROSE,
        ...run.filter((token) => token.whole === true).map((token) => token.text),
      ];
      const rendered = bodyText(split.body).split("\n\n");
      for (const paragraph of new Set(expected)) {
        const want = expected.filter((unit) => unit === paragraph).length;
        const got = rendered.filter((unit) => unit === paragraph).length;
        if (got !== want) {
          failures.push(`${nameOf(run)} rendered ${got} of ${want} × ${JSON.stringify(paragraph)}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps a non-canonical marker paragraph prose even though a widened collapse would card it", () => {
    for (const paragraph of [
      MARKER_PROSE,
      repeat(MARKER_PROSE, 2),
      repeat(REWORDED, 2),
      `${WARNING_ID} Sebagian ulama menilai riwayat ini lemah.`,
      LONG_MARKER,
    ]) {
      // The widened collapse accepts what the canonical-copy authority rejects.
      expect(widenedCollapse(paragraph), paragraph).toBe(paragraph);
      const split = splitAnswerBlocks([PROSE, paragraph, MT].join("\n\n"));
      expect(split.warning, paragraph).toBeNull();
      expect(split.body, paragraph).toBe([PROSE, paragraph, MT].join("\n\n"));
    }
  });

  it("keeps every carried literal and the canonical card for generated runs beyond the space", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(...TOKENS.map((token) => token.text)), {
          minLength: 1,
          maxLength: 5,
        }),
        (paragraphs) => {
          const text = [PROSE, ...paragraphs].join("\n\n");
          const split = splitAnswerBlocks(text);
          for (const copy of [WARNING_ID, WARNING_EN]) {
            if (!text.includes(copy)) continue;
            for (const locale of ["id", "en"] as const) {
              expect(occurrences(pageText(split, locale), copy)).toBeGreaterThanOrEqual(1);
            }
          }
          expect(
            split.warning === null || split.warning === WARNING_ID || split.warning === WARNING_EN,
          ).toBe(true);
        },
      ),
      { numRuns: 200 },
    );
  });
});
