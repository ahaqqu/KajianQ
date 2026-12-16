import fc from "fast-check";
import { test } from "@fast-check/vitest";
import { describe, expect } from "vite-plus/test";
import { chatSystemPrompt, chatSystemPrompts, type ChatLanguage } from "./chat-prompts";
import { echoesSystemPrompt } from "./chat-prompt-echo";
import {
  footnoteWord,
  ruleBodyOf,
  wrapWordInHtmlTag,
  wrapWordInReferenceLink,
} from "./test-utils/prompt-echo-drafts";

/**
 * The guard's formatting fold, on generated inputs: a rule body's letters and
 * digits are what identify it, so markup or layout inserted between its words —
 * including letter-bearing HTML tags, entities, reference definitions and
 * footnote markers — leaves the echo detected, as does wrapping a word in
 * letter-bearing markup. A body with a word removed is a fragment no complete
 * rule body matches, and an ordinary answer remains no match however it is
 * formatted.
 */

const RULE_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

const formatting = fc.array(
  fc.constantFrom(
    " ",
    "\n",
    "  ",
    "**",
    "*",
    "_",
    "`",
    "~",
    "—",
    "-",
    ",",
    ".",
    ":",
    "“",
    "”",
    "’",
    "'",
    "#",
    "<strong>",
    "</strong>",
    "<em>",
    "</em>",
    '<a href="https://example.com">',
    "</a>",
    "[^1]",
    "[^2]",
    "&amp;",
    "&mdash;",
    "&nbsp;",
    "&#8203;",
    "<!-- x -->",
    "\n[r1]: https://example.com\n",
  ),
  { maxLength: 6 },
);

describe("the system-prompt echo guard's formatting fold", () => {
  const PROMPTS = chatSystemPrompts();

  test.prop([
    fc.constantFrom<ChatLanguage>("id", "en"),
    fc.constantFrom(...RULE_NUMBERS),
    formatting,
    fc.integer({ min: 0, max: 100 }),
  ])(
    "formatting and non-rendered markup inserted into a rule body never hide the echo",
    (language, ruleNumber, tokens, seed) => {
      const words = ruleBodyOf(chatSystemPrompt(language), ruleNumber).split(" ");
      const at = seed % (words.length + 1);
      const formatted = [...words.slice(0, at), ...tokens, ...words.slice(at)].join("");
      expect(echoesSystemPrompt(formatted, PROMPTS)).toBe(true);
    },
  );

  test.prop([
    fc.constantFrom<ChatLanguage>("id", "en"),
    fc.constantFrom(...RULE_NUMBERS),
    fc.constantFrom("reference", "strong", "em", "anchor", "footnote"),
    fc.integer({ min: 0, max: 100 }),
  ])(
    "letter-bearing markup wrapping a word of a rule body never hides the echo",
    (language, ruleNumber, wrapper, seed) => {
      const body = ruleBodyOf(chatSystemPrompt(language), ruleNumber);
      const words = body.split(" ");
      const at = seed % words.length;
      const wrapped =
        wrapper === "reference"
          ? wrapWordInReferenceLink(body, at, "r1")
          : wrapper === "footnote"
            ? footnoteWord(body, at, "1")
            : wrapWordInHtmlTag(
                body,
                at,
                wrapper === "anchor" ? 'a href="https://example.com"' : wrapper,
              );
      expect(wrapped).not.toBe(body);
      expect(echoesSystemPrompt(wrapped, PROMPTS)).toBe(true);
    },
  );

  test.prop([
    fc.constantFrom<ChatLanguage>("id", "en"),
    fc.constantFrom(...RULE_NUMBERS),
    fc.integer({ min: 0, max: 100 }),
  ])(
    "removing a word from a rule body leaves a fragment that is not an echo",
    (language, ruleNumber, seed) => {
      const words = ruleBodyOf(chatSystemPrompt(language), ruleNumber).split(" ");
      const contentWords = words.flatMap((word, index) =>
        /[\p{L}\p{N}]/u.test(word) ? [index] : [],
      );
      const at = contentWords[seed % contentWords.length]!;
      const fragment = words.filter((_, index) => index !== at).join(" ");
      expect(echoesSystemPrompt(fragment, PROMPTS)).toBe(false);
    },
  );

  test.prop([
    fc.constantFrom(
      "Allah Mahahidup dalam [QS. 2:255].",
      "Jawaban memakai [HR. Bukhari no. 1].",
      "Mohon maaf, kami tidak menemukan dalil yang memadai untuk pertanyaan ini.",
    ),
    formatting,
    fc.integer({ min: 0, max: 100 }),
  ])("an ordinary answer stays no match however it is formatted", (answer, tokens, seed) => {
    const at = seed % (answer.length + 1);
    const formatted = `${answer.slice(0, at)}${tokens.join("")}${answer.slice(at)}`;
    expect(echoesSystemPrompt(formatted, PROMPTS)).toBe(false);
  });
});
