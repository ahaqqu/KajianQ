import { describe, expect, it } from "vite-plus/test";
import type { AssembledContext, Chunk } from "@app/rag-core";
import { chatSystemPrompts } from "./chat-prompts";
import { applyProductRules } from "./chat-postprocess";
import { refusalDraftDecision } from "./chat-refusal";
import { citedWeakGradeScope, dhaifWarning } from "./chat-weak-warning";
import type { KajianQFilters } from "./filters";
import { routedQuery } from "./test-utils/routed-query";
import {
  citationCandidatesIn,
  citationLabelsOf,
  citationSpansIn,
  groundingLabelsFor,
  normalizeCitationLabel,
  validateCitations,
} from "./chat-citation-validator";
import { formatKitabCitation } from "./kitab-source";

/**
 * The grounded set has one owner: {@link groundingLabelsFor} applied to the
 * answer's scanned citation spans. Every shape here is a way a retrieved label's
 * characters can appear in the text without the answer having written it as a
 * citation — a longer address word, a marker glued to a preceding word
 * character, a span the scan merged with a bare marker — and none of them may
 * enter `grounded`, because that list is the provenance the review event, the
 * weak-grade rule and the eval's evidence readers act on.
 */

function chunk(label: string, extra: Record<string, unknown> = {}): Chunk {
  return {
    id: `chunk-${label}`,
    text: `matn of ${label}`,
    metadata: { citation: label, ...extra },
  };
}

/** The assembled context the product rules read their evidence from. */
function assembledContext(chunks: readonly Chunk[]): AssembledContext<KajianQFilters> {
  return { query: routedQuery("q"), chunks, turns: [{ role: "user", content: "evidence" }] };
}

/** The casings a draft can spell an address in; the grammars match case-insensitively. */
function casings(label: string): string[] {
  const lower = label.toLowerCase();
  const upper = label.toUpperCase();
  let flip = 0;
  const mixed = label.replace(/[A-Za-z]/g, (letter) =>
    (flip += 1) % 2 === 0 ? letter.toUpperCase() : letter.toLowerCase(),
  );
  return [...new Set([label, lower, upper, mixed])];
}

describe("grounded is the one rule's verdict over the answer's citation spans", () => {
  it("does not ground a label that only occurs inside a longer address word, in every casing", () => {
    // `HR. Bukhari no. 50102` is a different address word: the scan reads the
    // whole token as one span, so it neither grounds `HR. Bukhari no. 5010` nor
    // is grounded itself. The shorter address grounds only where it is written
    // as its own span, beside the longer one.
    // A casing change is not a different address, so every casing is one row.
    const retrieved = "HR. Bukhari no. 5010";
    for (const written of casings("HR. Bukhari no. 50102")) {
      expect(
        validateCitations(`Hadits ${written} menjelaskan hal ini.`, [chunk(retrieved)]),
        written,
      ).toEqual({
        grounded: [],
        ungrounded: [normalizeCitationLabel(written)],
      });
      // The same row with the retrieved chunk spelled in another casing: the fold
      // must not turn a longer address into the shorter one either.
      for (const corpus of casings(retrieved)) {
        expect(
          validateCitations(`Hadits ${written} menjelaskan hal ini.`, [chunk(corpus)]),
          `${written} / ${corpus}`,
        ).toEqual({ grounded: [], ungrounded: [normalizeCitationLabel(written)] });
      }
    }
    // The shorter address written next to the longer one still grounds: the row
    // above is about the address word's boundary, not about the label vanishing.
    expect(
      validateCitations(`Hadits HR. Bukhari no. 50102 dan HR. Bukhari no. 5010.`, [
        chunk(retrieved),
      ]),
    ).toEqual({
      grounded: [retrieved],
      ungrounded: ["HR. Bukhari no. 50102"],
    });
  });

  it("does not ground a label behind a marker glued to a preceding word character", () => {
    // The widened shapes: `XHR.` and `1HR.` carry no word boundary before the
    // marker, so no scan position reads them as a citation. The answer ships with
    // no citation claim rather than with a provenance claim it never wrote — the
    // recorded residual on the scan, and the direction this set must not take.
    const retrieved = "HR. Bukhari no. 5010";
    for (const prefix of ["X", "1", "42", "x", "Z"]) {
      for (const written of casings("HR. Bukhari no. 5010")) {
        const glued = `${prefix}${written}`;
        expect(citationCandidatesIn(glued), glued).toEqual([]);
        expect(
          validateCitations(`Hadits ${glued} menjelaskan hal ini.`, [chunk(retrieved)]),
          glued,
        ).toEqual({ grounded: [], ungrounded: [] });
      }
    }
    // The same boundary on the Quran marker: `XQS. 2:255` is no more a citation
    // than `XHR. Bukhari no. 5010`, and its retrieved address must not ground.
    expect(validateCitations("Ayat XQS. 2:255 tentang hal ini.", [chunk("QS. 2:255")])).toEqual({
      grounded: [],
      ungrounded: [],
    });
    // One correct occurrence beside the glued one grounds, and only once.
    expect(
      validateCitations("Hadits XHR. Bukhari no. 5010, tetapi HR. Bukhari no. 5010 sahih.", [
        chunk(retrieved),
      ]),
    ).toEqual({ grounded: [retrieved], ungrounded: [] });
  });

  it("leaves a marker glued through a dropped delimiter unjudged, in both directions", () => {
    // The recorded residual includes the delimiter the scan dropped: once `*`
    // or a backtick is read as formatting, `hadits*QS. 9:99*` scans as
    // `haditsQS. 9:99` with no start boundary, exactly like `XHR.`. Both
    // directions are silent — the fabricated address is not named, and a real
    // one written the same way is not credited — so QA reads this as the
    // accepted `XHR.` class, not as a refusal. `~~`, `<em>` and `[` are not
    // dropped, so they still give the marker its boundary.
    const chunks = [chunk("HR. Bukhari no. 5010"), chunk("QS. 2:255"), chunk("HR. Muslim no. 224")];
    for (const answer of [
      "hadits*QS. 9:99*",
      "hadits`QS. 9:99`",
      "hadits*HR. Bukhari no. 99999*",
      "42*HR. Muslim no. 224",
      "hadits*HR. Bukhari no. 5010*",
    ]) {
      expect(validateCitations(answer, chunks), answer).toEqual({ grounded: [], ungrounded: [] });
    }
    // A second citation behind the dropped delimiter leaves the scan; the first
    // one, written before it, still grounds.
    expect(
      validateCitations("QS. 2:255*HR. Malik no. 185*", [
        chunk("QS. 2:255"),
        chunk("HR. Malik no. 185"),
      ]),
    ).toEqual({ grounded: ["QS. 2:255"], ungrounded: [] });
  });

  it("grounds a citation inside every wrapper a draft can render it in, and refuses a fabricated one inside the same wrapper", () => {
    // The comparison form drops markdown emphasis (`[*_`]`) from a label, so the
    // scan has to read through the same characters: `_` is a regex word
    // character, and without the shared formatting rule `_HR…_` would find no
    // start boundary, silently dropping a real citation. The same blind spot
    // would leave a fabricated `_QS. 9:99_` unjudged, so the wrapper is read
    // through in both directions.
    const retrieved = "HR. Bukhari no. 5010";
    const wrappers: readonly (readonly [string, string])[] = [
      // Formatting the comparison form drops.
      ["_", "_"],
      ["__", "__"],
      ["*", "*"],
      ["**", "**"],
      ["*_", "_*"],
      ["`", "`"],
      // Markers the grammar already reads inside because they are not word characters.
      ["~~", "~~"],
      ["<em>", "</em>"],
      ["[", "]"],
    ];
    for (const [open, close] of wrappers) {
      const answer = `Lihat ${open}${retrieved}${close}.`;
      expect(citationCandidatesIn(answer), answer).toEqual([retrieved]);
      expect(validateCitations(answer, [chunk(retrieved)]), answer).toEqual({
        grounded: [retrieved],
        ungrounded: [],
      });
      for (const fabricated of ["QS. 9:99", "HR. Bukhari no. 99999"]) {
        const wrapped = `Lihat ${open}${fabricated}${close}.`;
        expect(citationCandidatesIn(wrapped), wrapped).toEqual([fabricated]);
        expect(validateCitations(wrapped, [chunk("QS. 2:255"), chunk(retrieved)]), wrapped).toEqual(
          { grounded: [], ungrounded: [fabricated] },
        );
      }
    }
  });

  it("never adds a label the rule did not return, over the corpus and the measured shapes", () => {
    // The differential that makes the invariant machine-checked: for every shape,
    // `grounded` is exactly the union of `groundingLabelsFor` over the answer's
    // scanned spans, and `ungrounded` is exactly the spans it refused. A
    // containment pass added back beside the rule reddens the first set on any
    // shape it grounds and the span did not.
    const shapes: readonly { name: string; answer: string; chunks: readonly Chunk[] }[] = [
      {
        name: "canonical hadith",
        answer: "Hadits HR. Bukhari no. 5010.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "cased hadith",
        answer: "Hadits hr. bukhari No. 5010.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "graded answer",
        answer: "Hadits HR. Bukhari no. 573 (Sahih).",
        chunks: [chunk("HR. Bukhari no. 573")],
      },
      {
        name: "graded label",
        answer: "Hadits HR. Bukhari no. 573.",
        chunks: [chunk("HR. Bukhari no. 573 (Sahih)")],
      },
      {
        name: "bracket",
        answer: "Hadits [HR. Bukhari no. 5010].",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "markdown",
        answer: "Hadits **HR. Bukhari no. 5010**.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "underscore emphasis",
        answer: "Hadits _HR. Bukhari no. 5010_.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "double-underscore emphasis",
        answer: "Hadits __HR. Bukhari no. 5010__.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "fabricated underscore emphasis",
        answer: "Dalilnya _QS. 9:99_.",
        chunks: [chunk("QS. 2:255")],
      },
      { name: "quran", answer: "Ayat kursi QS. 2:255.", chunks: [chunk("QS. 2:255")] },
      {
        name: "quran range",
        answer: "Dalilnya QS. 3:1-2.",
        chunks: [chunk("QS. 3:1"), chunk("QS. 3:2")],
      },
      { name: "quran range head only", answer: "Dalilnya QS. 3:1-2.", chunks: [chunk("QS. 3:1")] },
      {
        name: "quran spaced range",
        answer: "Dalilnya QS. 2:255 - 256.",
        chunks: [chunk("QS. 2:255"), chunk("QS. 2:256")],
      },
      {
        name: "kitab address",
        answer: "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 102.",
        chunks: [chunk(formatKitabCitation({ workId: "al-umm", volume: 1, page: 102 }))],
      },
      {
        name: "kitab short title",
        answer: "Menurut [Ihya, Jilid 4, Hal. 16].",
        chunks: [chunk(formatKitabCitation({ workId: "ihya", volume: 4, page: 16 }))],
      },
      {
        name: "kitab wrong work",
        answer: "Menurut Al-Mudawwana, Imam Sahnun, Jilid 1, Hal. 102.",
        chunks: [chunk(formatKitabCitation({ workId: "al-umm", volume: 1, page: 102 }))],
      },
      {
        name: "fabricated hadith",
        answer: "Hadits HR. Bukhari no. 99999.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      { name: "fabricated quran", answer: "Dalilnya QS. 9:99.", chunks: [chunk("QS. 2:255")] },
      {
        name: "fabricated italic quran",
        answer: "Dalilnya _QS. 9:99_.",
        chunks: [chunk("QS. 2:255")],
      },
      {
        name: "measured substring",
        answer: "Hadits HR. Bukhari no. 50102.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "widened XHR",
        answer: "Hadits XHR. Bukhari no. 5010.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "widened 1HR",
        answer: "Hadits 1HR. Bukhari no. 5010.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "phantom pair",
        answer: "参阅“HR. Ibn Majah no. 224”HR. “HR Muslim no. 224”",
        chunks: [chunk("HR. Ibn Majah no. 224"), chunk("HR. Muslim no. 224")],
      },
    ];
    for (const shape of shapes) {
      const known = new Set(
        shape.chunks.flatMap((one) => citationLabelsOf(one)).map(normalizeCitationLabel),
      );
      const expectedGrounded = new Set<string>();
      const expectedUngrounded: string[] = [];
      for (const span of citationSpansIn(shape.answer)) {
        const accepted = groundingLabelsFor(span.label, known, shape.answer.slice(0, span.start));
        if (accepted === null) expectedUngrounded.push(span.label);
        else for (const label of accepted) expectedGrounded.add(label);
      }
      const gate = validateCitations(shape.answer, shape.chunks);
      expect(new Set(gate.grounded), shape.name).toEqual(expectedGrounded);
      expect(gate.ungrounded, shape.name).toEqual(expectedUngrounded);
    }
  });

  it("keeps both fail-closed directions: nothing fabricated grounds, a retrieved citation still grounds", () => {
    const corpus: readonly {
      name: string;
      answer: string;
      chunks: readonly Chunk[];
      grounded: readonly string[];
    }[] = [
      {
        name: "hadith",
        answer: "Hadits HR. Bukhari no. 5010.",
        chunks: [chunk("HR. Bukhari no. 5010")],
        grounded: ["HR. Bukhari no. 5010"],
      },
      {
        name: "case",
        answer: "Hadits hr. bukhari No. 5010.",
        chunks: [chunk("HR. Bukhari no. 5010")],
        grounded: ["HR. Bukhari no. 5010"],
      },
      {
        name: "quran",
        answer: "Ayat QS. 2:255.",
        chunks: [chunk("QS. 2:255")],
        grounded: ["QS. 2:255"],
      },
      {
        name: "range",
        answer: "Dalil QS. 3:1-2.",
        chunks: [chunk("QS. 3:1"), chunk("QS. 3:2")],
        grounded: ["QS. 3:1", "QS. 3:2"],
      },
      {
        name: "kitab",
        answer: "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 102.",
        chunks: [chunk(formatKitabCitation({ workId: "al-umm", volume: 1, page: 102 }))],
        grounded: ["Jilid 1, Hal. 102"],
      },
    ];
    for (const row of corpus) {
      expect(validateCitations(row.answer, row.chunks), row.name).toEqual({
        grounded: [...row.grounded],
        ungrounded: [],
      });
    }
    const fabricated: readonly { name: string; answer: string; chunks: readonly Chunk[] }[] = [
      {
        name: "fabricated hadith",
        answer: "Hadits HR. Bukhari no. 99999.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "fabricated number",
        answer: "Hadits HR. Bukhari no. 5011.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      { name: "fabricated quran", answer: "Ayat QS. 9:99.", chunks: [chunk("QS. 2:255")] },
      {
        name: "measured substring",
        answer: "Hadits HR. Bukhari no. 50102.",
        chunks: [chunk("HR. Bukhari no. 5010")],
      },
      {
        name: "shorter than the retrieved label",
        answer: "Hadits HR. Bukhari no. 5010.",
        chunks: [chunk("HR. Bukhari no. 50102")],
      },
    ];
    for (const row of fabricated) {
      expect(validateCitations(row.answer, row.chunks), row.name).toEqual({
        grounded: [],
        ungrounded: [citationCandidatesIn(row.answer)[0]],
      });
    }
  });
});

describe("the refusal decision reads the one-rule grounded set", () => {
  const retrieved = chunk("HR. Bukhari no. 5010");
  const sentence = "Mohon maaf, kami tidak menemukan dalil yang memadai.";
  const PROMPTS = chatSystemPrompts();

  it("keeps an ordinary glued-citation draft on the reviewer path and refuses an asserting one", () => {
    // A glued citation claims no provenance: the ordinary draft is neither a
    // refusal nor an earned hybrid, so it takes the stage's normal reviewer path.
    expect(
      refusalDraftDecision(
        "Hadits XHR. Bukhari no. 5010.",
        validateCitations("Hadits XHR. Bukhari no. 5010.", [retrieved]),
        PROMPTS,
      ),
    ).toBeNull();
    // The same glued citation under the canonical refusal sentence is no longer a
    // hybrid (which a containment-grounded label made it). It cites nothing the
    // gate can verify and is not a pure decline, so the product's own refusal
    // ships in place of the draft's words — the fail-closed delivery.
    const asserting = refusalDraftDecision(
      `${sentence} Lihat XHR. Bukhari no. 5010.`,
      validateCitations(`${sentence} Lihat XHR. Bukhari no. 5010.`, [retrieved]),
      PROMPTS,
    );
    expect(asserting?.shape).toBe("asserting_refusal");
    expect(asserting?.trigger).toBe("asserting_refusal_draft");
    expect(asserting?.delivery).toBe("product_refusal");
    // A genuinely grounded citation under the same sentence is still a hybrid.
    const hybrid = refusalDraftDecision(
      `${sentence} Lihat HR. Bukhari no. 5010.`,
      validateCitations(`${sentence} Lihat HR. Bukhari no. 5010.`, [retrieved]),
      PROMPTS,
    );
    expect(hybrid?.shape).toBe("hybrid_refusal");
    expect(hybrid?.delivery).toBe("rules");
    // A pure refusal is unchanged.
    expect(
      refusalDraftDecision(sentence, validateCitations(sentence, [retrieved]), PROMPTS)?.shape,
    ).toBe("pure_refusal");
    // A fabricated citation keeps the gate's own first row.
    const fabricated = refusalDraftDecision(
      "Hadits HR. Bukhari no. 99999.",
      validateCitations("Hadits HR. Bukhari no. 99999.", [retrieved]),
      PROMPTS,
    );
    expect(fabricated?.shape).toBe("ungrounded_citation");
    expect(fabricated?.delivery).toBe("product_refusal");
  });

  it("fires the weak-grade rule on the same evidence, and on nothing the gate did not ground", () => {
    // The dhaif warning's trigger is the gate's grounded set, so the glued shape
    // cites nothing weak (the rule has no second reading of the draft), while the
    // canonical shape still fires.
    const weak = chunk("HR. Bukhari no. 5010", { grade: "dhaif" });
    expect(citedWeakGradeScope("Hadits HR. Bukhari no. 5010.", [weak])).toBe("passage");
    expect(citedWeakGradeScope("Hadits XHR. Bukhari no. 5010.", [weak])).toBeNull();
    // The explicit grounded set and the derived one read alike.
    expect(
      citedWeakGradeScope(
        "Hadits HR. Bukhari no. 5010.",
        [weak],
        validateCitations("Hadits HR. Bukhari no. 5010.", [weak]).grounded,
      ),
    ).toBe("passage");
    // The delivered text, not only the scope helper: `applyProductRules` is what
    // appends the copy, so the pair pins both the rule and the evidence set it
    // reads. The canonical control keeps the positive half red when the weak
    // rule is deleted from `applyProductRules`; the glued half pins that the
    // gate's list is what the rule reads.
    const canonical = applyProductRules(
      { text: "Hadits HR. Bukhari no. 5010." },
      assembledContext([weak]),
      "id",
    );
    expect(canonical.applied).toContain("dhaif_warning");
    expect(canonical.draft.text).toContain(dhaifWarning("id"));
    const applied = applyProductRules(
      { text: "Hadits XHR. Bukhari no. 5010." },
      assembledContext([weak]),
      "id",
    );
    expect(applied.applied).not.toContain("dhaif_warning");
    expect(applied.draft.text).not.toContain(dhaifWarning("id"));
  });
});
