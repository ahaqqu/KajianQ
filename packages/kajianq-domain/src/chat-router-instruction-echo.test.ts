import { describe, expect, it } from "vite-plus/test";
import { isRouterInstructionEcho } from "./chat-router-instruction-echo";
import {
  ROUTER_ECHO_REASONING,
  ROUTER_ECHO_RULES_SUB_QUERY,
  ROUTER_ECHO_SCHEMA_SUB_QUERY,
} from "./test-utils/router-instruction-echo";

describe("isRouterInstructionEcho", () => {
  it("flags the routing schema and sub-query rules a model echoes from its prompt", () => {
    expect(isRouterInstructionEcho(ROUTER_ECHO_SCHEMA_SUB_QUERY)).toBe(true);
    expect(isRouterInstructionEcho(ROUTER_ECHO_RULES_SUB_QUERY)).toBe(true);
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
    ];
    for (const text of echoes) {
      expect(isRouterInstructionEcho(text), text).toBe(true);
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
    ];
    for (const text of queries) {
      expect(isRouterInstructionEcho(text), text).toBe(false);
    }
  });
});
