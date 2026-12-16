// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type { AdminFeedbackItem } from "@app/contracts";
import { exportFilenameOf } from "../../lib/admin-client";
import { renderApp } from "../app-test-utils";

/**
 * The feedback review queue as an operator meets it, mounted on the real route tree:
 * a pending report reads with its category and question, accepting records the
 * decision and the list comes back with the new badge, a rejection cannot be sent
 * without a reason, and the export downloads the filtered set under the server's
 * filename.
 *
 * The stub keeps the same state a server would: the review response changes the row
 * the next list read answers with, so a UI that never refetched would show the
 * accepted badge only by accident.
 */
const REPORT_ID = "33333333-3333-4333-8333-333333333333";
const TRACE_ID = "11111111-1111-4111-8111-111111111111";
const MESSAGE_ID = "22222222-2222-4222-8222-222222222222";

const pendingReport: AdminFeedbackItem = {
  id: REPORT_ID,
  createdAt: 1_700_000_000_000,
  status: "pending",
  rating: "down",
  category: "wrong_citation",
  anchorType: "citation",
  anchorId: "QS. 2:255",
  freeText: "Ayat ini tidak mendukung pertanyaan saya.",
  reviewedAt: null,
  reviewReason: null,
  messageId: MESSAGE_ID,
  traceId: TRACE_ID,
  question: "Apa dalil keutamaan membaca Al-Quran?",
  answer: "Dalilnya adalah QS. 2:255 yang menyebut ayat kursi.",
};

type Report = AdminFeedbackItem;

type StubOptions = {
  authenticated?: boolean;
  reports?: readonly Report[];
  /** The review write is refused, as the route refuses a reasonless rejection. */
  failReview?: boolean;
  /** The filtered total the export document reports, when it is larger than the file. */
  exportTotal?: number;
};

function listOf(reports: readonly Report[]) {
  return { items: reports, total: reports.length, page: 1, pageSize: 25 };
}

/** The download's filename and href, captured where the browser would save it. */
const downloads: string[] = [];

function stubFeedbackApi({
  authenticated = true,
  reports = [pendingReport],
  failReview = false,
  exportTotal = 1,
}: StubOptions = {}) {
  let list = listOf(reports);
  const fetchFn = vi.fn(async (url: string | URL, init?: RequestInit) => {
    const href = String(url);
    const method = init?.method ?? "GET";
    if (href.startsWith("/v1/admin/session")) {
      return Response.json({ authenticated, csrfToken: "csrf-1" });
    }
    if (!authenticated) return Response.json({ error: "unauthorized" }, { status: 401 });
    // The export is registered before the list: both share a prefix.
    if (href.startsWith("/v1/admin/feedback/export")) {
      return new Response(
        JSON.stringify({
          generatedAt: 1_700_000_200_000,
          count: 1,
          total: exportTotal,
          truncated: exportTotal > 1,
          filters: { status: "pending" },
          items: [{ report: list.items[0], trace: null, passages: {}, traceError: "missing" }],
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            "Content-Disposition": 'attachment; filename="kajianq-feedback-2026-07-01.json"',
          },
        },
      );
    }
    if (href.startsWith("/v1/admin/feedback/summary")) {
      // The header counts the whole queue, so it is derived from the same state the
      // list answers with: accepting a report must move both.
      const count = (status: Report["status"]) =>
        list.items.filter((item) => item.status === status).length;
      const pending = count("pending");
      return Response.json({
        total: list.items.length,
        byStatus: {
          pending,
          accepted: count("accepted"),
          rejected: count("rejected"),
        },
        pendingByCategory: pending === 0 ? {} : { wrong_citation: pending },
        oldestAt: pending === 0 ? null : 1_700_000_000_000,
        reportedInWindow: list.items.length,
      });
    }
    if (method === "POST" && /\/v1\/admin\/feedback\/[^/]+\/review$/.test(href)) {
      if (failReview) return Response.json({ error: "invalid_request" }, { status: 400 });
      const body = JSON.parse(String(init?.body)) as {
        status: Report["status"];
        reason?: string;
      };
      const current = list.items[0] as Report;
      list = {
        ...list,
        items: [
          {
            ...current,
            status: body.status,
            reviewedAt: 1_700_000_100_000,
            reviewReason: body.reason ?? null,
          },
        ],
      };
      return Response.json(list.items[0]);
    }
    if (href.startsWith("/v1/admin/feedback")) return Response.json(list);
    if (href.startsWith("/v1/admin/traces")) {
      return Response.json({ items: [], total: 0, page: 1, pageSize: 20 });
    }
    return new Response(null, { status: 404 });
  });
  vi.stubGlobal("fetch", fetchFn);
  return fetchFn;
}

function requestsMatching(fetchFn: ReturnType<typeof stubFeedbackApi>, fragment: string) {
  return fetchFn.mock.calls.filter(([url]) => String(url).includes(fragment));
}

/** Mount the real /admin route, signed in, on the feedback tab. */
async function openQueue() {
  await renderApp("/admin");
  fireEvent.click(await screen.findByTestId("admin-tab-feedback"));
}

beforeEach(() => {
  // jsdom has no object URLs; the download is what the component asks the browser
  // to save, so the test captures the anchor instead of a file on disk.
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:feedback-export"),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() });
  vi.spyOn(HTMLElement.prototype, "click").mockImplementation(function (this: HTMLElement) {
    if (this instanceof HTMLAnchorElement) downloads.push(`${this.download}|${this.href}`);
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  downloads.length = 0;
  delete (URL as unknown as { createObjectURL?: unknown }).createObjectURL;
  delete (URL as unknown as { revokeObjectURL?: unknown }).revokeObjectURL;
});

describe("admin feedback queue", () => {
  it("lists a pending report with its category, question and trace link", async () => {
    stubFeedbackApi();
    await openQueue();

    const row = await screen.findByTestId(`admin-feedback-${REPORT_ID}`);
    // Indonesian-first copy: the wire category and the review state read as words.
    expect(within(row).getByText("Sitasi salah")).toBeTruthy();
    expect(within(row).getByText("Menunggu")).toBeTruthy();
    expect(within(row).getByText("Tidak membantu")).toBeTruthy();
    expect(within(row).getByText(pendingReport.question)).toBeTruthy();

    fireEvent.click(row);
    const detail = await screen.findByTestId("admin-feedback-detail");
    expect(within(detail).getByTestId("admin-feedback-answer").textContent).toBe(
      pendingReport.answer,
    );
    expect(within(detail).getByTestId("admin-feedback-free-text").textContent).toBe(
      pendingReport.freeText,
    );
    expect(within(detail).getByTestId("admin-feedback-anchor").textContent).toContain(
      "Sitasi QS. 2:255",
    );
    expect(within(detail).getByTestId("admin-feedback-decision").textContent).toContain(
      "Belum ada keputusan",
    );
    // The link is the trace browser's own deep link, not a second URL scheme.
    expect(within(detail).getByTestId("admin-feedback-open-trace").getAttribute("href")).toBe(
      `/admin?trace=${TRACE_ID}`,
    );
  });

  it("offers the live write categories in the filter, never the retired one", async () => {
    stubFeedbackApi();
    await openQueue();

    const select = (await screen.findByTestId(
      "admin-feedback-filter-category",
    )) as HTMLSelectElement;
    expect(
      [...select.options].map((option) => ({ value: option.value, label: option.textContent })),
    ).toEqual([
      { value: "", label: "apa saja" },
      { value: "wrong_citation", label: "Sitasi salah" },
      { value: "irrelevant_chunk", label: "Cuplikan tidak relevan" },
      { value: "bad_translation", label: "Terjemahan buruk" },
      { value: "questionable_grade", label: "Derajat dipertanyakan" },
    ]);
  });

  it("labels a report stored under the retired machine-translation category", async () => {
    stubFeedbackApi({
      reports: [
        {
          ...pendingReport,
          category: "bad_machine_translation",
          anchorType: "translation",
        },
      ],
    });
    await openQueue();

    const row = await screen.findByTestId(`admin-feedback-${REPORT_ID}`);
    // The retired value is no longer offered for new reports, but a stored row
    // still reads under its own label — never as a blank cell or an unknown word.
    expect(within(row).getByText("Terjemahan mesin buruk")).toBeTruthy();
  });

  it("summarises the whole queue and moves the counts with a decision", async () => {
    stubFeedbackApi();
    await openQueue();

    const pending = await screen.findByTestId("admin-feedback-summary-pending");
    expect(within(pending).getByText("Menunggu")).toBeTruthy();
    expect(within(pending).getByText("1")).toBeTruthy();
    expect(screen.getByTestId("admin-feedback-summary-age").textContent).toContain(
      "Tertua menunggu",
    );
    expect(screen.getByTestId("admin-feedback-summary-breakdown").textContent).toContain(
      "Sitasi salah",
    );

    fireEvent.click(await screen.findByTestId(`admin-feedback-${REPORT_ID}`));
    fireEvent.click(await screen.findByTestId("admin-feedback-accept"));

    await waitFor(() =>
      expect(
        within(screen.getByTestId("admin-feedback-summary-pending")).getByText("0"),
      ).toBeTruthy(),
    );
    expect(
      within(screen.getByTestId("admin-feedback-summary-accepted")).getByText("1"),
    ).toBeTruthy();
  });

  it("accepts with no reason and refetches the list to the accepted state", async () => {
    const fetchFn = stubFeedbackApi();
    await openQueue();

    fireEvent.click(await screen.findByTestId(`admin-feedback-${REPORT_ID}`));
    fireEvent.click(await screen.findByTestId("admin-feedback-accept"));

    await waitFor(() => expect(requestsMatching(fetchFn, "/review")).toHaveLength(1));
    const [url, init] = requestsMatching(fetchFn, "/review")[0] as [string, RequestInit];
    expect(String(url)).toBe(`/v1/admin/feedback/${REPORT_ID}/review`);
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({ status: "accepted" });
    expect((init as RequestInit).headers).toEqual({
      "Content-Type": "application/json",
      "X-CSRF-Token": "csrf-1",
    });

    // The refetch is what puts the new badge on the list; a UI that only repainted
    // its own copy would never make this second read.
    await waitFor(() =>
      expect(requestsMatching(fetchFn, "/v1/admin/feedback?").length).toBeGreaterThanOrEqual(2),
    );
    await waitFor(() => {
      expect(
        screen.getByTestId(`admin-feedback-status-${REPORT_ID}`).getAttribute("data-status"),
      ).toBe("accepted");
    });
    expect(screen.getByTestId("admin-feedback-detail-status").textContent).toBe("Diterima");
  });

  it("keeps the reject button disabled until a reason is typed, then sends it", async () => {
    const fetchFn = stubFeedbackApi();
    await openQueue();

    fireEvent.click(await screen.findByTestId(`admin-feedback-${REPORT_ID}`));
    const reject = (await screen.findByTestId("admin-feedback-reject")) as HTMLButtonElement;
    expect(reject.disabled).toBe(true);

    fireEvent.change(screen.getByTestId("admin-feedback-reason"), {
      target: { value: "Sitasi ini tidak mendukung klaim jawaban." },
    });
    expect(reject.disabled).toBe(false);
    fireEvent.click(reject);

    await waitFor(() => expect(requestsMatching(fetchFn, "/review")).toHaveLength(1));
    const [, init] = requestsMatching(fetchFn, "/review")[0] as [string, RequestInit];
    expect(JSON.parse(String((init as RequestInit).body))).toEqual({
      status: "rejected",
      reason: "Sitasi ini tidak mendukung klaim jawaban.",
    });
    await waitFor(() =>
      expect(screen.getByTestId("admin-feedback-detail-status").textContent).toBe("Ditolak"),
    );
    // The reason the operator wrote is the one the detail reads back.
    expect(screen.getByTestId("admin-feedback-decision").textContent).toContain(
      "Sitasi ini tidak mendukung klaim jawaban.",
    );
  });

  it("says the decision was not saved when the write is refused", async () => {
    stubFeedbackApi({ failReview: true });
    await openQueue();

    fireEvent.click(await screen.findByTestId(`admin-feedback-${REPORT_ID}`));
    fireEvent.click(await screen.findByTestId("admin-feedback-accept"));

    expect((await screen.findByTestId("admin-feedback-review-error")).textContent).toBe(
      "Keputusan itu tidak tersimpan. Coba lagi.",
    );
    // A refused write changes nothing: the row is still pending.
    expect(screen.getByTestId("admin-feedback-detail-status").textContent).toBe("Menunggu");
  });

  it("exports the current filters and saves the server's filename", async () => {
    const fetchFn = stubFeedbackApi();
    await openQueue();
    await screen.findByTestId("admin-feedback-list");

    fireEvent.change(screen.getByTestId("admin-feedback-filter-status"), {
      target: { value: "pending" },
    });
    await waitFor(() =>
      expect(
        fetchFn.mock.calls.some(
          ([url]) => String(url) === "/v1/admin/feedback?status=pending&page=1&pageSize=25",
        ),
      ).toBe(true),
    );

    fireEvent.click(screen.getByTestId("admin-feedback-export"));

    await waitFor(() => expect(requestsMatching(fetchFn, "/export")).toHaveLength(1));
    const [url] = requestsMatching(fetchFn, "/export")[0] as [string, RequestInit];
    expect(String(url)).toBe("/v1/admin/feedback/export?status=pending");
    // The export is the filtered set, never a page of it.
    expect(String(url)).not.toContain("page=");
    await waitFor(() =>
      expect(downloads).toEqual(["kajianq-feedback-2026-07-01.json|blob:feedback-export"]),
    );
    expect((await screen.findByTestId("admin-feedback-export-done")).textContent).toContain(
      "1 laporan",
    );
  });

  it("warns from the file's own truncated flag, not the list's total", async () => {
    stubFeedbackApi({ exportTotal: 3 });
    await openQueue();
    await screen.findByTestId("admin-feedback-list");

    fireEvent.click(screen.getByTestId("admin-feedback-export"));

    const partial = await screen.findByTestId("admin-feedback-export-partial");
    // The document says it holds one of three; the warning comes from the file, so a
    // saved copy read offline says the same thing.
    expect(partial.textContent).toContain("1");
    expect(partial.textContent).toContain("3");
  });

  it("names the export from the header, or falls back to the queue's own name", () => {
    expect(exportFilenameOf('attachment; filename="kajianq-feedback-2026-07-01.json"')).toBe(
      "kajianq-feedback-2026-07-01.json",
    );
    expect(exportFilenameOf(null)).toBe("kajianq-feedback-export.json");
  });

  it("says the queue is empty when no report was ever submitted", async () => {
    stubFeedbackApi({ reports: [] });
    await openQueue();
    expect((await screen.findByTestId("admin-feedback-empty")).textContent).toBe(
      "Belum ada laporan yang masuk.",
    );
  });
});
