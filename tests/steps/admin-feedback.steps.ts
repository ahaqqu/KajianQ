import { createBdd } from "playwright-bdd";
import { expect, type Page } from "@playwright/test";

/**
 * Admin feedback queue BDD.
 *
 * The sign-in and the guard are real (the steps live with the trace feature); only
 * the queue's own endpoints are stubbed, because the e2e host has no database. The
 * stub is stateful in one place on purpose: after a decision the page refetches the
 * list, and a stub that kept answering `pending` would make a correct page look
 * broken.
 *
 * The export is checked by its request and the count the page reports, not by a saved
 * file: Chromium cancels a blob download in a headless context, and the document
 * itself is the route suite's subject.
 */
const { Given, When, Then } = createBdd();

const REPORT_ID = "55555555-5555-4555-8555-555555555555";
const MESSAGE_ID = "66666666-6666-4666-8666-666666666666";
const TRACE_ID = "77777777-7777-4777-8777-777777777777";

const totals = {
  tokensIn: 12,
  tokensOut: 34,
  latencyMs: 900,
  costMicroUsd: 42,
  estimated: false,
};

/** One answer in the trace list: what the sign-in step waits for. */
const traceItem = {
  traceId: TRACE_ID,
  messageId: MESSAGE_ID,
  createdAt: 1_700_000_000_000,
  question: "What does this term mean?",
  answer: "The term is explained in the first part.",
  models: [],
  refused: false,
  filterRelaxed: false,
  totals,
};

const report = {
  id: REPORT_ID,
  createdAt: 1_700_000_000_000,
  status: "pending",
  rating: "down",
  category: "wrong_citation",
  anchorType: "citation",
  anchorId: "vol. 2, p. 14",
  freeText: "the note flags the wrong passage",
  reviewedAt: null as number | null,
  reviewReason: null as string | null,
  messageId: MESSAGE_ID,
  traceId: TRACE_ID,
  question: "What does this term mean?",
  answer: "The term is explained in the first part.",
};

let current = { ...report };

async function stubFeedbackQueue(page: Page): Promise<void> {
  current = { ...report };
  await page.route("**/v1/admin/traces**", async (route) => {
    await route.fulfill({
      json: { items: [traceItem], page: 1, pageSize: 20, total: 1 },
    });
  });
  await page.route("**/v1/admin/feedback**", async (route) => {
    const url = new URL(route.request().url());
    const segments = url.pathname.split("/").filter(Boolean);
    const last = segments.at(-1);
    if (last === "export") {
      await route.fulfill({
        headers: { "content-disposition": 'attachment; filename="kajianq-feedback.json"' },
        json: {
          generatedAt: 1_700_000_000_000,
          count: 1,
          total: 1,
          truncated: false,
          filters: {},
          items: [{ report: current, trace: null, passages: {}, traceError: "missing" }],
        },
      });
      return;
    }
    if (last === "summary") {
      // The header counts the whole queue, from the same state the list answers with.
      const pending = current.status === "pending" ? 1 : 0;
      await route.fulfill({
        json: {
          total: 1,
          byStatus: {
            pending,
            accepted: current.status === "accepted" ? 1 : 0,
            rejected: 0,
          },
          pendingByCategory: pending === 1 ? { wrong_citation: 1 } : {},
          oldestAt: pending === 1 ? current.createdAt : null,
          reportedInWindow: 1,
        },
      });
      return;
    }
    if (last === "review") {
      const body = route.request().postDataJSON() as {
        status: "accepted" | "rejected";
        reason?: string;
      };
      current = {
        ...current,
        status: body.status,
        reviewReason: body.reason ?? null,
        reviewedAt: 1_700_000_100_000,
      };
      await route.fulfill({ json: current });
      return;
    }
    if (segments.at(-2) === "feedback") {
      await route.fulfill({ json: current });
      return;
    }
    await route.fulfill({
      json: { items: [current], page: 1, pageSize: 25, total: 1 },
    });
  });
}

Given("the feedback queue is stubbed", async ({ page }) => {
  await stubFeedbackQueue(page);
});

When("I open the feedback tab", async ({ page }) => {
  await page.getByTestId("admin-tab-feedback").click();
  await expect(page.getByTestId("admin-feedback-filters")).toBeVisible();
});

Then("I see the pending report with its category and question", async ({ page }) => {
  const row = page.getByTestId(`admin-feedback-${REPORT_ID}`);
  await expect(row).toBeVisible();
  await expect(page.getByTestId(`admin-feedback-status-${REPORT_ID}`)).toHaveText("Menunggu");
  await expect(row).toContainText("Sitasi salah");
  await expect(row).toContainText("What does this term mean?");
});

Then("the summary shows one report waiting", async ({ page }) => {
  const tile = page.getByTestId("admin-feedback-summary-pending");
  await expect(tile).toContainText("Menunggu");
  await expect(tile).toContainText("1");
  await expect(page.getByTestId("admin-feedback-summary-age")).toContainText("Tertua menunggu");
});

When("I open the pending report", async ({ page }) => {
  await page.getByTestId(`admin-feedback-${REPORT_ID}`).click();
  await expect(page.getByTestId("admin-feedback-detail")).toBeVisible();
});

When("I accept the report with the note {string}", async ({ page }, note: string) => {
  await page.getByTestId(`admin-feedback-${REPORT_ID}`).click();
  await page.getByTestId("admin-feedback-reason").fill(note);
  await page.getByTestId("admin-feedback-accept").click();
});

Then("the report shows as accepted", async ({ page }) => {
  await expect(page.getByTestId(`admin-feedback-status-${REPORT_ID}`)).toHaveText("Diterima");
});

Then("the reject action is unavailable", async ({ page }) => {
  await expect(page.getByTestId("admin-feedback-reject")).toBeDisabled();
});

When("I type the reason {string}", async ({ page }, reason: string) => {
  await page.getByTestId("admin-feedback-reason").fill(reason);
});

Then("the reject action is available", async ({ page }) => {
  await expect(page.getByTestId("admin-feedback-reject")).toBeEnabled();
});

When("I export the queue", async ({ page }) => {
  await expect(page.getByTestId("admin-feedback-export")).toBeEnabled();
  await page.getByTestId("admin-feedback-export").click();
});

Then("the export reports one report", async ({ page }) => {
  // The page's own count, from the document the server answered with.
  await expect(page.getByTestId("admin-feedback-export-done")).toContainText("1");
});
