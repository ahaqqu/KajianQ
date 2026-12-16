import { createMemoryRateLimiter } from "@app/rate";
import { loadProviderConfig, modelConfigEntries } from "@app/infra";
import { createMemoryRagStore } from "@app/kajianq-domain/test-utils/memory-rag-store";
import { runStoreEffect } from "@app/kajianq-domain";
import { describe, expect, it, vi } from "vite-plus/test";
import { createApi } from "../app";
import { ADMIN_API_PREFIX } from "../lib/admin-paths";
import type { AssetFetcher } from "@app/hardening";

/**
 * The admin feedback review queue's routes (spec §4).
 *
 * The invariants under test, in order of severity:
 *
 *  1. **nothing is readable or writable without the credential** — every queue path,
 *     including the bulk export, answers the identical 401;
 *  2. **a decision is recorded, not acted on** — accepting a report stores the state
 *     and the reason and calls nothing: the queue is a manual monthly sweep, and no
 *     report is promoted into the Golden Set;
 *  3. **a rejection carries a reason** — a closed report that says nothing is
 *     indistinguishable from one nobody read, so the route refuses it;
 *  4. **the export is self-describing** — a report whose trace cannot be read still
 *     ships, with the reason, so a reviewer sees the gap instead of a shorter file.
 */

const PASSWORD = "correct horse battery staple";

let currentStore: ReturnType<typeof createMemoryRagStore> | null = null;

vi.mock("../lib/chat-wiring", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/chat-wiring")>();
  return {
    ...actual,
    buildStoreWiring: () => {
      if (currentStore === null) throw new Error("feedback test: no store bound");
      return { fullStore: currentStore, runStore: runStoreEffect };
    },
  };
});

// The database client lives behind the RagStore adapter: these tests never reach one.
vi.mock("pg", () => ({
  Pool: class {
    on(): void {}
    query(): never {
      throw new Error("feedback test: the database must not be reached");
    }
  },
}));

const spaHtml = "<!doctype html><html><body>SPA</body></html>";

function mockAssets(): AssetFetcher {
  return {
    fetch: async () =>
      new Response(spaHtml, { status: 200, headers: { "content-type": "text/html" } }),
  };
}

function adminEnv(): Record<string, unknown> {
  return { ASSETS: mockAssets(), ADMIN_PASSWORD: PASSWORD, APP_ENV: "development" };
}

/** The store a booted deployment holds: the checked-in config's mirror rows synced. */
async function storeWithMirror(): Promise<ReturnType<typeof createMemoryRagStore>> {
  const store = createMemoryRagStore();
  await runStoreEffect(store.syncModelConfigs(modelConfigEntries(loadProviderConfig())));
  return store;
}

function api(): ReturnType<typeof createApi> {
  return createApi({ limiter: createMemoryRateLimiter() });
}

function cookieValue(response: Response, name: string): string {
  for (const entry of response.headers.getSetCookie()) {
    if (entry.startsWith(`${name}=`)) return entry.split(";")[0] ?? "";
  }
  return "";
}

type Session = { cookie: string; csrfToken: string };

async function login(
  instance: ReturnType<typeof createApi>,
  env: Record<string, unknown>,
): Promise<Session> {
  const boot = await instance.request("/v1/admin/session", {}, env);
  const bootBody = (await boot.json()) as { csrfToken: string };
  const response = await instance.request(
    "/v1/admin/session",
    {
      method: "POST",
      headers: {
        cookie: cookieValue(boot, "kajianq_admin_csrf"),
        "x-csrf-token": bootBody.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ password: PASSWORD }),
    },
    env,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { csrfToken: string };
  return { cookie: cookieValue(response, "kajianq_admin"), csrfToken: body.csrfToken };
}

/** A seeded report: a flagged citation, the shape the write route stores. */
async function seedReport(
  store: ReturnType<typeof createMemoryRagStore>,
  overrides: Partial<{
    messageId: string;
    rating: 1 | -1;
    anchorType: string;
    category: string | null;
    freeText: string | null;
  }> = {},
): Promise<string> {
  const messageId = overrides.messageId ?? crypto.randomUUID();
  return runStoreEffect(
    store.insertFeedback({
      messageId,
      userId: crypto.randomUUID(),
      rating: overrides.rating ?? -1,
      anchorType: overrides.anchorType ?? "citation",
      anchorId: "HR. Bukhari no. 1930",
      category: overrides.category ?? "wrong_citation",
      freeText: overrides.freeText ?? "hadis ini tentang puasa, bukan parfum",
    }),
  );
}

/**
 * One answer whose trace retrieves a citable chunk: the transcript rows the queue's
 * report joins, and the retrieval ref the export's cited-sources derivation reads.
 * The chunk carries both text layers, so the passage the export ships can be checked
 * against the exact text the answer cited.
 */
async function seedCitedAnswer(
  store: ReturnType<typeof createMemoryRagStore>,
): Promise<{ messageId: string; chunkId: string; arabic: string; translation: string }> {
  const sessionId = crypto.randomUUID();
  const parentId = await runStoreEffect(
    store.insertDocParent({ sourceKey: "quran-2-255", title: "QS. Al-Baqarah", metadata: {} }),
  );
  const arabic = "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ";
  const translation = "Allah, tidak ada tuhan selain Dia, Yang Mahahidup.";
  const chunkId = await runStoreEffect(
    store.insertDocChild({
      parentId,
      textRaw: arabic,
      textAr: arabic,
      textId: translation,
      embeddingPrimary: null,
      embeddingFallback: null,
      ordinal: 0,
      metadata: { citation: "QS. 2:255" },
    }),
  );
  await runStoreEffect(
    store.insertChatMessage({ sessionId, role: "user", content: "Apa arti ayat kursi?" }),
  );
  const messageId = crypto.randomUUID();
  const traceRowId = crypto.randomUUID();
  await runStoreEffect(
    store.insertAnswerTrace({
      messageId,
      userId: crypto.randomUUID(),
      trace: {
        id: traceRowId,
        createdAt: 1_700_000_000_000,
        events: [
          {
            stage: "retriever",
            kind: "retrieval",
            detail: { chunks: [{ id: chunkId, score: 0.9 }] },
            at: 1,
          },
        ],
      } as never,
    }),
  );
  await runStoreEffect(
    store.insertChatMessage({
      id: messageId,
      sessionId,
      role: "assistant",
      content: `Ayat kursi menyebut Allah Yang Mahahidup [QS. 2:255].`,
      answerTraceId: traceRowId,
    }),
  );
  return { messageId, chunkId, arabic, translation };
}

function adminHeaders(session: Session): Record<string, string> {
  return {
    cookie: `${session.cookie}; kajianq_admin_csrf=${session.csrfToken}`,
    "x-csrf-token": session.csrfToken,
    "content-type": "application/json",
  };
}

describe("the feedback queue is behind the admin credential", () => {
  it("answers the identical 401 on every queue route", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();

    for (const [method, path] of [
      ["GET", `${ADMIN_API_PREFIX}/feedback`],
      ["GET", `${ADMIN_API_PREFIX}/feedback/summary`],
      ["GET", `${ADMIN_API_PREFIX}/feedback/export`],
      ["POST", `${ADMIN_API_PREFIX}/feedback/${crypto.randomUUID()}/review`],
    ] as const) {
      const response = await instance.request(
        path,
        method === "POST" ? { method, body: JSON.stringify({ status: "accepted" }) } : {},
        env,
      );
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
  });
});

describe("the queue lists reports", () => {
  it("lists a report with its anchor, note and state", async () => {
    const store = createMemoryRagStore();
    currentStore = store;
    await seedReport(store);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      total: number;
      items: { status: string; category: string; anchorType: string; freeText: string }[];
    };
    expect(body.total).toBe(1);
    expect(body.items[0]).toMatchObject({
      status: "pending",
      category: "wrong_citation",
      anchorType: "citation",
      freeText: "hadis ini tentang puasa, bukan parfum",
    });
  });

  it("lists a report stored under the retired machine-translation category", async () => {
    const store = createMemoryRagStore();
    currentStore = store;
    await seedReport(store, {
      anchorType: "translation",
      category: "bad_machine_translation",
    });
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      items: { category: string; anchorType: string }[];
    };
    // A row written under the retired category still parses and reads.
    expect(body.items[0]).toMatchObject({
      category: "bad_machine_translation",
      anchorType: "translation",
    });
  });

  it("reads one report by id, and answers 404 for an id no row holds", async () => {
    const store = createMemoryRagStore();
    currentStore = store;
    const id = await seedReport(store);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const found = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/${id}`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(found.status).toBe(200);
    expect(((await found.json()) as { id: string }).id).toBe(id);

    const missing = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/${crypto.randomUUID()}`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(missing.status).toBe(404);

    const malformed = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/not-a-uuid`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(malformed.status).toBe(404);
  });

  it("filters by state and rejects an unknown state", async () => {
    const store = createMemoryRagStore();
    currentStore = store;
    await seedReport(store);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const pending = await instance.request(
      `${ADMIN_API_PREFIX}/feedback?status=pending`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(((await pending.json()) as { total: number }).total).toBe(1);

    const accepted = await instance.request(
      `${ADMIN_API_PREFIX}/feedback?status=accepted`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(((await accepted.json()) as { total: number }).total).toBe(0);

    const invalid = await instance.request(
      `${ADMIN_API_PREFIX}/feedback?status=maybe`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(invalid.status).toBe(400);
  });
});

describe("the queue's header", () => {
  it("counts the whole queue, not the page on screen", async () => {
    const store = createMemoryRagStore();
    currentStore = store;
    await seedReport(store);
    const acceptedId = await seedReport(store);
    await runStoreEffect(
      store.reviewFeedback({ id: acceptedId, status: "accepted", reason: null }),
    );
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/summary`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      total: number;
      byStatus: { pending: number; accepted: number; rejected: number };
      pendingByCategory: Record<string, number>;
      oldestAt: number | null;
      reportedInWindow: number;
    };
    expect(body.total).toBe(2);
    expect(body.byStatus).toEqual({ pending: 1, accepted: 1, rejected: 0 });
    expect(body.pendingByCategory).toEqual({ wrong_citation: 1 });
    expect(body.oldestAt).toBeGreaterThan(0);
    expect(body.reportedInWindow).toBe(2);
  });

  it("answers an empty inbox with no oldest report", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/summary`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      total: number;
      byStatus: { pending: number };
      oldestAt: number | null;
    };
    expect(body.total).toBe(0);
    expect(body.byStatus.pending).toBe(0);
    expect(body.oldestAt).toBeNull();
  });
});

describe("a decision is recorded, not acted on", () => {
  it("accepts a report and stores the decision", async () => {
    const store = createMemoryRagStore();
    currentStore = store;
    const id = await seedReport(store);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/${id}/review`,
      {
        method: "POST",
        headers: adminHeaders(session),
        body: JSON.stringify({ status: "accepted", reason: "confirmed on the trace" }),
      },
      env,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      status: string;
      reviewReason: string;
      reviewedAt: number;
    };
    expect(body.status).toBe("accepted");
    expect(body.reviewReason).toBe("confirmed on the trace");
    expect(body.reviewedAt).toBeGreaterThan(0);

    // The queue read agrees with the write: one source of truth, no echo.
    const list = await instance.request(
      `${ADMIN_API_PREFIX}/feedback`,
      { headers: { cookie: session.cookie } },
      env,
    );
    const items = (await list.json()) as { items: { status: string }[] };
    expect(items.items[0]?.status).toBe("accepted");
  });

  it("refuses a rejection with no reason", async () => {
    const store = createMemoryRagStore();
    currentStore = store;
    const id = await seedReport(store);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/${id}/review`,
      {
        method: "POST",
        headers: adminHeaders(session),
        body: JSON.stringify({ status: "rejected" }),
      },
      env,
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });

  it("answers 404 for a report that does not exist", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/${crypto.randomUUID()}/review`,
      {
        method: "POST",
        headers: adminHeaders(session),
        body: JSON.stringify({ status: "accepted" }),
      },
      env,
    );
    expect(response.status).toBe(404);
  });
});

describe("the export", () => {
  it("ships each report with the trace it could read, or the reason it could not", async () => {
    const store = await storeWithMirror();
    currentStore = store;
    await seedReport(store);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/export`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get("content-disposition")).toContain("attachment");
    const body = (await response.json()) as {
      count: number;
      total: number;
      truncated: boolean;
      filters: Record<string, string>;
      items: {
        report: { id: string };
        trace: unknown;
        passages: Record<string, unknown>;
        traceError: string | null;
      }[];
    };
    expect(body.count).toBe(1);
    expect(body.total).toBe(1);
    expect(body.truncated).toBe(false);
    // The document names the filter that produced it: no field means no filter.
    expect(body.filters).toEqual({});
    // The seeded report names no trace, so the evidence is absent and SAID to be —
    // and with it the passages, rather than a source list with no text.
    expect(body.items[0]?.trace).toBeNull();
    expect(body.items[0]?.traceError).toBe("missing");
    expect(body.items[0]?.passages).toEqual({});
  });

  it("ships each cited source's passage, keyed by the source id the frame names", async () => {
    const store = await storeWithMirror();
    currentStore = store;
    const cited = await seedCitedAnswer(store);
    await seedReport(store, { messageId: cited.messageId });
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/export`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      items: {
        trace: { frame: { sources: { id: string; label?: string }[] } } | null;
        passages: Record<string, { arabic: string; translation?: string }>;
        traceError: string | null;
      }[];
    };
    const item = body.items[0];
    expect(item?.traceError).toBeNull();
    // The source the answer cited is the source the passage map keys: a reviewer
    // offline has the label AND the text the label claims to name.
    expect(item?.trace?.frame.sources.map((source) => source.id)).toEqual([cited.chunkId]);
    expect(item?.passages[cited.chunkId]).toEqual({
      arabic: cited.arabic,
      translation: cited.translation,
    });
  });

  it("says the document is partial, and which filter produced it", async () => {
    const store = await storeWithMirror();
    currentStore = store;
    await seedReport(store);
    await seedReport(store);
    const acceptedId = await seedReport(store);
    await runStoreEffect(
      store.reviewFeedback({ id: acceptedId, status: "accepted", reason: null }),
    );
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/export?status=pending&limit=1`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      count: number;
      total: number;
      truncated: boolean;
      filters: Record<string, string>;
    };
    // One report fits the cap, two match the filter: the file says so, and names the
    // filter, instead of reading as the whole filtered set.
    expect(body.count).toBe(1);
    expect(body.total).toBe(2);
    expect(body.truncated).toBe(true);
    expect(body.filters).toEqual({ status: "pending" });
  });

  it("records the read that happened: the filter and the cap, never a page", async () => {
    const store = await storeWithMirror();
    currentStore = store;
    await seedReport(store);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    // A request that also carries the list's paging parameters: the export never
    // reads a page, so its record must not claim one.
    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/export?status=pending&page=3&pageSize=10&limit=7`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(200);
    const records = store.allAdminAccess();
    const record = records.at(-1);
    expect(record?.route).toBe("feedback.export");
    expect(record?.summary).toEqual({
      textSearch: false,
      statusFiltered: true,
      feedbackLimit: 7,
      feedbackExported: 1,
    });
    expect(record?.summary.page).toBeUndefined();
    expect(record?.summary.pageSize).toBeUndefined();
  });

  it("refuses a limit beyond the surface's cap", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);

    const response = await instance.request(
      `${ADMIN_API_PREFIX}/feedback/export?limit=1000`,
      { headers: { cookie: session.cookie } },
      env,
    );
    expect(response.status).toBe(400);
  });
});
