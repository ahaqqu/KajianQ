import { describe, expect, it } from "vite-plus/test";
import { readRouterReply, readRouterText } from "./chat-router-output";
import {
  ROUTER_ECHO_REASONING,
  ROUTER_ECHO_SCHEMA_SUB_QUERY,
  routerInstructionEchoReply,
} from "./test-utils/router-instruction-echo";

/**
 * Reading the router LLM's reply. The model's values are free strings, so
 * every assertion here is about what the domain does with a value it did not
 * expect: drop it, keep it, or treat the whole reply as unusable.
 */

const reply = (overrides: Record<string, unknown> = {}) =>
  readRouterReply(
    {
      intent: "ruling",
      category: "fikih",
      ...overrides,
    } as never,
    {},
  );

describe("readRouterText", () => {
  it("reads a full reply into the routing vocabularies", () => {
    // The reply still carries the retired `needsPrinciple`/`principleTags` keys a
    // model trained on the old prompt may send: the reader ignores unknown fields
    // rather than failing the reply, and nothing of them reaches the reading.
    const reading = readRouterText(
      JSON.stringify({
        intent: "analogy",
        category: "fikih",
        madzhab: "syafii",
        grade: "sahih",
        textLayer: "matn",
        needsPrinciple: true,
        principleTags: ["yusr", "rahmah"],
        confidence: 0.82,
        reasoning: "  the question asks why the rule is lenient  ",
        subQueries: [
          { text: "hukum shalat orang sakit", role: "factual" },
          { text: "hadits keringanan dalam ibadah", role: "sanad" },
        ],
      }),
      {},
    );

    expect(reading?.intent).toBe("analogy");
    expect(reading?.category).toBe("fikih");
    expect(reading?.madzhab).toBe("syafii");
    expect(reading?.textLayer).toBe("matn");
    expect(reading).not.toHaveProperty("needsPrinciple");
    expect(reading).not.toHaveProperty("principleTags");
    // Only the corpus-backed dimensions become filters. Madzhab and TextLayer are
    // classifications: the corpus carries no row for their keys, so a filter on
    // one could never match.
    expect(reading?.filters).toEqual({ grade: ["sahih"] });
    expect(reading?.confidence).toBe(0.82);
    expect(reading?.reasoning).toBe("the question asks why the rule is lenient");
    expect(reading?.modelSubQueries).toEqual([
      { text: "hukum shalat orang sakit", role: "factual" },
      { text: "hadits keringanan dalam ibadah", role: "sanad" },
    ]);
    expect(reading?.attributes).toEqual({
      category: "fikih",
      madzhab: "syafii",
      textLayer: "matn",
      grade: ["sahih"],
    });
    expect(reading?.attributes).not.toHaveProperty("needsPrinciple");
    expect(reading?.attributes).not.toHaveProperty("principleTags");
  });

  it("returns undefined when the reply carries no JSON object", () => {
    expect(readRouterText("I could not classify this question.", {})).toBeUndefined();
    expect(readRouterText('{"subQueries": []}', {})).toBeUndefined();
    expect(readRouterText("{ not json }", {})).toBeUndefined();
  });

  it("treats an intent outside the vocabulary as an unusable reply", () => {
    // `intent` is what the Trace shows as *the* classification. An invented
    // value must not be recorded as one — the router falls back instead.
    expect(reply({ intent: "dalil_umum" })).toBeUndefined();
    expect(reply({ intent: "" })).toBeUndefined();
  });
});

describe("readRouterReply narrowing", () => {
  it("drops a subject area outside the vocabulary without losing the classification", () => {
    const reading = reply({ category: "fiqh" });
    expect(reading?.category).toBeUndefined();
    expect(reading?.intent).toBe("ruling");
    expect(reading?.attributes).not.toHaveProperty("category");
  });

  it("drops a confidence that is not a probability, and keeps one that is", () => {
    expect(reply({ confidence: 90 })?.confidence).toBeUndefined();
    expect(reply({ confidence: -0.1 })?.confidence).toBeUndefined();
    expect(reply({ confidence: Number.NaN })?.confidence).toBeUndefined();
    expect(reply({ confidence: 0 })?.confidence).toBe(0);
    expect(reply({ confidence: 1 })?.confidence).toBe(1);
  });

  it("drops a blank rationale and bounds a long one", () => {
    expect(reply({ reasoning: "   " })?.reasoning).toBeUndefined();
    const long = reply({ reasoning: "x".repeat(5000) })?.reasoning ?? "";
    expect(long.length).toBe(600);
  });

  it("drops classification hints outside their vocabularies", () => {
    const reading = reply({ madzhab: "shafi'i", grade: "daif", textLayer: "commentary" });
    expect(reading?.filters).toEqual({});
    expect(reading?.madzhab).toBeUndefined();
    expect(reading?.textLayer).toBeUndefined();
    expect(reading?.attributes).toEqual({ category: "fikih" });
  });

  it("records the Madzhab and TextLayer classifications without making them filters", () => {
    // The ruling keeps the router's classification as trace value; the corpus
    // carries no row for either key, so neither may become a constraint.
    const reading = reply({ madzhab: "syafii", textLayer: "matn" });
    expect(reading?.filters).toEqual({});
    expect(reading?.attributes).toMatchObject({ madzhab: "syafii", textLayer: "matn" });
    expect(reading?.attributes).not.toHaveProperty("grade");
  });

  it("lets the caller's explicit filters win over the model's hints", () => {
    const reading = readRouterReply(
      { intent: "ruling", category: "fikih", grade: "hasan" } as never,
      { grade: ["sahih"] },
    );
    expect(reading?.filters).toEqual({ grade: ["sahih"] });
    expect(reading?.attributes).toMatchObject({ grade: ["sahih"] });
  });

  it("reads a per-chain grade hint into its own filter dimension", () => {
    const reading = reply({ chainGrade: "sahih" });
    expect(reading?.filters).toEqual({ chainGrade: ["sahih"] });
    expect(reading?.attributes).toMatchObject({ chainGrade: ["sahih"] });
    // The flat grade stays absent: a chain hint must not constrain the passage's
    // headline grade, and vice versa.
    expect(reading?.filters).not.toHaveProperty("grade");
  });

  it("drops an out-of-vocabulary chain grade and keeps the reply usable", () => {
    for (const chainGrade of ["daif", "sahihh", "", 3]) {
      const reading = reply({ chainGrade });
      expect(reading?.filters).toEqual({});
      expect(reading?.attributes).not.toHaveProperty("chainGrade");
      expect(reading?.intent).toBe("ruling");
    }
  });

  it("keeps the flat grade and the chain grade as separate dimensions", () => {
    const reading = reply({ grade: "sahih", chainGrade: "dhaif" });
    expect(reading?.filters).toEqual({ grade: ["sahih"], chainGrade: ["dhaif"] });
  });

  it("lets the caller's chain-grade pin win over the model's hint", () => {
    const reading = readRouterReply(
      { intent: "ruling", category: "fikih", chainGrade: "hasan" } as never,
      { chainGrade: ["sahih"] },
    );
    expect(reading?.filters).toEqual({ chainGrade: ["sahih"] });
    expect(reading?.attributes).toMatchObject({ chainGrade: ["sahih"] });
  });

  it("keeps a caller key outside the filter vocabulary for the store mapping to reject", () => {
    // The reader does not silently drop an unknown key: it rides into
    // `filters`, where `filterEntries` raises `FilterNotExpressibleError`
    // before a search runs. Dropping it here would reproduce the silent
    // constraint drop the filter map exists to prevent.
    const reading = readRouterReply(
      { intent: "ruling" } as never,
      {
        madzhab: ["syafii"],
      } as never,
    );
    expect(reading?.filters).toHaveProperty("madzhab", ["syafii"]);
  });

  it("accepts a sub-query written as a plain string", () => {
    // The prompt asks for `{text, role}` objects; a model that answers with
    // bare strings still routed the question, so the text is read, not lost.
    const reading = reply({ subQueries: ["hukum riba", { text: "dalil riba", role: "dalil" }] });
    expect(reading?.modelSubQueries).toEqual([
      { text: "hukum riba" },
      { text: "dalil riba", role: "dalil" },
    ]);
  });

  it("carries no sub-queries when the reply omitted them", () => {
    expect(reply({})?.modelSubQueries).toEqual([]);
  });

  it("drops an instruction-echo sub-query and rationale from the reading", () => {
    const reading = readRouterText(routerInstructionEchoReply(), {});
    expect(reading?.intent).toBe("factual");
    expect(reading?.modelSubQueries).toEqual([]);
    expect(reading?.reasoning).toBeUndefined();
  });

  it("keeps a legitimate sub-query and rationale beside a dropped instruction echo", () => {
    const reading = readRouterText(
      JSON.stringify({
        intent: "factual",
        reasoning: "the question asks about riba",
        subQueries: [
          { text: ROUTER_ECHO_SCHEMA_SUB_QUERY, role: "factual" },
          { text: "hukum riba Al-Baqarah 275", role: "factual" },
        ],
      }),
      {},
    );
    expect(reading?.modelSubQueries).toEqual([
      { text: "hukum riba Al-Baqarah 275", role: "factual" },
    ]);
    expect(reading?.reasoning).toBe("the question asks about riba");
  });

  it("keeps a rationale that does not name the routing prompt's machinery", () => {
    const echoed = reply({ reasoning: ROUTER_ECHO_REASONING });
    expect(echoed?.intent).toBe("ruling");
    expect(echoed?.reasoning).toBeUndefined();
    expect(reply({ reasoning: "the question asks why the rule is lenient" })?.reasoning).toBe(
      "the question asks why the rule is lenient",
    );
  });

  it("keeps a follow-up rule line when the call did not carry the follow-up rule", () => {
    const line =
      "If the question is understandable on its own, ignore the earlier turns and route it from its own words.";
    const raw = JSON.stringify({
      intent: "factual",
      reasoning: line,
      subQueries: [{ text: line }],
    });
    const single = readRouterText(raw, {}, { followUpRuleSent: false });
    expect(single?.reasoning).toBe(line);
    expect(single?.modelSubQueries).toEqual([{ text: line }]);

    const followUp = readRouterText(raw, {}, { followUpRuleSent: true });
    expect(followUp?.reasoning).toBeUndefined();
    expect(followUp?.modelSubQueries).toEqual([]);
  });
});
