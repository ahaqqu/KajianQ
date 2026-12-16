// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import type { ChatCitation, ChatSessionMessage } from "@app/contracts";
import { citationFrameOf } from "@app/kajianq-domain/test-utils/citation-frame";
import type { GroundedPassage } from "@app/kajianq-domain/test-utils/citation-frame";
import { withTextLayers } from "@app/kajianq-domain/test-utils/text-layers";
import { LocaleCtx } from "../../lib/i18n";
import { CitationSheet } from "./CitationSheet";
import { MessageCard } from "./MessageCard";

// React 19 + vitest: mark the environment for act() (testing-library's flushes).
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/**
 * The citation sheet's per-chain view (spec §9.5).
 *
 * The invariant: the sheet shows the transmission evidence the trace recorded —
 * every row, in the record's order, each with its own grade, its grader and its
 * Arabic sanad — and it never flattens that to one badge. A passage whose chains
 * disagree must read as disagreement; a single badge would be the v1 claim this
 * change removes.
 */

const BASE: ChatCitation = {
  label: "HR. Bukhari no. 1",
  carrier: "chunk-1",
  arabic: "حدثنا",
  machineTranslated: false,
  source: "HR. Bukhari",
};

function renderSheet(citation: ChatCitation, locale: "id" | "en" = "id") {
  render(
    createElement(
      LocaleCtx.Provider,
      { value: locale },
      createElement(CitationSheet, { citation, onClose: () => {} }),
    ),
  );
}

const texts = (testId: string): (string | null)[] =>
  screen.queryAllByTestId(testId).map((node) => node.textContent);

describe("CitationSheet — per-chain transmission evidence", () => {
  it("renders every stored row with its own grade, grader and Arabic sanad", () => {
    renderSheet({
      ...BASE,
      chains: [
        {
          narrators: [
            { id: "n1", nameAr: "نافع" },
            { id: "n2", nameAr: "ابن عمر" },
          ],
          grade: "sahih",
          grader: "al-bukhari",
        },
        {
          narrators: [{ id: "n1", nameAr: "نافع" }],
          grade: "dhaif",
          grader: "al-daraqutni",
        },
      ],
    });

    expect(texts("citation-chain")).toHaveLength(2);
    // Both grades render, including the weak one the flattened model would hide
    // behind the stronger chain: the sheet never picks the best row.
    expect(texts("grade-badge")).toEqual(["sahih", "dhaif"]);
    expect(texts("citation-grader")).toEqual(["penilai: al-bukhari", "penilai: al-daraqutni"]);
    // The sanad section is labelled like every other section of the sheet.
    expect(screen.getAllByText("Jalur periwayatan")).toHaveLength(1);
    // The sanad renders in the record's order, not sorted or deduped.
    const sanads = screen.getAllByTestId("citation-sanad");
    expect(sanads[0]?.getAttribute("dir")).toBe("rtl");
    expect(sanads[0]?.textContent).toBe("نافع < ابن عمر");
    expect(sanads[1]?.textContent).toBe("نافع");
  });

  it("marks an unread passage and suppresses its flattened grade", () => {
    renderSheet({ ...BASE, grade: "sahih", chainsUnread: true });
    // The read never covered this passage, so its flat grade is not evidence: the
    // sheet has to say the chains were not read and show no verdict at all.
    expect(texts("grade-badge")).toEqual([]);
    expect(texts("citation-chains-unread")[0]).toContain("tidak dibaca");
  });

  it("shows no flat grade badge when the chains are present", () => {
    renderSheet({
      ...BASE,
      grade: "sahih",
      chains: [
        { narrators: [{ id: "n1", nameAr: "نافع" }], grade: "dhaif", grader: "al-daraqutni" },
      ],
    });

    // The flattened field would read "sahih" beside a dhaif chain — exactly the
    // upgrade this view must not present.
    expect(texts("grade-badge")).toEqual(["dhaif"]);
  });

  it("keeps the flat grade for a citation whose run recorded no chain", () => {
    renderSheet({ ...BASE, grade: "dhaif" });
    expect(texts("grade-badge")).toEqual(["dhaif"]);
    expect(screen.queryByTestId("citation-chains")).toBeNull();
  });

  it("says a row is ungraded rather than borrowing another row's grade", () => {
    renderSheet({
      ...BASE,
      chains: [
        { narrators: [{ id: "n1", nameAr: "نافع" }], grade: "sahih", grader: "al-bukhari" },
        { narrators: [{ id: "n2", nameAr: "ابن عمر" }] },
      ],
    });

    expect(texts("citation-chain-ungraded")).toEqual(["tanpa penilaian"]);
    // An unresolved narrator keeps its id: the chain is never shortened to the
    // narrators whose names resolved.
  });

  it("says a bounded list is a prefix, and keeps an unresolved narrator's id", () => {
    renderSheet({
      ...BASE,
      chains: [
        { narrators: [{ id: "n1" }], grade: "hasan", grader: "al-tirmidhi", moreMayExist: true },
      ],
    });

    expect(texts("citation-chain-truncated")).toEqual(["sanad lain tidak ditampilkan"]);
    expect(screen.getByTestId("citation-sanad").textContent).toBe("n1");
  });
});

/**
 * The numbering edition (ADR-0067): a hadith number is only checkable when the
 * reader knows which edition produced it. The caption names the corpus edition
 * (derived from sunnah.com) and says other printed editions may differ; it is
 * scoped to hadith citations, because a Quran or kitab address carries no
 * hadith number to qualify.
 */
describe("CitationSheet — the hadith numbering-edition caption", () => {
  it("names the corpus edition and the differing printed editions in Indonesian", () => {
    renderSheet(BASE);
    const caption = screen.getByTestId("citation-edition");
    expect(caption.textContent).toContain("fawazahmed0/hadith-api");
    expect(caption.textContent).toContain("sunnah.com");
    expect(caption.textContent).toContain("edisi cetak lain");
    // The caveat is the caption's load-bearing claim: another printed edition
    // may number the same hadith differently.
    expect(caption.textContent).toMatch(/nomor yang berbeda/);
  });

  it("renders the English copy under the English locale", () => {
    renderSheet(BASE, "en");
    const caption = screen.getByTestId("citation-edition");
    expect(caption.textContent).toContain("corpus edition");
    expect(caption.textContent).toContain("other printed editions");
    expect(caption.textContent).toContain("number them differently");
  });

  it("shows no hadith-numbering caption on a non-hadith citation", () => {
    // A numbering caveat on a verse would be a provenance claim about a number
    // the citation does not carry.
    renderSheet({ ...BASE, label: "QS. 2:255", source: "Al-Baqarah" });
    expect(screen.queryByTestId("citation-edition")).toBeNull();
  });

  it("keeps the caption beside the per-chain evidence it qualifies", () => {
    renderSheet({
      ...BASE,
      chains: [{ narrators: [{ id: "n1", nameAr: "نافع" }], grade: "sahih", grader: "al-bukhari" }],
    });
    expect(screen.getByTestId("citation-edition")).toBeTruthy();
    expect(screen.getByTestId("citation-chain")).toBeTruthy();
  });
});

describe("CitationSheet — machine provenance", () => {
  it("shows no machine label under a human translation", () => {
    renderSheet({
      ...BASE,
      label: "QS. 2:255",
      translation: "Allah, tidak ada tuhan selain Dia.",
      machineTranslated: false,
    });
    expect(screen.getByTestId("citation-translation")).toBeTruthy();
    expect(screen.queryByTestId("citation-mt-label")).toBeNull();
  });

  it("shows the machine label only when the citation claims machine provenance", () => {
    renderSheet({
      ...BASE,
      label: "QS. 2:255",
      translation: "Allah, tidak ada tuhan selain Dia.",
      machineTranslated: true,
    });
    expect(screen.getByTestId("citation-mt-label").textContent).toContain(
      "Terjemahan mesin — lihat teks Arab asli",
    );
  });
});

/**
 * The sheet's footer flags come from MessageCard. A chained passage must offer a
 * grade flag per rendered row and no flat-grade flag: the flat anchor cannot name
 * which sanad the reader disputes, so the server could not resolve it to a row.
 */
describe("MessageCard — a chained citation's grade flags name their rows", () => {
  const MESSAGE: ChatSessionMessage = {
    id: "m1",
    role: "assistant",
    content: "Hadits [HR. Bukhari no. 1].",
    createdAt: 1,
    citations: {
      messageId: "m1",
      refusal: false,
      dhaifWarning: false,
      occurrences: [
        {
          label: "HR. Bukhari no. 1",
          carrier: BASE.carrier,
          start: "Hadits [".length,
          end: "Hadits [HR. Bukhari no. 1".length,
        },
      ],
      citations: [
        {
          ...BASE,
          grade: "sahih",
          chains: [
            {
              narrators: [{ id: "n1", nameAr: "نافع" }],
              grade: "sahih",
              grader: "al-bukhari",
            },
            {
              narrators: [{ id: "n2", nameAr: "ابن عمر" }],
              grade: "dhaif",
              grader: "al-daraqutni",
            },
          ],
        },
      ],
    },
  };

  it("renders one flag per chain row and none for the flattened grade", () => {
    render(
      createElement(
        LocaleCtx.Provider,
        { value: "id" },
        createElement(MessageCard, { message: MESSAGE, persisted: true }),
      ),
    );
    fireEvent.click(screen.getByTestId("citation-chip"));
    expect(screen.getByTestId("flag-chain-0")).toBeTruthy();
    expect(screen.getByTestId("flag-chain-1")).toBeTruthy();
    expect(screen.queryByTestId("flag-grade")).toBeNull();
  });
});

/** The citation frame MessageCard renders for one grounded QS. 2:255 passage. */
function translatedMessage(options: {
  translation?: string;
  machineTranslated: boolean;
}): ChatSessionMessage {
  const textAr = "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ";
  const label = "QS. 2:255";
  const translation = options.translation ?? null;
  const passage: GroundedPassage = {
    chunk: {
      id: BASE.carrier,
      text: textAr,
      metadata: withTextLayers({ citation: label }, textAr, translation),
    },
    citation: {
      arabic: textAr,
      machineTranslated: options.machineTranslated,
      ...(translation !== null ? { translation } : {}),
    },
  };
  const answer = "Ayat [QS. 2:255].";
  return {
    id: "m1",
    role: "assistant",
    content: answer,
    createdAt: 1,
    citations: {
      messageId: "m1",
      refusal: false,
      dhaifWarning: false,
      ...citationFrameOf(answer, [passage]),
    },
  };
}

function renderTranslatedCard(options: { translation?: string; machineTranslated: boolean }): void {
  render(
    createElement(
      LocaleCtx.Provider,
      { value: "id" },
      createElement(MessageCard, { message: translatedMessage(options), persisted: true }),
    ),
  );
  fireEvent.click(screen.getByTestId("citation-chip"));
}

describe("MessageCard — the bad-translation flag follows the stored translation", () => {
  it("offers the flag for a human translation with no machine provenance", () => {
    renderTranslatedCard({
      translation: "Allah, tidak ada tuhan selain Dia.",
      machineTranslated: false,
    });
    expect(screen.getByTestId("flag-translation").textContent).toContain("Terjemahan buruk");
  });

  it("offers no translation flag when the citation carries no translation", () => {
    renderTranslatedCard({ machineTranslated: false });
    expect(screen.getByTestId("flag-citation")).toBeTruthy();
    expect(screen.queryByTestId("flag-translation")).toBeNull();
  });

  it("posts the bad_translation category for a human translation", async () => {
    const posts: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      posts.push({ url, body });
      if (url !== "/v1/feedback") return new Response(null, { status: 404 });
      return Response.json({
        id: "fb-1",
        messageId: "m1",
        rating: "down",
        anchor: body?.anchor ?? null,
        status: "pending",
      });
    });
    localStorage.setItem("kajianq.consent", "store");
    localStorage.setItem("kajianq.auth.token", "tok-test");
    renderTranslatedCard({
      translation: "Allah, tidak ada tuhan selain Dia.",
      machineTranslated: false,
    });
    fireEvent.click(screen.getByTestId("flag-translation"));
    await waitFor(() => expect(posts.some((post) => post.url === "/v1/feedback")).toBe(true));
    expect(posts.find((post) => post.url === "/v1/feedback")?.body).toEqual({
      messageId: "m1",
      anchor: {
        type: "translation",
        category: "bad_translation",
        id: "QS. 2:255",
        carrier: BASE.carrier,
      },
    });
    await screen.findByTestId("flag-translation-sent");
  });
});
