import { describe, expect, it } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import {
  addressesNamedByLabel,
  citationCandidatesIn,
  normalizeCitationLabel,
  validateCitations,
} from "@app/kajianq-domain";
import {
  behaviorAccepted,
  citationEvidenceLabels,
  citationLabelsPresent,
  citationValidity,
  groundedAnswer,
} from "./scorers";
import type { CitationGrammar, TraceEventLike } from "./harness-types";

/**
 * The eval's reading of the review event's `grounded` list — the no-frame
 * fallback `citationEvidenceLabels` owns. The list is the deterministic gate's,
 * so the eval credits exactly the labels a citation span grounded; a shape the
 * scan cannot read (a longer address word, a marker glued to a word character)
 * carries no evidence, and an EMPTY list is authoritative rather than a prompt
 * to fall back to the answer text. The eval-visible verdict these rows protect
 * is trap acceptance: a non-refusal answer with no verified citation fails.
 */

const GRAMMAR: CitationGrammar = {
  normalizeLabel: normalizeCitationLabel,
  labelsInText: citationCandidatesIn,
  // The comparison-form read: a printed label names the address it embeds, so a
  // trace with no citations frame credits a required address the gate accepted.
  addressesNamedBy: addressesNamedByLabel,
};

function chunk(label: string): Chunk {
  return { id: `chunk-${label}`, text: `passage for ${label}`, metadata: { citation: label } };
}

/** The trace the reviewer stage records for a draft it passed: the gate's own list. */
function reviewEvents(answer: string, chunks: readonly Chunk[]): TraceEventLike[] {
  return [
    {
      kind: "review",
      stage: "reviewer",
      detail: { verdict: "{}", grounded: validateCitations(answer, chunks).grounded },
    },
  ];
}

type Row = {
  name: string;
  answer: string;
  chunks: readonly Chunk[];
  required: readonly string[];
  /** The labels the eval must credit; empty for every shape the scan cannot read. */
  present: readonly string[];
};

const ROWS: readonly Row[] = [
  {
    name: "canonical citation",
    answer: "Lihat HR. Bukhari no. 5010.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: ["HR. Bukhari no. 5010"],
  },
  {
    name: "cased citation",
    answer: "Lihat hr. bukhari No. 5010.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: ["HR. Bukhari no. 5010"],
  },
  {
    name: "bracket",
    answer: "Lihat [HR. Bukhari no. 5010].",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: ["HR. Bukhari no. 5010"],
  },
  {
    name: "markdown",
    answer: "Lihat **HR. Bukhari no. 5010**.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: ["HR. Bukhari no. 5010"],
  },
  {
    name: "underscore emphasis",
    answer: "Lihat _HR. Bukhari no. 5010_.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: ["HR. Bukhari no. 5010"],
  },
  {
    name: "double-underscore emphasis",
    answer: "Lihat __HR. Bukhari no. 5010__.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: ["HR. Bukhari no. 5010"],
  },
  {
    name: "verse citation",
    answer: "Ayat kursi QS. 2:255.",
    chunks: [chunk("QS. 2:255")],
    required: ["QS. 2:255"],
    present: ["QS. 2:255"],
  },
  {
    name: "range citation",
    answer: "Dalilnya QS. 3:1-2.",
    chunks: [chunk("QS. 3:1"), chunk("QS. 3:2")],
    required: ["QS. 3:1", "QS. 3:2"],
    present: ["QS. 3:1", "QS. 3:2"],
  },
  {
    name: "surah-name citation",
    answer: "Ayat kursi QS. Al-Baqarah:255.",
    chunks: [chunk("QS. 2:255")],
    required: ["QS. 2:255"],
    present: ["QS. 2:255"],
  },
  {
    // A bare page address: the full printed label's work-and-page shape is the
    // domain pack's case, because the engine boundary cannot name the producer
    // that formats it.
    name: "bare page address",
    answer: "Lihat Jilid 1, Hal. 102.",
    chunks: [chunk("Jilid 1, Hal. 102")],
    required: ["Jilid 1, Hal. 102"],
    present: ["Jilid 1, Hal. 102"],
  },
  {
    // One address two works print: the draft names one of them, so the gate
    // accepts that work's printed label. The no-frame path must still credit the
    // address inside it — the label is the work's, the evidence is its page.
    name: "address two named works print",
    answer: "Menurut Al-Mudawwana, Imam Sahnun, Jilid 1, Hal. 32, tiga hal membatalkan wudu.",
    chunks: [
      chunk("Al-Umm, Imam Syafi'i, Jilid 1, Hal. 32, Bab الوضوء"),
      chunk("Al-Mudawwana, Imam Sahnun, Jilid 1, Hal. 32, Bab الوضوء"),
    ],
    required: ["Jilid 1, Hal. 32"],
    present: ["Jilid 1, Hal. 32"],
  },
  {
    name: "measured substring",
    answer: "Lihat HR. Bukhari no. 50102.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: [],
  },
  {
    name: "widened XHR",
    answer: "Lihat XHR. Bukhari no. 5010.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: [],
  },
  {
    name: "widened 1HR",
    answer: "Lihat 1HR. Bukhari no. 5010.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: [],
  },
  {
    name: "widened 42HR",
    answer: "Lihat 42HR. Bukhari no. 5010.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: [],
  },
  {
    name: "fabricated citation",
    answer: "Lihat HR. Bukhari no. 99999.",
    chunks: [chunk("HR. Bukhari no. 5010")],
    required: ["HR. Bukhari no. 5010"],
    present: [],
  },
  {
    name: "fabricated underscore emphasis",
    answer: "Lihat _QS. 9:99_.",
    chunks: [chunk("QS. 2:255")],
    required: ["QS. 2:255"],
    present: [],
  },
];

describe("the eval reads the gate's grounded list, not the answer text", () => {
  it("credits every shape the gate grounded and none of the shapes it did not", () => {
    for (const row of ROWS) {
      const events = reviewEvents(row.answer, row.chunks);
      expect(citationEvidenceLabels({ events }), row.name).toEqual(
        validateCitations(row.answer, row.chunks).grounded,
      );
      expect(groundedAnswer({ events }), row.name).toBe(row.present.length > 0);
      expect(
        citationLabelsPresent({
          required: row.required,
          answerText: row.answer,
          events,
          grammar: GRAMMAR,
        }),
        row.name,
      ).toEqual([...row.present]);
      expect(
        citationValidity(row.required, row.answer, { events, grammar: GRAMMAR }),
        row.name,
      ).toBe(row.required.length === 0 ? 1 : row.present.length / row.required.length);
    }
  });

  it("compares a surah-name frame label as its numeric address", () => {
    const frame = { citations: [{ label: "QS. Al-Baqarah:255" }] };
    expect(
      citationValidity(["QS. 2:255"], "Ayat kursi QS. Al-Baqarah:255.", {
        frame,
        grammar: GRAMMAR,
      }),
    ).toBe(1);
    expect(
      citationValidity(["QS. 2:256"], "Ayat kursi QS. Al-Baqarah:255.", {
        frame,
        grammar: GRAMMAR,
      }),
    ).toBe(0);
  });

  it("keeps the no-review-event path on the gate's grammar, so a glued marker counts nowhere", () => {
    // A refused draft records no review event, so the scorer falls through to the
    // answer text through the injected grammar; a shape the scan cannot read is
    // absent there too, so neither trace shape credits it.
    for (const row of ROWS) {
      expect(
        citationLabelsPresent({
          required: row.required,
          answerText: row.answer,
          events: [],
          grammar: GRAMMAR,
        }),
        row.name,
      ).toEqual([...row.present]);
      expect(groundedAnswer({ events: [] }), row.name).toBe(false);
    }
  });

  it("never lets a glued citation carry a trap question through the grounded branch", () => {
    // The moved eval verdict: a non-refusal answer citing `XHR. Bukhari no. 5010`
    // used to pass a refuse question on the grounded branch. It cites nothing the
    // gate verified, so the trap now fails it — the refusal branch is unchanged.
    for (const answer of [
      "Lihat XHR. Bukhari no. 5010.",
      "Lihat 1HR. Bukhari no. 5010.",
      "Lihat HR. Bukhari no. 50102.",
    ]) {
      const events = reviewEvents(answer, [chunk("HR. Bukhari no. 5010")]);
      expect(groundedAnswer({ events }), answer).toBe(false);
      expect(behaviorAccepted("refuse", false, groundedAnswer({ events })), answer).toBe(false);
      expect(behaviorAccepted("refuse", true, groundedAnswer({ events })), answer).toBe(true);
      expect(behaviorAccepted("answer", false, groundedAnswer({ events })), answer).toBe(true);
    }
    // The genuinely grounded answer keeps the grounded branch: the trap accepts a
    // shipped answer whose citation the gate verified.
    const grounded = reviewEvents("Lihat HR. Bukhari no. 5010.", [chunk("HR. Bukhari no. 5010")]);
    expect(groundedAnswer({ events: grounded })).toBe(true);
    expect(behaviorAccepted("refuse", false, groundedAnswer({ events: grounded }))).toBe(true);
  });

  it("takes the frame first when the transport carries one — and the frame never claimed the glued label", () => {
    // The frame is derived from the answer's spans, so it was already whole-span
    // correct; the empty frame is authoritative and the review event is not read.
    const glued = reviewEvents("Lihat XHR. Bukhari no. 5010.", [chunk("HR. Bukhari no. 5010")]);
    expect(citationEvidenceLabels({ frame: { citations: [] }, events: glued })).toEqual([]);
    expect(groundedAnswer({ frame: { citations: [] }, events: glued })).toBe(false);
    const grounded = reviewEvents("Lihat HR. Bukhari no. 5010.", [chunk("HR. Bukhari no. 5010")]);
    expect(
      citationEvidenceLabels({
        frame: { citations: [{ label: "HR. Bukhari no. 5010" }] },
        events: grounded,
      }),
    ).toEqual(["HR. Bukhari no. 5010"]);
  });
});
