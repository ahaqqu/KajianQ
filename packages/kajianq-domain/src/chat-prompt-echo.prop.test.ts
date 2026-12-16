import fc from "fast-check";
import { test } from "@fast-check/vitest";
import { describe, expect } from "vite-plus/test";
import { chatSystemPrompt, chatSystemPrompts, type ChatLanguage } from "./chat-prompts";
import { echoesSystemPrompt } from "./chat-prompt-echo";
import { ruleBodyOf } from "./test-utils/prompt-echo-drafts";

/**
 * The guard's formatting fold, on generated inputs: a rule body's letters and
 * digits are what identify it, so any non-alphanumeric markup or layout inserted
 * between its words leaves the echo detected, and a body with a word removed is
 * a fragment no complete rule body matches.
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
    "non-alphanumeric formatting inserted into a rule body never hides the echo",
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
});
