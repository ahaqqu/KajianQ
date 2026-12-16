import fc from "fast-check";
import { test } from "@fast-check/vitest";
import { describe, expect } from "vite-plus/test";
import { isRouterInstructionEcho } from "./chat-router-instruction-echo";
import { ROUTER_FOLLOW_UP_RULE, ROUTER_SYSTEM_PROMPT } from "./chat-router-prompt";

/**
 * The router echo guard's formatting fold, on generated inputs: a prompt line or
 * machinery marker is identified by its letters and digits, so separators,
 * zero-width/format characters and case inserted into it leave the echo
 * detected, while an ordinary retrieval question stays no match however it is
 * formatted.
 */

const FORMATTING = fc.array(
  fc.constantFrom(
    " ",
    "\n",
    "\t",
    "  ",
    ".",
    ",",
    ":",
    ";",
    "_",
    "-",
    "/",
    "|",
    "·",
    "**",
    "\u00a0",
    "\u200b",
    "\u200c",
    "\u200d",
    "\u2060",
    "\ufeff",
  ),
  { maxLength: 6 },
);

const PROMPT_LINES = `${ROUTER_SYSTEM_PROMPT}\n${ROUTER_FOLLOW_UP_RULE}`
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line !== "");

describe("the router instruction-echo guard's formatting fold", () => {
  test.prop([fc.constantFrom(...PROMPT_LINES), FORMATTING, fc.integer({ min: 0, max: 200 })])(
    "formatting inserted into a routing prompt line never hides the echo",
    (line, tokens, seed) => {
      const at = seed % (line.length + 1);
      const formatted = `${line.slice(0, at)}${tokens.join("")}${line.slice(at)}`;
      expect(isRouterInstructionEcho(formatted)).toBe(true);
    },
  );

  test.prop([
    fc.constantFrom("subQueries", "JSON", "chainGrade", "textLayer", "SYSTEM PROMPT"),
    FORMATTING,
    fc.integer({ min: 0, max: 200 }),
  ])("formatting inserted into a machinery marker never hides the echo", (marker, tokens, seed) => {
    const at = seed % (marker.length + 1);
    const formatted = `${marker.slice(0, at)}${tokens.join("")}${marker.slice(at)}`.toUpperCase();
    expect(isRouterInstructionEcho(formatted)).toBe(true);
  });

  test.prop([
    fc.constantFrom(
      "hukum riba Al-Baqarah 275",
      "intent and reasoning of the ruling on riba",
      "confidence and reasoning in the chain",
    ),
    FORMATTING,
    fc.integer({ min: 0, max: 200 }),
  ])(
    "an ordinary retrieval question stays no match however it is formatted",
    (question, tokens, seed) => {
      const at = seed % (question.length + 1);
      const formatted = `${question.slice(0, at)}${tokens.join("")}${question.slice(at)}`;
      expect(isRouterInstructionEcho(formatted)).toBe(false);
    },
  );
});
