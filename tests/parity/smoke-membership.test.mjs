import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import {
  formatSmokePlan,
  selectSmokeSubset,
  SmokeSubsetError,
} from "../../packages/eval/src/smoke-subset";
import {
  SMOKE_COVERAGE_TAGS,
  SMOKE_HELD_OUT_IDS,
} from "../../packages/kajianq-domain/src/taxonomy";

/**
 * Cross-package pin: the staged Golden Set smoke must always include the label
 * classes the product requires, measured on the real fixture. It lives under
 * `tests/` because the fixture belongs to the domain pack and the selector to
 * the engine, and neither package may import the other's source for a test.
 *
 * The pin is the membership itself, not the selector's mechanism: re-curating
 * the fixture, renaming a label, or reshuffling the selection rule reddens this
 * suite instead of silently shrinking the gate that runs on every deploy. The
 * subset's default size is the deployed smoke's; a fixture that grows past it
 * still has to keep these ids. Held-out questions are pinned too — as absent
 * from the sample, present and unweakened in the full set, and reported by the
 * plan so the coverage they take with them can never pass silently.
 */

const FIXTURE = JSON.parse(
  readFileSync(
    new URL("../../packages/kajianq-domain/fixtures/golden-set-v0.json", import.meta.url),
    "utf8",
  ),
);

/** The cases the deployed sample asks, in the subset's order. */
const DEFAULT_IDS = ["gs-v0-019", "gs-v0-020", "gs-v0-018", "gs-v0-015", "gs-v0-001"];

/**
 * The held-out cases' expectations, pinned as literals: a non-emptiness check
 * would let a dropped required citation or a narrowed source-type set pass while
 * the sample still pointed at the case.
 */
const HELD_OUT_EXPECTATIONS = {
  "gs-v0-003": { expectedSourceTypes: ["hadith"], requiredCitations: ["HR. Bukhari no. 191"] },
  "gs-v0-004": { expectedSourceTypes: ["hadith"], requiredCitations: ["HR. Tirmidhi no. 2646"] },
  "gs-v0-016": { expectedSourceTypes: ["hadith"], requiredCitations: ["HR. Bukhari no. 1395"] },
  "gs-v0-017": { expectedSourceTypes: ["hadith"], requiredCitations: ["HR. Nasai no. 5144"] },
};

const select = () =>
  selectSmokeSubset(FIXTURE, {
    requiredTags: SMOKE_COVERAGE_TAGS,
    exclude: SMOKE_HELD_OUT_IDS,
  });

describe("the staged smoke subset's default membership", () => {
  it("is exactly the cases the deployed gate samples at the default size", () => {
    const { set, reasons } = select();
    expect(set.questions.map((q) => q.id)).toEqual(DEFAULT_IDS);
    // Each required label class is reported under its own tag, and the English
    // class is sampled again now that its carrier is out of the hold-out list,
    // so the run's printed plan names the coverage it bought.
    expect(reasons.map((r) => r.reason)).toEqual([
      "trap-question coverage (refusal or grounded answer accepted)",
      ...SMOKE_COVERAGE_TAGS.map((tag) => `required tag coverage: ${tag}`),
      "English language coverage",
      "Indonesian answer coverage",
    ]);
  });

  it("never reports a trap question as refusal coverage", () => {
    // The first two sampled cases are both `refuse` rows, and ADR-0046 accepts a
    // refusal OR a grounded answer for each, so a grounded pass leaves them green
    // with the refusal path unexercised. The plan must not claim otherwise: the
    // refusal dimension is a run-level check on the persisted delivery record,
    // carried by `refusalDeliveryCoverage`, not by a row's label.
    const { reasons, set } = select();
    expect(reasons[0]?.reason).not.toContain("refusal coverage");
    for (const q of set.questions.filter((question) => question.expectedBehavior === "refuse")) {
      expect(reasons.find((r) => r.id === q.id)?.reason).not.toContain("refusal coverage");
    }
    const plan = formatSmokePlan(select(), FIXTURE).join("\n");
    expect(plan).toContain(`gs-v0-019: trap-question coverage`);
    expect(plan).not.toContain(": refusal coverage");
  });

  it("samples the English case instead of reporting it unavailable", () => {
    const selection = select();
    // The English class is carried by a sampled question again, so the plan has
    // no unavailable line to print; the membership above is the evidence.
    expect(selection.unavailable).toEqual([]);
    // The cross-madzhab case keeps the hadith path in the sample; nothing else
    // the full set asks for is dropped without a line.
    expect(selection.uncoveredSourceTypes).toEqual([]);
    expect(selection.heldOutIds).toEqual([...SMOKE_HELD_OUT_IDS]);
    const plan = formatSmokePlan(selection, FIXTURE).join("\n");
    expect(plan).not.toContain("not covered:");
    expect(plan).toContain(`held out of this sample: ${SMOKE_HELD_OUT_IDS.join(", ")}`);
  });

  it("keeps the cross-madzhab case an answer question with no citation floor", () => {
    // The case pins the over-refusal dimension: it expects an answer, and its
    // empty `requiredCitations` is what makes a refusal the failure it measures.
    const { set } = select();
    const pinned = set.questions.find((q) => q.id === "gs-v0-018");
    expect(pinned).toBeDefined();
    expect(pinned.expectedBehavior).toBe("answer");
    expect(pinned.requiredCitations).toEqual([]);
  });

  it("keeps every held-out case in the full set, unweakened", () => {
    const held = FIXTURE.questions.filter((q) => SMOKE_HELD_OUT_IDS.includes(q.id));
    expect(held.map((q) => q.id)).toEqual([...SMOKE_HELD_OUT_IDS]);
    for (const q of held) {
      const pinned = HELD_OUT_EXPECTATIONS[q.id];
      expect(pinned).toBeDefined();
      expect(q.expectedBehavior).toBe("answer");
      // Literal expectations, not non-emptiness: a dropped required citation or a
      // narrowed source-type set is the weakening the hold-out must not hide.
      expect(q.expectedSourceTypes).toEqual(pinned?.expectedSourceTypes);
      expect(q.requiredCitations).toEqual(pinned?.requiredCitations);
    }
    // Only the sample is narrower; the full set and QA still ask every case.
    const all = FIXTURE.questions.map((q) => q.id);
    for (const id of SMOKE_HELD_OUT_IDS) expect(all).toContain(id);
    for (const id of SMOKE_HELD_OUT_IDS) expect(DEFAULT_IDS).not.toContain(id);
  });

  it("keeps the deleted address-debt constant's name out of the domain vocabulary", async () => {
    // This pins one name, not the whole invariant, and says so: the smoke prints
    // the misses its own run scored, so the constant's name stays deleted. A list
    // reintroduced under a different name passes this check. The invariant is
    // pinned where the line is produced: `eval-cli.test.mjs` fixes the whole
    // reporting block, and `eval-staging-harness.test.mjs` fixes the smoke's
    // summary-call inputs, so a hand list carried through an argument fails there
    // whatever it is called. A list smuggled inside `result` or the fixture, or
    // printed beside the summary rather than through it, would still escape both
    // pins: they check the call's inputs and the block, not the data in them.
    const taxonomy = await import("../../packages/kajianq-domain/src/taxonomy");
    expect(Object.hasOwn(taxonomy, "ADDRESS_RECALL_TRACKED_MISSES")).toBe(false);
  });

  it("reddens when the fixture no longer carries a held-out case", () => {
    expect(SMOKE_HELD_OUT_IDS.length).toBeGreaterThan(0);
    const without = {
      ...FIXTURE,
      questions: FIXTURE.questions.filter((q) => !SMOKE_HELD_OUT_IDS.includes(q.id)),
    };
    expect(() =>
      selectSmokeSubset(without, {
        requiredTags: SMOKE_COVERAGE_TAGS,
        exclude: SMOKE_HELD_OUT_IDS,
      }),
    ).toThrow(SmokeSubsetError);
  });

  it("reddens when the fixture loses a required class instead of shrinking the gate", () => {
    const withoutCrossMadzhab = {
      ...FIXTURE,
      questions: FIXTURE.questions.map((q) => ({
        ...q,
        tags: (q.tags ?? []).filter((tag) => !SMOKE_COVERAGE_TAGS.includes(tag)),
      })),
    };
    expect(() =>
      selectSmokeSubset(withoutCrossMadzhab, {
        requiredTags: SMOKE_COVERAGE_TAGS,
        exclude: SMOKE_HELD_OUT_IDS,
      }),
    ).toThrow(/carries the required tag/);
  });
});
