import { createBdd } from "playwright-bdd";
import { expect, type Page } from "@playwright/test";
import { E2E_ADMIN_PASSWORD } from "../support/admin-fixture";

/**
 * Admin Trace browser BDD.
 *
 * The sign-in is REAL: the page's probe, the CSRF bootstrap, the credential check
 * against `ADMIN_PASSWORD` and the cookie all run against the serving API — the suite
 * only stubs the trace data, which needs a database the e2e server does not have. So
 * the "closed until signed in" scenarios prove the deployed guard, not a fixture.
 *
 * Sign-out is exercised on both branches. The host has no database, so its own DELETE
 * answers 503 and that scenario is real: the page must keep the operator signed in and
 * say the sign-out failed. The 204 branch cannot happen on this host, so it is driven by
 * answering the DELETE with the 204 a migrated host sends — the cookie deletion included —
 * while store-backed revocation is covered by the route-integration suite and the
 * real-Postgres contract suite.
 *
 * This feature is tagged `@local` and filtered out of an external `E2E_BASE_URL` run by
 * `playwright.config.ts`: it drives an embedded host that the config boots with the
 * fixture credential below, so against an external host it would fail on a credential
 * and fixture rows that host does not have.
 */
const { Given, When, Then } = createBdd();

const PASSWORD = E2E_ADMIN_PASSWORD;

/** The session cookie's path and name, as `apps/api/src/lib/admin-auth.ts` sets them:
 * the 204 stub must delete the same cookie the server would. */
const ADMIN_COOKIE_PATH = "/v1/admin";
const ADMIN_COOKIE = "kajianq_admin";

const RULING_TRACE = "11111111-1111-4111-8111-111111111111";
const RULING_MESSAGE = "22222222-2222-4222-8222-222222222222";
const RIBA_TRACE = "33333333-3333-4333-8333-333333333333";
const RIBA_MESSAGE = "44444444-4444-4444-8444-444444444444";

const totals = {
  tokensIn: 12,
  tokensOut: 34,
  latencyMs: 900,
  costMicroUsd: 42,
  estimated: false,
};

const rulingItem = {
  traceId: RULING_TRACE,
  messageId: RULING_MESSAGE,
  createdAt: 1_700_000_000_000,
  question: "Apa itu ayat kursi?",
  answer: "Ayat kursi adalah QS. 2:255.",
  intent: "ruling",
  models: ["embedder-stub", "generator-stub"],
  refused: false,
  filterRelaxed: false,
  totals,
};

const ribaItem = {
  ...rulingItem,
  traceId: RIBA_TRACE,
  messageId: RIBA_MESSAGE,
  question: "Apa itu riba?",
  answer: "Riba adalah tambahan yang diharamkan.",
};

/** The detail's frame: the same shape the chat's Trace panel reads. */
function detailOf(item: typeof rulingItem) {
  return {
    ...item,
    calls: [
      {
        stage: "retriever",
        modelId: "embedder-stub",
        purpose: "embed",
        tokensIn: 8,
        tokensOut: 0,
        latencyMs: 12,
        costMicroUsd: 7,
        // A model the current config does not carry: the mirror half must say so.
        modelConfig: { status: "unresolved", matches: [] },
      },
      {
        stage: "generator",
        modelId: "generator-stub",
        purpose: "generate",
        tokensIn: 4,
        tokensOut: 34,
        latencyMs: 888,
        costMicroUsd: 35,
        // ceil(4×0.25 + 34×1.0) = 35: the configured price accounts for the recorded
        // figure, which is what the consistency line reports.
        modelConfig: {
          status: "consistent",
          matches: [
            {
              provider: "provider-stub",
              roles: ["generator", "reviewer"],
              priceMicroUsdPerMTok: { in: 250_000, out: 1_000_000 },
              computedCostMicroUsd: 35,
              consistent: true,
            },
          ],
        },
      },
    ],
    frame: {
      messageId: item.messageId,
      sources: [{ id: "chunk-1", source: "Al-Baqarah", score: 0.03125 }],
      technical: {
        intent: item.intent,
        subQueries: ["apa itu"],
        chunks: [{ id: "chunk-1", source: "Al-Baqarah", score: 0.03125 }],
        // The frame's roles, matching the calls above: the list's bare ids are a
        // different projection and do not carry them.
        models: [
          { id: "embedder-stub", roles: ["embedding"] },
          { id: "generator-stub", roles: ["generator"] },
        ],
      },
    },
  };
}

/** The trace endpoints only: `/v1/admin/session` is never intercepted. */
async function stubTraceData(page: Page): Promise<void> {
  await page.route("**/v1/admin/traces**", async (route) => {
    const url = new URL(route.request().url());
    const segments = url.pathname.split("/").filter(Boolean);
    const last = segments.at(-1);
    if (last === "raw") {
      const id = segments.at(-2);
      const item = id === RIBA_TRACE ? ribaItem : rulingItem;
      await route.fulfill({
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-disposition": `attachment; filename="trace-${id}.json"`,
        },
        body: JSON.stringify({
          id,
          createdAt: item.createdAt,
          events: [
            { stage: "router", kind: "intent", detail: { intent: "ruling" }, at: 1 },
            {
              stage: "retriever",
              kind: "llm_call",
              detail: { purpose: "embed" },
              cost: {
                modelId: "embedder-stub",
                tokensIn: 8,
                tokensOut: 0,
                latencyMs: 12,
                costMicroUsd: 7,
              },
              at: 2,
            },
          ],
        }),
      });
      return;
    }
    if (last !== "traces") {
      const item = last === RIBA_TRACE ? ribaItem : rulingItem;
      await route.fulfill({ json: detailOf(item) });
      return;
    }
    const text = (url.searchParams.get("q") ?? "").toLowerCase();
    const items = text.includes("riba") ? [ribaItem] : [rulingItem, ribaItem];
    await route.fulfill({
      json: { items, page: 1, pageSize: 20, total: items.length },
    });
  });
}

Given("the admin trace data is stubbed", async ({ page }) => {
  await stubTraceData(page);
});

When("I open the admin surface", async ({ page }) => {
  await page.goto("/admin");
});

Then("I am asked for the admin password", async ({ page }) => {
  await expect(page.getByTestId("admin-password")).toBeVisible();
});

Then("the trace list is not shown", async ({ page }) => {
  await expect(page.getByTestId("admin-traces")).toHaveCount(0);
  await expect(page.getByTestId("admin-detail")).toHaveCount(0);
});

Then("the public home page offers no link to the admin surface", async ({ page }) => {
  await page.goto("/");
  const adminLinks = await page.locator('a[href*="admin"]').count();
  expect(adminLinks).toBe(0);
});

When("I sign in with the admin password", async ({ page }) => {
  // The login meter is per client IP and five a minute (ADR-0064). The admin features
  // sign in more often than one operator would, and Playwright runs files in parallel
  // workers, so each sign-in presents a fresh forwarded address: on this host the
  // harness stands in for the proxy that would set it. The meter's own behaviour is
  // covered by the middleware unit tests.
  const octet = () => 1 + Math.floor(Math.random() * 254);
  await page.context().setExtraHTTPHeaders({
    "CF-Connecting-IP": `10.${octet()}.${octet()}.${octet()}`,
  });
  await page.getByTestId("admin-password").fill(PASSWORD);
  await page.getByTestId("admin-sign-in").click();
  // The list is the proof the session cookie was accepted.
  await expect(page.getByTestId("admin-traces")).toBeVisible();
});

When("I open the first answer in the list", async ({ page }) => {
  await page.getByTestId(`admin-trace-${RULING_MESSAGE}`).click();
  await expect(page.getByTestId("admin-detail")).toBeVisible();
});

Then("I see the answer's tokens, cost and latency", async ({ page }) => {
  await expect(page.getByTestId("admin-totals-tokens")).toHaveText("12 / 34");
  await expect(page.getByTestId("admin-totals-cost")).toHaveText("42");
  await expect(page.getByTestId("admin-totals-latency")).toHaveText("900");
});

Then("I see every provider call, the embedding included", async ({ page }) => {
  const calls = page.getByTestId("admin-calls");
  await expect(calls).toContainText("embedder-stub");
  await expect(calls).toContainText("generator-stub");
});

Then("I see the model identity and cost consistency of every provider call", async ({ page }) => {
  const calls = page.getByTestId("admin-calls");
  // The generation call's mirror half: which provider row publishes the model, the
  // roles it serves, its configured price, and that the price reproduces the cost.
  const generation = calls.getByTestId("admin-call-model-1");
  await expect(generation).toContainText("provider-stub");
  await expect(generation).toContainText("generator, reviewer");
  // The shell is Indonesian-first: the price is formatted in the reader's locale.
  await expect(generation).toContainText("250.000 / 1.000.000");
  await expect(calls.getByTestId("admin-call-consistency-1")).toHaveAttribute(
    "data-status",
    "consistent",
  );
  // The embedding call's model is not in the config, so the surface says that rather
  // than omitting the call or inventing a price.
  await expect(calls.getByTestId("admin-call-consistency-0")).toHaveAttribute(
    "data-status",
    "unresolved",
  );
});

Then("the Trace panel shows the answer's sources", async ({ page }) => {
  await expect(page.getByTestId("trace-body")).toBeVisible();
  await expect(page.getByTestId("trace-sources")).toContainText("Al-Baqarah");
  // Read-only: the panel's feedback flags are a write, and this surface writes
  // nothing. The flags live on the consulted-passage rows inside the technical
  // layer, so the check opens it and sees the row render without its flag.
  await page.getByTestId("trace-tech-toggle").click();
  await expect(page.getByTestId("trace-chunks")).toContainText("Al-Baqarah");
  await expect(page.getByTestId("trace-chunk-flag-chunk-1")).toHaveCount(0);
});

Then("the stored trace downloads as JSON", async ({ page }) => {
  const downloadStarted = page.waitForEvent("download");
  await page.getByTestId("admin-raw-link").click();
  const download = await downloadStarted;
  // The browser received an attachment named after the trace: the link is the
  // stored artifact, not a page that renders it.
  expect(download.suggestedFilename()).toBe(`trace-${RULING_TRACE}.json`);
  // …and the body the session may read is the persisted trace itself.
  const body = await page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: "same-origin" });
    return { status: response.status, text: await response.text() };
  }, `/v1/admin/traces/${RULING_TRACE}/raw`);
  expect(body.status).toBe(200);
  const parsed = JSON.parse(body.text) as { id: string; events: unknown[] };
  expect(parsed.id).toBe(RULING_TRACE);
  expect(parsed.events.length).toBeGreaterThan(0);
});

Then(
  "every admin read answers the same 401, with and without a forged cookie",
  async ({ request }) => {
    // The API client fixture holds no session cookie: the only thing that would let these
    // reads through is the guard, so removing it reddens here (the route then answers 503
    // from the unconfigured store wiring instead of the uniform 401).
    const reads = [
      "/v1/admin/traces",
      `/v1/admin/traces/${RULING_TRACE}`,
      `/v1/admin/traces/${RULING_TRACE}/raw`,
      "/v1/admin/model-config",
    ];
    for (const path of reads) {
      const refused = await request.get(path);
      expect(refused.status(), path).toBe(401);
      expect(await refused.json(), path).toEqual({ error: "unauthorized" });
    }
    // A forged session cookie is the same miss as no cookie at all.
    const forged = await request.get("/v1/admin/traces", {
      headers: { cookie: "kajianq_admin=v1.bogus.bogus" },
    });
    expect(forged.status()).toBe(401);
    expect(await forged.json()).toEqual({ error: "unauthorized" });
  },
);

When("I search the traces for {string}", async ({ page }, text: string) => {
  await page.getByTestId("admin-filter-q").fill(text);
  await page.getByTestId("admin-apply").click();
});

Then("only the answer mentioning riba is listed", async ({ page }) => {
  await expect(page.getByTestId(`admin-trace-${RIBA_MESSAGE}`)).toBeVisible();
  await expect(page.getByTestId(`admin-trace-${RULING_MESSAGE}`)).toHaveCount(0);
});

When("I try to sign out", async ({ page }) => {
  // No store on this host, so the real DELETE answers 503 and keeps the cookie. That is
  // the branch under test: the page must not fall through to the probe (which fails closed
  // with `authenticated:false`) and show a sign-in form over a live session.
  await page.getByTestId("admin-sign-out").click();
  await expect(page.getByTestId("admin-sign-out-failed")).toBeVisible();
});

Then("I am told the sign-out failed and the session may still be active", async ({ page }) => {
  // The copy is Indonesian-first, like the rest of the shell.
  await expect(page.getByTestId("admin-sign-out-failed")).toContainText("Gagal keluar");
});

Then("the trace list is still shown", async ({ page }) => {
  await expect(page.getByTestId("admin-traces")).toBeVisible();
  await expect(page.getByTestId("admin-password")).toHaveCount(0);
});

When("I complete the sign-out against a host that can revoke", async ({ page }) => {
  await page.route("**/v1/admin/session", async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    // The answer a migrated host gives when it can write the revocation: 204 plus the
    // session cookie's deletion. The e2e host has no database, so this is the one branch it
    // cannot produce itself; the page's move to signed-out is what this scenario proves.
    await route.fulfill({
      status: 204,
      headers: {
        "set-cookie": `${ADMIN_COOKIE}=; Path=${ADMIN_COOKIE_PATH}; Max-Age=0; HttpOnly; SameSite=Strict`,
      },
    });
  });
  await page.getByTestId("admin-sign-out").click();
});

Then("the admin session cookie is gone", async ({ page }) => {
  // The cookie the 204 deleted is the only credential: with it gone, the probe that follows
  // answers `authenticated:false` for the honest reason.
  await expect
    .poll(async () =>
      (await page.context().cookies()).some((cookie) => cookie.name === ADMIN_COOKIE),
    )
    .toBe(false);
});
