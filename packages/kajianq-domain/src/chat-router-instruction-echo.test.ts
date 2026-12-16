import { describe, expect, it } from "vite-plus/test";
import { isRouterInstructionEcho } from "./chat-router-instruction-echo";
import { ROUTER_FOLLOW_UP_RULE, ROUTER_SYSTEM_PROMPT } from "./chat-router-prompt";
import {
  ROUTER_ECHO_PROMPT_LINE_SUB_QUERY,
  ROUTER_ECHO_REASONING,
  ROUTER_ECHO_RULES_SUB_QUERY,
  ROUTER_ECHO_SCHEMA_SUB_QUERY,
} from "./test-utils/router-instruction-echo";

describe("isRouterInstructionEcho", () => {
  it("flags the routing schema and sub-query rules a model echoes from its prompt", () => {
    expect(isRouterInstructionEcho(ROUTER_ECHO_SCHEMA_SUB_QUERY)).toBe(true);
    expect(isRouterInstructionEcho(ROUTER_ECHO_RULES_SUB_QUERY)).toBe(true);
    expect(isRouterInstructionEcho(ROUTER_ECHO_PROMPT_LINE_SUB_QUERY)).toBe(true);
    expect(isRouterInstructionEcho(ROUTER_ECHO_REASONING)).toBe(true);
  });

  it("flags the prompt's machinery in its English, normalized and rule-shaped forms", () => {
    const echoes = [
      "JSON schema for the routing reply",
      "rules for subQueries: one factual, one dalil, one sanad",
      "reply with ONLY a JSON object, no prose outside the JSON",
      "fields chainGrade and textLayer with confidence",
      "skema objek routing dengan intent dan category",
      "instruksi sistem: balas hanya satu objek",
      "ＪＳＯＮ intent category",
      "SYSTEM PROMPT",
      "selalu factual untuk dalil fikih dan sanad hadith",
      'one "dalil" when category is fikih; one "sanad" when category is hadith',
      "intent category confidence",
      '"grade": "mutawatir|sahih|hasan|dhaif"',
      "sub\u200bQueries",
      "sub.queries",
      "J S O N",
      "ｓｕｂＱｕｅｒｉｅｓ",
      "S Y S T E M  P R O M P T",
    ];
    for (const text of echoes) {
      expect(isRouterInstructionEcho(text), text).toBe(true);
    }
  });

  it("flags every instruction line and rule clause of the routing prompt", () => {
    const lines = `${ROUTER_SYSTEM_PROMPT}\n${ROUTER_FOLLOW_UP_RULE}`
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(isRouterInstructionEcho(line), line).toBe(true);
    }
    const rule = lines.find((line) => line.startsWith("always one"));
    expect(rule).toBeDefined();
    for (const arm of (rule ?? "")
      .split(";")
      .map((part) => part.trim())
      .filter((part) => part !== "")) {
      expect(isRouterInstructionEcho(arm), arm).toBe(true);
    }
  });

  it("applies the follow-up rule only when the call carried it", () => {
    const lines = ROUTER_FOLLOW_UP_RULE.split("\n").filter((line) => line.trim() !== "");
    for (const line of lines) {
      expect(isRouterInstructionEcho(line, { followUpRuleSent: true }), line).toBe(true);
    }
    // The sub-query rule line also names `subQuery`, which the base prompt's
    // schema marker catches independently of the follow-up rule's units.
    for (const line of lines.filter((line) => !line.toLowerCase().includes("subquery"))) {
      expect(isRouterInstructionEcho(line, { followUpRuleSent: false }), line).toBe(false);
    }
  });

  it("keeps retrieval-shaped sub-queries over the corpus's own vocabulary", () => {
    const queries = [
      "hukum riba Al-Baqarah 275",
      "hukum riba dalam muamalah",
      "keringanan shalat bagi orang sakit",
      "hadits tentang keringanan shalat",
      "dalil Al-Quran tentang: riba",
      "sanad dan derajat hadis tentang: riba",
      "QS. 2:255",
      "tafsir Al-Baqarah 275",
      "madzhab syafii tentang hadis grade sahih",
      "skema penciptaan alam",
      "what is the reasoning behind the ruling on riba?",
      "what category of hadith is this?",
      "confidence in the unseen",
      "intent of fasting in Islam",
      "intent and reasoning of the ruling on riba",
      "confidence and reasoning in the chain",
      "category and reasoning behind the hadith grade",
      "hadis dengan grade sahih hasan dhaif",
      "grade mutawatir sahih hasan dhaif",
      "what's the grade mutawatir sahih hasan dhaif",
      "Apa dalilnya?",
      "Jelaskan hadits itu",
      "resolve the reference in this verse",
      "resolve the reference of the pronoun in Al-Baqarah 275",
    ];
    for (const text of queries) {
      expect(isRouterInstructionEcho(text), text).toBe(false);
    }
  });
});
