// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vite-plus/test";
import type { ChatTraceFrame } from "@app/contracts";
import { LocaleCtx, type Locale } from "../../lib/i18n";
import { TracePanel } from "./TracePanel";

// React 19 + vitest: mark the environment for act() (testing-library's flushes).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(cleanup);

/** The reranked order, with the fused score deliberately reversing it. */
const frame: ChatTraceFrame = {
  messageId: "m1",
  sources: [
    { id: "c2", source: "Al-Muwatta" },
    { id: "c1", source: "Al-Baqarah" },
  ],
  technical: {
    subQueries: [],
    models: [{ id: "jev-1.13.0", roles: ["reranker"] }],
    chunks: [
      { id: "c2", source: "Al-Muwatta", score: 0.031, rerankScore: 0.71 },
      { id: "c1", source: "Al-Baqarah", score: 0.03, rerankScore: 0.08 },
    ],
  },
};

function renderTechnical(trace: ChatTraceFrame | undefined, locale: Locale = "id") {
  render(
    createElement(
      LocaleCtx.Provider,
      { value: locale },
      createElement(TracePanel, { trace, messageId: "m1", persisted: false }),
    ),
  );
  fireEvent.click(screen.getByTestId("trace-toggle"));
  fireEvent.click(screen.getByTestId("trace-tech-toggle"));
}

const texts = (testId: string): (string | null)[] =>
  screen.queryAllByTestId(testId).map((node) => node.textContent);

describe("TracePanel — the scores explain the order they render", () => {
  it("renders the rerank score beside the fused score, in list order", () => {
    renderTechnical(frame);

    expect(texts("trace-score")).toEqual(["skor fusi 0,031", "skor fusi 0,03"]);
    // The list is reranked: c2 (fused 0.031) leads c1 (fused 0.03) only
    // because the decision model scored it higher.
    expect(texts("trace-rerank-score")).toEqual(["skor rerank 0,71", "skor rerank 0,08"]);
  });

  it("labels each model with the role it served, never a bare id", () => {
    renderTechnical(frame);

    expect(screen.getByTestId("trace-models").textContent).toContain("Reranker: jev-1.13.0");
  });

  it("renders no rerank score for a frame a pre-rerank trace produced", () => {
    const old: ChatTraceFrame = {
      messageId: "m1",
      sources: [{ id: "c1", source: "Al-Baqarah" }],
      technical: {
        subQueries: [],
        models: [],
        chunks: [{ id: "c1", source: "Al-Baqarah", score: 0.03 }],
      },
    };
    renderTechnical(old);

    expect(texts("trace-score")).toEqual(["skor fusi 0,03"]);
    expect(texts("trace-rerank-score")).toEqual([]);
  });
});

/**
 * The reviewer pre-gate's verdict (ADR-0042) renders as its own block in the
 * technical layer: which way the screening call decided, why it recorded unclear, the
 * threshold it decided against, and the per-citation scores. A citation the
 * pre-gate could not judge reads "not judged" — never a score, never a zero.
 */
describe("TracePanel — the reviewer pre-gate's verdict", () => {
  const withReviewer = (reviewer: NonNullable<ChatTraceFrame["technical"]["reviewer"]>) =>
    ({ ...frame, technical: { ...frame.technical, reviewer } }) satisfies ChatTraceFrame;

  it("renders a cleared screen: the clear, the threshold, and every citation's score", () => {
    renderTechnical(
      withReviewer({
        outcome: "cleared",
        threshold: 0.5,
        items: [
          { index: 0, key: "QS. 2:255", score: 0.93 },
          { index: 1, key: "HR. Malik no. 18", score: 0.61 },
        ],
      }),
    );

    expect(screen.getByTestId("trace-reviewer")).toBeTruthy();
    expect(texts("trace-reviewer-outcome")).toEqual(["Semua sitasi lolos ambang dukungan"]);
    // A cleared screen carries no reason: the clear is the whole verdict.
    expect(screen.queryByTestId("trace-reviewer-reason")).toBeNull();
    expect(texts("trace-reviewer-threshold")).toEqual(["0,5"]);
    expect(texts("trace-reviewer-item")).toEqual([
      "01QS. 2:255skor dukungan 0,93",
      "02HR. Malik no. 18skor dukungan 0,61",
    ]);
  });

  it("renders an unclear screen with its reason and leaves an unjudged citation unscored", () => {
    renderTechnical(
      withReviewer({
        outcome: "unclear",
        reason: "below_threshold",
        threshold: 0.5,
        items: [
          { index: 0, key: "QS. 2:255", score: 0.31 },
          { index: 1, key: "HR. Malik no. 18" },
        ],
      }),
    );

    expect(texts("trace-reviewer-outcome")).toEqual([
      "Saringan sitasi tidak meloloskan semua sitasi",
    ]);
    expect(texts("trace-reviewer-reason")).toEqual(["Ada sitasi di bawah ambang skor"]);
    expect(texts("trace-reviewer-score")).toEqual(["skor dukungan 0,31"]);
    // "Not judged" is the absence of a score, never a zero.
    expect(texts("trace-reviewer-unscored")).toEqual(["tidak dinilai"]);
  });

  it("marks the citation no passage could be shown for beside one left unjudged", () => {
    renderTechnical(
      withReviewer({
        outcome: "unclear",
        reason: "no_passage",
        threshold: 0.5,
        items: [
          { index: 0, key: "QS. 2:255" },
          { index: 1, key: "QS. 2:255-256" },
        ],
        unattested: ["QS. 2:255-256"],
      }),
    );

    // No row was scored — the call never happened — but only the range had
    // nothing to judge, and the frame's unattested list keeps them tellable apart.
    expect(texts("trace-reviewer-unscored")).toEqual(["tidak dinilai", "tanpa cuplikan sumber"]);
  });

  it("renders a citation the screen could not attest as its own reason", () => {
    renderTechnical(
      withReviewer({ outcome: "unclear", reason: "no_passage", threshold: 0.5, items: [] }),
    );

    // The empty passage is a verdict of its own — not a low score and not the
    // absence of a verdict — so the reader sees what the screen could not judge.
    expect(texts("trace-reviewer-reason")).toEqual([
      "Ada sitasi tanpa cuplikan sumber untuk dinilai",
    ]);
  });

  it("renders an unknown reason verbatim, never an empty line", () => {
    renderTechnical(
      withReviewer({
        outcome: "unclear",
        reason: "future_reason",
        threshold: 0.5,
        items: [],
      }),
    );

    // The reason is an opaque string in the frame: a value this copy has not
    // learned yet must reach the reader, not resolve to a missing message key.
    expect(texts("trace-reviewer-reason")).toEqual(["future_reason"]);
  });

  it("renders a reason naming an inherited object property verbatim", () => {
    // The lookup must not read the prototype chain: these three strings are
    // truthy on a plain object literal, so an object-keyed copy map would render
    // an empty reason line instead of the value the trace carried.
    for (const reason of ["constructor", "toString", "__proto__"]) {
      cleanup();
      renderTechnical(withReviewer({ outcome: "unclear", reason, threshold: 0.5, items: [] }));
      expect(texts("trace-reviewer-reason")).toEqual([reason]);
    }
  });

  it("renders the verdict without a threshold row when the frame carries none", () => {
    renderTechnical(withReviewer({ outcome: "unclear", reason: "no_items", items: [] }));

    // A decision the event recorded without its number is still shown: the
    // verdict is the point, the threshold row is omitted rather than fabricated.
    expect(texts("trace-reviewer-outcome")).toEqual([
      "Saringan sitasi tidak meloloskan semua sitasi",
    ]);
    expect(texts("trace-reviewer-reason")).toEqual(["Tidak ada sitasi untuk dinilai"]);
    expect(screen.queryByTestId("trace-reviewer-threshold")).toBeNull();
  });

  it("renders no reviewer block for a frame whose trace recorded no decision", () => {
    renderTechnical(frame);

    expect(screen.queryByTestId("trace-reviewer")).toBeNull();
    expect(screen.queryByTestId("trace-reviewer-outcome")).toBeNull();
  });
});

/**
 * A refusal explains itself (ADR-0007): the panel leads with why the answer is
 * the product's own text instead of an answer, localized from the trigger the
 * trace recorded. The raw `reason` never reaches a reader, and a refusal whose
 * trigger the panel does not know still says something rather than nothing.
 */
describe("TracePanel — a refusal explains itself", () => {
  const withRefusal = (refusal: NonNullable<ChatTraceFrame["technical"]["refusal"]>) =>
    ({
      ...frame,
      sources: [],
      technical: { ...frame.technical, chunks: [], refusal },
    }) satisfies ChatTraceFrame;

  it("localizes the trigger into the reader's language", () => {
    renderTechnical(withRefusal({ stage: "generator", trigger: "ungrounded_citation" }));

    expect(screen.getByTestId("trace-refusal")).toBeDefined();
    expect(texts("trace-refusal-reason")).toEqual([
      "Draf mengutip sumber yang tidak termasuk bukti yang diambil untuk pertanyaan ini.",
    ]);
  });

  it("renders the generic line for a trigger it has not learned", () => {
    renderTechnical(withRefusal({ stage: "generator", trigger: "a_future_trigger" }));

    expect(texts("trace-refusal-reason")).toEqual([
      "Jawaban ini adalah penolakan, dan proses tidak mencatat pemeriksaan mana yang menghentikannya.",
    ]);
  });

  it("renders the generic line for a trace that recorded no trigger", () => {
    renderTechnical(withRefusal({ stage: "reviewer" }));

    expect(texts("trace-refusal-reason")).toHaveLength(1);
  });

  it.each([
    ["id", "Draf mengulang instruksi asisten alih-alih menjawab pertanyaan."],
    ["en", "The draft repeated the assistant's instructions instead of answering the question."],
  ] as const)("localizes a prompt echo trigger (%s)", (locale, label) => {
    renderTechnical(withRefusal({ stage: "reviewer", trigger: "prompt_echo" }), locale);

    expect(texts("trace-refusal-reason")).toEqual([label]);
  });

  it("renders no refusal block on an answer", () => {
    renderTechnical(frame);

    expect(screen.queryByTestId("trace-refusal")).toBeNull();
  });
});

/**
 * A parent's section summary is orientation, not the passage's own text: the
 * technical layer labels it as AI-written and renders it apart from the source
 * title, and a chunk whose parent carries none renders nothing extra.
 */
describe("TracePanel — the section summary is labelled machine-written orientation", () => {
  const withSummary: ChatTraceFrame = {
    ...frame,
    technical: {
      ...frame.technical,
      chunks: [
        {
          id: "c2",
          source: "Al-Muwatta",
          score: 0.031,
          sectionSummary: "Bab tentang muamalah dan jual beli.",
        },
        { id: "c1", source: "Al-Baqarah", score: 0.03 },
      ],
    },
  };

  it("shows the summary under its AI-written label, apart from the source title", () => {
    renderTechnical(withSummary);

    expect(texts("trace-section-summary-label")).toEqual(["Ringkasan bagian (ditulis AI)"]);
    expect(texts("trace-section-summary-text")).toEqual(["Bab tentang muamalah dan jual beli."]);
    // The summary block is its own element, not the passage's source title.
    const summary = screen.getByTestId("trace-section-summary");
    expect(summary.textContent).not.toContain("Al-Muwatta");
  });

  it("names the summary's language in the English label, since the stored summary stays Indonesian", () => {
    renderTechnical(withSummary, "en");

    // The summary is generated in Indonesian at ingestion, so the English label
    // says so rather than leaving an English heading over a paragraph the reader
    // may not read.
    expect(texts("trace-section-summary-label")).toEqual([
      "Section summary (AI-written, Indonesian)",
    ]);
    // The stored string is rendered verbatim, still in Indonesian.
    expect(texts("trace-section-summary-text")).toEqual(["Bab tentang muamalah dan jual beli."]);
  });

  it("shows nothing for a chunk whose parent carries no summary", () => {
    renderTechnical(frame);

    expect(screen.queryByTestId("trace-section-summary")).toBeNull();
  });

  it("shows one parent section's summary once, not once per sibling row", () => {
    const summary = "Bab tentang muamalah dan jual beli.";
    const siblings: ChatTraceFrame = {
      ...frame,
      technical: {
        ...frame.technical,
        chunks: [
          { id: "c2", parentId: "p1", source: "Al-Muwatta", score: 0.031, sectionSummary: summary },
          { id: "c1", parentId: "p1", source: "Al-Muwatta", score: 0.03, sectionSummary: summary },
          { id: "c3", parentId: "p1", source: "Al-Muwatta", score: 0.02, sectionSummary: summary },
        ],
      },
    };
    renderTechnical(siblings);

    expect(texts("trace-section-summary-text")).toEqual([summary]);
    expect(texts("trace-section-summary-label")).toEqual(["Ringkasan bagian (ditulis AI)"]);
  });

  it("keeps a distinct summary for each parent when rows of two parents render", () => {
    const first = "Bab tentang muamalah dan jual beli.";
    const second = "Ayat tentang keesaan Allah.";
    const twoParents: ChatTraceFrame = {
      ...frame,
      technical: {
        ...frame.technical,
        chunks: [
          { id: "c2", parentId: "p1", source: "Al-Muwatta", score: 0.031, sectionSummary: first },
          { id: "c3", parentId: "p2", source: "Al-Baqarah", score: 0.03, sectionSummary: second },
          { id: "c4", parentId: "p1", source: "Al-Muwatta", score: 0.02, sectionSummary: first },
        ],
      },
    };
    renderTechnical(twoParents);

    expect(texts("trace-section-summary-text")).toEqual([first, second]);
  });
});

/**
 * The deterministic gate's named-surah resolutions render in the technical
 * layer from the frame the server derived: the label the answer wrote beside
 * the corpus labels the gate compared it as, in the panel's locale.
 */
describe("TracePanel — the citations the gate resolved", () => {
  const withResolutions = (
    citationResolutions: NonNullable<ChatTraceFrame["technical"]["citationResolutions"]>,
  ) =>
    ({ ...frame, technical: { ...frame.technical, citationResolutions } }) satisfies ChatTraceFrame;

  it("renders the written label beside the numeric label the gate compared it as", () => {
    renderTechnical(withResolutions([{ written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] }]));

    expect(screen.getByTestId("trace-citation-resolutions").textContent).toContain(
      "Sitasi yang diselesaikan",
    );
    expect(texts("trace-citation-resolution-written")).toEqual(["QS. al-Baqarah:286"]);
    expect(texts("trace-citation-resolution-labels")).toEqual(["QS. 2:286"]);
  });

  it("renders every label a range compared as, with the English heading", () => {
    renderTechnical(
      withResolutions([{ written: "QS. Al-Baqarah:255-256", labels: ["QS. 2:255", "QS. 2:256"] }]),
      "en",
    );

    expect(screen.getByTestId("trace-citation-resolutions").textContent).toContain(
      "Citations resolved",
    );
    expect(texts("trace-citation-resolution-written")).toEqual(["QS. Al-Baqarah:255-256"]);
    expect(texts("trace-citation-resolution-labels")).toEqual(["QS. 2:255 · QS. 2:256"]);
  });

  it("renders no block when the frame carries no resolution", () => {
    renderTechnical(frame);

    expect(screen.queryByTestId("trace-citation-resolutions")).toBeNull();
  });
});
