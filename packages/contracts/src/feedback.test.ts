import { fc, test as fcTest } from "@fast-check/vitest";
import { describe, expect, it } from "vite-plus/test";
import * as v from "valibot";
import {
  FEEDBACK_ANCHOR_STRING_MAX_LENGTH,
  FEEDBACK_CARRIER_MAX_LENGTH,
  FeedbackAnchorSchema,
  FeedbackCategorySchema,
  FeedbackFlagShape,
  FeedbackRequestSchema,
  FeedbackThumbShape,
  type FeedbackRequest,
} from "./feedback";
import { AdminFeedbackItemSchema } from "./admin-feedback";
import { isWithinCodePointCap } from "./code-points";
import { isStorableText } from "./chat";

/**
 * Feedback contracts. These are trap tests: the anchor taxonomy only
 * protects trust if malformed shapes fail LOUDLY here — a category anchored
 * to the wrong element class, a payload that is neither thumb nor flag (or
 * both), an oversized free-text — every one must be a parse failure, never a
 * stored row.
 */

function base(overrides: Partial<FeedbackRequest> = {}): FeedbackRequest {
  return {
    messageId: "0b8fe2a5-6b1a-4d0e-9a7c-1f2e3d4c5b6a",
    rating: "up",
    ...overrides,
  } as FeedbackRequest;
}

describe("FeedbackRequestSchema", () => {
  it("accepts an anonymous thumb with no anchor", () => {
    const parsed = v.parse(FeedbackRequestSchema, base());
    expect(parsed.rating).toBe("up");
    expect(parsed.anchor).toBeUndefined();
  });

  it("accepts each anchored flag shape with its paired category", () => {
    const pairs = [
      { type: "chunk", category: "irrelevant_chunk", id: "chunk-1" },
      { type: "citation", category: "wrong_citation", id: "QS. 2:255", carrier: "chunk-1" },
      {
        type: "translation",
        category: "bad_translation",
        id: "QS. 2:255",
        carrier: "chunk-1",
      },
      { type: "grade", category: "questionable_grade", id: "HR. Malik no. 18", carrier: "chunk-3" },
      {
        type: "chain",
        category: "questionable_grade",
        id: "HR. Malik no. 18",
        carrier: "chunk-3",
        chainIndex: 1,
        grade: "grade-a",
        grader: "grader-a",
      },
    ] as const;
    for (const anchor of pairs) {
      const parsed = v.parse(FeedbackRequestSchema, base({ rating: undefined, anchor }));
      expect(parsed.anchor).toEqual(anchor);
    }
    expect(v.is(FeedbackAnchorSchema, { ...pairs[0] })).toBe(true);
  });

  it("accepts optional free text on both shapes", () => {
    expect(() => v.parse(FeedbackRequestSchema, base({ freeText: "salah kutip" }))).not.toThrow();
    expect(() =>
      v.parse(
        FeedbackRequestSchema,
        base({
          rating: undefined,
          anchor: { type: "chunk", category: "irrelevant_chunk", id: "chunk-1" },
          freeText: "panel kedua salah",
        }),
      ),
    ).not.toThrow();
    // Free text alone is neither a thumb nor a flag — still rejected.
    expect(v.is(FeedbackRequestSchema, base({ rating: undefined, freeText: "x" }))).toBe(false);
  });

  // -- Traps -------------------------------------------------------------

  it("rejects a payload that is neither a thumb nor a flag", () => {
    const empty = base({ rating: undefined });
    expect(v.is(FeedbackRequestSchema, empty)).toBe(false);
  });

  it("rejects a payload that carries both a thumb and an anchor", () => {
    const both = base({
      anchor: { type: "chunk", category: "irrelevant_chunk", id: "chunk-1" },
    });
    expect(v.is(FeedbackRequestSchema, both)).toBe(false);
  });

  it("structurally forbids the sibling key in each shape", () => {
    // The one-shape invariant is carried by the union's shapes, not a
    // cross-field check, so each shape's own members prove the rule: the
    // thumb shape's anchor slot and the flag shape's rating slot are
    // optional-never — present keys fail, absent keys pass.
    expect(
      v.is(FeedbackThumbShape, {
        messageId: "0b8fe2a5-6b1a-4d0e-9a7c-1f2e3d4c5b6a",
        rating: "up",
        anchor: { type: "chunk", category: "irrelevant_chunk", id: "chunk-1" },
      }),
    ).toBe(false);
    expect(
      v.is(FeedbackFlagShape, {
        messageId: "0b8fe2a5-6b1a-4d0e-9a7c-1f2e3d4c5b6a",
        rating: "up",
        anchor: { type: "chunk", category: "irrelevant_chunk", id: "chunk-1" },
      }),
    ).toBe(false);
  });

  it("pairs the bad-translation category with the translation anchor only", () => {
    expect(
      v.is(FeedbackAnchorSchema, {
        type: "translation",
        category: "bad_translation",
        id: "QS. 2:255",
        carrier: "chunk-1",
      }),
    ).toBe(true);
    // The new reason names a translation, never a citation or a grade.
    for (const type of ["citation", "grade"] as const) {
      expect(
        v.is(FeedbackAnchorSchema, {
          type,
          category: "bad_translation",
          id: "QS. 2:255",
          carrier: "chunk-1",
        }),
      ).toBe(false);
    }
    // And the translation anchor refuses any other category.
    expect(
      v.is(FeedbackAnchorSchema, {
        type: "translation",
        category: "wrong_citation",
        id: "QS. 2:255",
        carrier: "chunk-1",
      }),
    ).toBe(false);
  });

  it("keeps the retired machine-translation category readable but off the write anchor", () => {
    // The admin queue parses stored rows through the category picklist and the
    // item shape; a row stored under the retired category must keep parsing.
    expect(v.is(FeedbackCategorySchema, "bad_machine_translation")).toBe(true);
    expect(
      v.is(AdminFeedbackItemSchema, {
        id: "fb-1",
        createdAt: 1_700_000_000_000,
        status: "pending",
        rating: "down",
        category: "bad_machine_translation",
        anchorType: "translation",
        anchorId: "QS. 2:255#carrier:chunk-1",
        freeText: null,
        reviewedAt: null,
        reviewReason: null,
        messageId: "0b8fe2a5-6b1a-4d0e-9a7c-1f2e3d4c5b6a",
        traceId: "11111111-1111-4111-8111-111111111111",
        question: "Apa itu ayat kursi?",
        answer: "Allah Mahahidup [QS. 2:255].",
      }),
    ).toBe(true);
    // No new flag can carry the retired category: its translation anchor is
    // paired with bad_translation.
    expect(
      v.is(FeedbackAnchorSchema, {
        type: "translation",
        category: "bad_machine_translation",
        id: "QS. 2:255",
        carrier: "chunk-1",
      }),
    ).toBe(false);
  });

  it("rejects a category anchored to the wrong element class", () => {
    // "irrelevant_chunk" belongs to chunk anchors only; a grade badge cannot
    // carry it.
    expect(
      v.is(FeedbackAnchorSchema, { type: "grade", category: "irrelevant_chunk", id: "x" }),
    ).toBe(false);
    // A chunk anchor cannot claim a citation complaint either.
    expect(
      v.is(FeedbackAnchorSchema, { type: "chunk", category: "wrong_citation", id: "chunk-1" }),
    ).toBe(false);
    // A chain row's flag is a grade complaint, never a citation one.
    expect(
      v.is(FeedbackAnchorSchema, {
        type: "chain",
        category: "wrong_citation",
        id: "QS. 2:255",
        chainIndex: 0,
      }),
    ).toBe(false);
  });

  it("requires a chain anchor to name its row position", () => {
    const baseChain = {
      type: "chain",
      category: "questionable_grade",
      id: "QS. 2:255",
      carrier: "chunk-1",
    };
    expect(v.is(FeedbackAnchorSchema, baseChain)).toBe(false);
    expect(v.is(FeedbackAnchorSchema, { ...baseChain, chainIndex: -1 })).toBe(false);
    expect(v.is(FeedbackAnchorSchema, { ...baseChain, chainIndex: 1.5 })).toBe(false);
    expect(v.is(FeedbackAnchorSchema, { ...baseChain, chainIndex: 0 })).toBe(true);
  });

  it("requires every citation-family anchor to name the carrier of its row", () => {
    // A label does not name a row: one address printed by two works is two rows
    // with the same label, so a flag that carries only the label cannot say which
    // passage the reader reported and is refused at the contract.
    const shapes = [
      { type: "citation", category: "wrong_citation", id: "QS. 2:255" },
      { type: "translation", category: "bad_translation", id: "QS. 2:255" },
      { type: "grade", category: "questionable_grade", id: "QS. 2:255" },
      { type: "chain", category: "questionable_grade", id: "QS. 2:255", chainIndex: 0 },
    ] as const;
    for (const anchor of shapes) {
      expect(v.is(FeedbackAnchorSchema, anchor), anchor.type).toBe(false);
      expect(v.is(FeedbackAnchorSchema, { ...anchor, carrier: "" }), anchor.type).toBe(false);
      expect(v.is(FeedbackAnchorSchema, { ...anchor, carrier: "chunk-1" }), anchor.type).toBe(true);
    }
    // The chunk anchor needs no carrier: its id IS the chunk.
    expect(
      v.is(FeedbackAnchorSchema, { type: "chunk", category: "irrelevant_chunk", id: "c1" }),
    ).toBe(true);
  });

  it("rejects unknown anchor types and unknown categories", () => {
    expect(
      v.is(FeedbackAnchorSchema, { type: "answer", category: "wrong_citation", id: "x" }),
    ).toBe(false);
    expect(v.is(FeedbackAnchorSchema, { type: "chunk", category: "spam", id: "chunk-1" })).toBe(
      false,
    );
  });

  it("rejects an anchor with an empty id", () => {
    expect(
      v.is(
        FeedbackRequestSchema,
        base({
          rating: undefined,
          anchor: { type: "chunk", category: "irrelevant_chunk", id: "" },
        }),
      ),
    ).toBe(false);
  });

  it("bounds every anchor string at its published ceiling", () => {
    // The shared pipe serves every variant's `id` and the chain row's own grade
    // and grader; the carrier has its own tighter pipe. The last accepted and
    // first refused values are the same here and in the published schema.
    const atCeiling = "a".repeat(FEEDBACK_ANCHOR_STRING_MAX_LENGTH);
    const overCeiling = `${atCeiling}a`;
    const carrierAtCeiling = "a".repeat(FEEDBACK_CARRIER_MAX_LENGTH);
    const carrierOverCeiling = `${carrierAtCeiling}a`;
    const variants = [
      { type: "chunk", category: "irrelevant_chunk" },
      { type: "citation", category: "wrong_citation", carrier: carrierAtCeiling },
      { type: "translation", category: "bad_translation", carrier: carrierAtCeiling },
      { type: "grade", category: "questionable_grade", carrier: carrierAtCeiling },
    ] as const;
    for (const variant of variants) {
      expect(v.is(FeedbackAnchorSchema, { ...variant, id: atCeiling }), variant.type).toBe(true);
      expect(v.is(FeedbackAnchorSchema, { ...variant, id: overCeiling }), variant.type).toBe(false);
    }
    const citation = { type: "citation", category: "wrong_citation", id: "QS. 2:255" } as const;
    expect(v.is(FeedbackAnchorSchema, { ...citation, carrier: carrierAtCeiling })).toBe(true);
    expect(v.is(FeedbackAnchorSchema, { ...citation, carrier: carrierOverCeiling })).toBe(false);
    const chain = {
      type: "chain",
      category: "questionable_grade",
      id: atCeiling,
      carrier: carrierAtCeiling,
      chainIndex: 0,
      grade: atCeiling,
      grader: atCeiling,
    } as const;
    expect(v.is(FeedbackAnchorSchema, chain)).toBe(true);
    expect(v.is(FeedbackAnchorSchema, { ...chain, id: overCeiling })).toBe(false);
    expect(v.is(FeedbackAnchorSchema, { ...chain, carrier: carrierOverCeiling })).toBe(false);
    expect(v.is(FeedbackAnchorSchema, { ...chain, grade: overCeiling })).toBe(false);
    expect(v.is(FeedbackAnchorSchema, { ...chain, grader: overCeiling })).toBe(false);
  });

  it("counts the anchor ceiling in code points, the published maxLength's unit", () => {
    // An astral character is one code point but two UTF-16 units, so 200 of
    // them fill the 200-code-point ceiling with 400 units — the published
    // maxLength admits exactly this string. The 201st code point is refused,
    // which is again exactly where the published bound draws the line.
    const atCeiling = "😀".repeat(FEEDBACK_ANCHOR_STRING_MAX_LENGTH);
    expect(atCeiling).toHaveLength(FEEDBACK_ANCHOR_STRING_MAX_LENGTH * 2);
    expect(Array.from(atCeiling)).toHaveLength(FEEDBACK_ANCHOR_STRING_MAX_LENGTH);
    const anchor = (id: string) => ({ type: "chunk", category: "irrelevant_chunk", id });
    expect(v.is(FeedbackAnchorSchema, anchor(atCeiling))).toBe(true);
    const over = `${atCeiling}😀`;
    expect(over).toHaveLength(FEEDBACK_ANCHOR_STRING_MAX_LENGTH * 2 + 2);
    expect(Array.from(over)).toHaveLength(FEEDBACK_ANCHOR_STRING_MAX_LENGTH + 1);
    expect(v.is(FeedbackAnchorSchema, anchor(over))).toBe(false);
  });

  it("counts the free-text cap in code points, the published maxLength's unit", () => {
    // The same rule on the other bounded feedback string: 2,000 astral
    // characters are 2,000 code points (4,000 units), so the published
    // maxLength admits them and the parse must too; the 2,001st is refused.
    const atCeiling = "😀".repeat(2000);
    expect(atCeiling).toHaveLength(4000);
    expect(Array.from(atCeiling)).toHaveLength(2000);
    expect(v.is(FeedbackRequestSchema, base({ freeText: atCeiling }))).toBe(true);
    expect(v.is(FeedbackRequestSchema, base({ freeText: `${atCeiling}😀` }))).toBe(false);
  });

  it("rejects a non-uuid messageId", () => {
    expect(v.is(FeedbackRequestSchema, base({ messageId: "msg1" }))).toBe(false);
  });

  it("rejects free text beyond the cap", () => {
    const long = "a".repeat(2001);
    expect(v.is(FeedbackRequestSchema, base({ freeText: long }))).toBe(false);
  });
});

/**
 * The free-text field's storability rule: `free_text` is a Postgres `text`
 * column, so the contract refuses the payloads no `text` value can hold —
 * U+0000 and an unpaired surrogate — before the route, auth and the store. The
 * rule is the chat message's `STORABLE_TEXT_PATTERN`, reused rather than
 * restated, so the two fields cannot drift apart.
 *
 * Storability, not "is a control", is the line: a control the store can hold
 * stays accepted free text.
 */
describe("FeedbackRequestSchema free text storability (#510)", () => {
  const MESSAGE_ID = "0b8fe2a5-6b1a-4d0e-9a7c-1f2e3d4c5b6a";
  const thumb = (freeText: unknown) => ({ messageId: MESSAGE_ID, rating: "up", freeText });
  const flag = (freeText: unknown) => ({
    messageId: MESSAGE_ID,
    anchor: { type: "chunk", category: "irrelevant_chunk", id: "chunk-1" },
    freeText,
  });
  const accepts = (freeText: unknown) =>
    v.safeParse(FeedbackRequestSchema, thumb(freeText)).success &&
    v.safeParse(FeedbackRequestSchema, flag(freeText)).success;

  it("rejects U+0000 on both shapes, anywhere in the free text", () => {
    for (const freeText of ["\u0000", "\u0000riba", "riba\u0000", "a\u0000b"]) {
      expect(v.safeParse(FeedbackRequestSchema, thumb(freeText)).success).toBe(false);
      expect(v.safeParse(FeedbackRequestSchema, flag(freeText)).success).toBe(false);
    }
  });

  it("rejects an unpaired surrogate on both shapes", () => {
    for (const freeText of ["\ud800", "ri\ud800ba", "riba\ud800", "\udc00", "riba\udc00"]) {
      expect(v.safeParse(FeedbackRequestSchema, thumb(freeText)).success).toBe(false);
      expect(v.safeParse(FeedbackRequestSchema, flag(freeText)).success).toBe(false);
    }
  });

  it("still accepts a well-formed surrogate pair (an emoji is free text)", () => {
    for (const freeText of ["😀", "\ud83d\ude00", "tidak relevan 😀"]) {
      expect(accepts(freeText)).toBe(true);
    }
  });

  it("still accepts the control characters the store can hold, and empty text", () => {
    for (const freeText of ["", "\u0001\u0007", "\u007f", "\u200b", "   ", "؟!؟"]) {
      expect(accepts(freeText)).toBe(true);
    }
  });

  it("keeps the free-text cap on both shapes", () => {
    expect(accepts("a".repeat(2000))).toBe(true);
    expect(accepts("a".repeat(2001))).toBe(false);
  });

  /**
   * Raw UTF-16 code units, so unpaired surrogates and U+0000 are in the input
   * space rather than a hand-picked list, plus texts straddling the cap.
   */
  const codeUnitsArb = fc
    .array(fc.integer({ min: 0, max: 0xffff }), { maxLength: 24 })
    .map((units) => String.fromCharCode(...units));

  const lengthArb = fc.integer({ min: 1995, max: 2005 }).map((length) => "a".repeat(length));

  // Astral text straddles the same cap in code points while spending twice as
  // many UTF-16 units, so the law below cannot pass by counting units.
  const astralLengthArb = fc.integer({ min: 1995, max: 2005 }).map((length) => "😀".repeat(length));

  fcTest.prop([fc.oneof(codeUnitsArb, lengthArb, astralLengthArb)])(
    "admits exactly the storable texts within the cap, on both shapes",
    (freeText) => {
      const storable = isWithinCodePointCap(freeText, 2000) && isStorableText(freeText);
      expect(v.safeParse(FeedbackRequestSchema, thumb(freeText)).success).toBe(storable);
      expect(v.safeParse(FeedbackRequestSchema, flag(freeText)).success).toBe(storable);
    },
  );

  it("draws both verdicts, so the law above is not vacuous", () => {
    const sample = fc.sample(codeUnitsArb, { numRuns: 500, seed: 0x510 });
    expect(sample.some((text) => accepts(text))).toBe(true);
    expect(sample.some((text) => !accepts(text))).toBe(true);
    expect(sample.some((text) => !isStorableText(text))).toBe(true);
  });
});
