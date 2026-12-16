import { describe, expect, it, vi } from "vite-plus/test";
import { createApi } from "../app";

const { captureException } = vi.hoisted(() => ({ captureException: vi.fn() }));

vi.mock("@sentry/bun", () => ({ captureException }));
import { CHAT_MESSAGE_MAX_LENGTH } from "@app/contracts";
import { parseChatRequest } from "../lib/chat-openapi";
import { BODY_MAX_BYTES } from "../lib/body";
import {
  ayahMetadata,
  DEFAULT_REFUSALS,
  dhaifWarning,
  runStoreEffect,
  ulamaDisclaimer,
} from "@app/kajianq-domain";
import { createMemoryRagStore } from "@app/kajianq-domain/test-utils/memory-rag-store";
import { createStubChatProviders } from "@app/kajianq-domain/test-utils/stub-chat-providers";
import { withDistanceFloor } from "@app/kajianq-domain/test-utils/distance-floor";
import {
  ROUTER_ECHO_QUESTION,
  ROUTER_ECHO_PROMPT_LINE_SUB_QUERY,
  ROUTER_ECHO_SCHEMA_SUB_QUERY,
  ROUTER_ECHO_RULES_SUB_QUERY,
  routerInstructionEchoReply,
} from "@app/kajianq-domain/test-utils/router-instruction-echo";

/** Every pipeline-seam call, in order; the no-spend tests assert this stays empty. */
const spendCalls: string[] = [];

function counting<T extends object>(name: string, seam: T, calls: string[]): T {
  const wrapped: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(seam)) {
    wrapped[key] =
      typeof value === "function"
        ? (...args: unknown[]) => {
            calls.push(`${name}.${key}`);
            return (value as (...inner: unknown[]) => unknown)(...args);
          }
        : value;
  }
  return wrapped as T;
}

/**
 * /v1/chat integration tests against the real route module — in-memory store and
 * the domain's stub providers: no Worker runtime, no vendor calls.
 */

/**
 * One retrievable Quran chunk whose citation label is `QS. 2:255`: a test that
 * wants a *grounded* answer must seed it, because the reviewer refuses any
 * citation the retrieved context does not carry.
 */
const AYAT_KURSI = {
  textRaw: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ",
  textAr: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ الْحَيُّ الْقَيُّومُ",
  textId: "Allah, tidak ada tuhan selain Dia, Yang Mahahidup.",
  citation: { sourceType: "quran", surah: 2, ayah: 255 },
  metadata: { sourceType: "quran", citation: "QS. 2:255" },
  embeddingPrimary: [1, 0, 0],
  ordinal: 0,
};

/** The weak-grade hadith the deterministic grade rule reads. */
const DHAIF_HADITH_CITATION = "HR. Tirmidhi no. 2878 (Dhaif)";

/** Seed a store with one retrievable parent + child chunk. */
async function seed(
  store: ReturnType<typeof createMemoryRagStore>,
  child: Partial<typeof AYAT_KURSI> = {},
): Promise<void> {
  const parentId = await runStoreEffect<string>(
    store.insertDocParent({ sourceKey: "quran/2", title: "Al-Baqarah", metadata: {} }),
  );
  await runStoreEffect<string>(
    store.insertDocChild({ parentId, ...AYAT_KURSI, ...child } as never),
  );
}

/** Seed several Quran ayahs of Al-Baqarah; the metadata label is the producer's own. */
async function seedQuranAyahs(
  store: ReturnType<typeof createMemoryRagStore>,
  ayahs: readonly number[],
): Promise<Map<number, string>> {
  const parentId = await runStoreEffect<string>(
    store.insertDocParent({ sourceKey: "quran/2", title: "Al-Baqarah", metadata: {} }),
  );
  const ids = await runStoreEffect<readonly string[]>(
    store.insertDocChildren(
      ayahs.map((ayah) => ({
        parentId,
        textRaw: `arabic ${ayah}`,
        textAr: `النص ${ayah}`,
        textId: `Terjemahan ${ayah}`,
        citation: { sourceType: "quran" as const, surah: 2, ayah },
        embeddingPrimary: [1, 0, 0],
        embeddingFallback: null,
        ordinal: ayah - 1,
        metadata: ayahMetadata({
          surah: 2,
          ayah,
          textAr: `النص ${ayah}`,
          textId: `Terjemahan ${ayah}`,
        }),
      })),
    ),
  );
  return new Map(ayahs.map((ayah, index) => [ayah, ids[index]!]));
}

/** A memory store wired with a minted test session; returns store + token. */
async function wiredStore(): Promise<{
  store: ReturnType<typeof createMemoryRagStore>;
  token: string;
}> {
  const store = createMemoryRagStore();
  const session = await runStoreEffect<{ token: string }>(store.createSession());
  return { store, token: session.token };
}

let currentStore: ReturnType<typeof createMemoryRagStore>;
let currentOverrides: Parameters<typeof createStubChatProviders>[0] = {};

vi.mock("../lib/chat-wiring", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/chat-wiring")>();
  return {
    ...actual,
    // The mock overrides the two wiring entry points the route and the transcript
    // route call. `buildChatWiringForStore` is the serving one: the route authenticates
    // through the store-only wiring, then resolves the providers here.
    buildChatWiring: () => wiringOfCurrentStore(),
    buildChatWiringForStore: async () => wiringOfCurrentStore(),
    buildChatWiringFromEnv: async () => wiringOfCurrentStore(),
    // The transcript route rehydrates through the store-only entry, so the
    // stream → history join is asserted against the same in-memory store.
    buildStoreWiring: () => ({
      fullStore: currentStore,
      runStore: runStoreEffect,
    }),
  };

  function wiringOfCurrentStore() {
    const store = currentStore;
    const providers = createStubChatProviders(currentOverrides);
    return {
      pipeline: {
        routerProvider: counting("router", providers.routerProvider, spendCalls),
        generatorProvider: counting("generator", providers.generatorProvider, spendCalls),
        // The reviewer is non-optional; the stub passes, so the validator is what is probed.
        reviewerProvider: counting("reviewer", providers.reviewerProvider, spendCalls),
        reviewerDecider: providers.reviewerDecider,
        rerankDecider: providers.rerankDecider,
        embedder: counting("embedder", providers.embedder, spendCalls),
        store,
        bridge: runStoreEffect,
      },
      fullStore: store,
      runStore: runStoreEffect,
    };
  }
});

// The database client lives behind the RagStore adapter, so these tests never
// reach one: this mock makes a pool query loud.
vi.mock("pg", () => ({
  Pool: class {
    on(): void {}
    query(): never {
      throw new Error("chat test: the database must not be reached");
    }
  },
}));

const env = { ASSETS: { fetch } };

/**
 * Parse SSE frames the way the eval client does (`packages/eval/src/api-client.ts`):
 * `event:` names are trimmed, a `data:` payload keeps its trailing whitespace, and a
 * frame's multiple `data:` lines join with `\n` — a `trim()` would hide a lost space.
 */
function parseSse(text: string): { event: string; data: string }[] {
  return text
    .split("\n\n")
    .filter((f) => f.trim() !== "")
    .map((frame) => {
      const lines = frame.split("\n");
      const event =
        lines
          .find((l) => l.startsWith("event:"))
          ?.slice(6)
          .trim() ?? "message";
      const dataLines = lines
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart());
      return { event, data: dataLines.join("\n") };
    });
}

/** POST one chat message and return the parsed SSE frames + joined deltas. */
async function postChat(
  token: string,
  body: Record<string, unknown>,
): Promise<{
  status: number;
  frames: { event: string; data: string }[];
  answer: string;
  meta: { sessionId: string; messageId: string; traceId: string };
}> {
  const res = await createApi().request(
    "/v1/chat",
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    },
    env,
  );
  if (res.status !== 200) {
    return {
      status: res.status,
      frames: [],
      answer: "",
      meta: { sessionId: "", messageId: "", traceId: "" },
    };
  }
  const frames = parseSse(await res.text());
  const answer = frames
    .filter((f) => f.event === "delta")
    .map((f) => f.data)
    .join("");
  const meta = JSON.parse(frames.find((f) => f.event === "meta")?.data ?? "{}") as {
    sessionId: string;
    messageId: string;
    traceId: string;
  };
  return { status: res.status, frames, answer, meta };
}

/** POST /v1/chat and return the raw response (the 4xx rows read its body). */
async function postRaw(token: string, body: Record<string, unknown>): Promise<Response> {
  return createApi().request(
    "/v1/chat",
    {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    },
    env,
  );
}

/**
 * A message carrying quotes, backslashes, a newline, braces and `</script>` —
 * punctuation-heavy, and every character in it representable, so the contract
 * admits it. The rejected test below probes the same text with a U+0000
 * appended, which is the only difference between an admitted body and a
 * refused one here.
 */
const STORABLE_PUNCTUATION_BODY = '</script>"quote"\\backslash\nnewline {invalid json} null';

describe("POST /v1/chat", () => {
  it("rejects an unauthenticated request with 401", async () => {
    const res = await createApi().request(
      "/v1/chat",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "hello" }),
      },
      env,
    );
    expect(res.status).toBe(401);
  });

  it("rejects an invalid body with 400", async () => {
    currentStore = (await wiredStore()).store;
    const res = await createApi().request(
      "/v1/chat",
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer tok1" },
        body: JSON.stringify({ message: "" }),
      },
      env,
    );
    expect(res.status).toBe(400);
  });

  it("rejects an over-length message with the existing 400 and spends nothing (#256)", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "an answer that must never be produced" };
    spendCalls.length = 0;

    const res = await createApi().request(
      "/v1/chat",
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: "a".repeat(CHAT_MESSAGE_MAX_LENGTH + 1) }),
      },
      env,
    );

    // The existing error shape: the ceiling rides the route's `400 invalid_request` path.
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });

    // No spend: the counters sit on the seams, so this is measured, not inferred.
    expect(spendCalls).toEqual([]);

    expect(store.allChatMessages()).toEqual([]);
    expect(store.allTraces().size).toBe(0);
  });

  it("counts the ceiling in code points: 2,001 astral characters are one over", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "an answer that must never be produced" };
    spendCalls.length = 0;

    // 2,001 code points spend 4,002 UTF-16 units: the published maxLength
    // counts code points, so this is one over the served bound, not two.
    const res = await createApi().request(
      "/v1/chat",
      {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: "😀".repeat(CHAT_MESSAGE_MAX_LENGTH + 1) }),
      },
      env,
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(spendCalls).toEqual([]);
    expect(store.allChatMessages()).toEqual([]);
    expect(store.allTraces().size).toBe(0);
  });

  it("answers 400 invalid_request to a message the store cannot hold, and writes nothing (#478)", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "an answer that must never be produced" };
    spendCalls.length = 0;

    // The staging probes, the classes the same defect hides in — a lone
    // surrogate is silently rewritten to U+FFFD by a UTF-8 write, so it is
    // refused here rather than stored as a different message — and the
    // punctuation-heavy body the neighbour test streams with a U+0000 appended.
    for (const message of [
      "\u0000",
      "\u0000riba",
      "riba\u0000",
      "\ud800",
      "riba\ud800",
      "\udc00",
      `${STORABLE_PUNCTUATION_BODY}\u0000`,
    ]) {
      const res = await postRaw(token, { message, language: "id" });

      // The typed answer the route's own contract enumerates — never `internal`.
      expect(res.status, JSON.stringify(message)).toBe(400);
      expect(await res.json(), JSON.stringify(message)).toEqual({ error: "invalid_request" });
    }

    // The rejection is at the boundary: no seam was called, no session, message
    // or trace was written, so nothing of a rejected body survives.
    expect(spendCalls).toEqual([]);
    expect(store.allChatSessions()).toEqual([]);
    expect(store.allChatMessages()).toEqual([]);
    expect(store.allTraces().size).toBe(0);
  });

  it("streams the whole frame set for a punctuation-heavy message, whose U+0000 twin is refused above", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Ayat kursi adalah QS. 2:255." };

    // The same constant the rejected loop probes with a U+0000 appended: quotes,
    // backslashes, a newline, braces and `</script>` are all storable, so this
    // body keeps its place on the answering path and the difference between the
    // two is the NUL alone.
    const { status, frames, answer } = await postChat(token, {
      message: STORABLE_PUNCTUATION_BODY,
      language: "id",
    });

    expect(status).toBe(200);
    expect(frames[0]?.event).toBe("meta");
    for (const event of ["meta", "delta", "citations", "trace", "done"]) {
      expect(
        frames.map((f) => f.event),
        event,
      ).toContain(event);
    }
    expect(frames.at(-1)?.event).toBe("done");
    expect(answer).toContain("QS. 2:255");
  }, 15000);

  it("still admits the control characters the admission calls content-free (#478)", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Ayat kursi adalah QS. 2:255." };
    spendCalls.length = 0;

    // `Cc` without U+0000 is storable, so it is not a rejected body: it reaches
    // the route's content-free gate and is declined there, with the canned copy
    // and no provider call. Nothing could be generated for it either — the
    // fan-out is empty, so nothing is retrieved and no citation has evidence to
    // ground on.
    const { status, frames, answer } = await postChat(token, { message: "\u0001\u0007" });

    expect(status).toBe(200);
    expect(frames.at(-1)?.event).toBe("done");

    // Accepted, not dropped: the question is persisted as the user sent it.
    expect(store.allChatMessages().find((m) => m.role === "user")?.content).toBe("\u0001\u0007");

    const trace = [...store.allTraces().values()].at(0) as
      | { events: { kind: string; detail?: Record<string, unknown> }[] }
      | undefined;
    const intent = trace?.events.find((e) => e.kind === "intent");
    expect(intent?.detail?.["attributes"]).toMatchObject({ fallback: true, contentFree: true });
    // No sub-query was admitted, so none is on the trace: the decline is the
    // deterministic one, not a model route. Nothing reached a provider at all —
    // the gate declines before the router's call, so no seam call is recorded.
    expect(trace?.events.filter((e) => e.kind === "subquery")).toEqual([]);
    expect(spendCalls).toEqual([]);

    const refusal = trace?.events.find((e) => e.kind === "refusal");
    expect(refusal?.detail?.["trigger"]).toBe("content_free_decline");
    const copy = "Mohon maaf, kami tidak menemukan pertanyaan pada pesan Anda.";
    expect(answer).toBe(copy);
    expect(store.allChatMessages().find((m) => m.role === "assistant")?.content).toBe(copy);
  }, 15000);

  it("accepts a message exactly at the ceiling (2,000) and runs the pipeline", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Jawaban berdasar konteks. QS. 2:255" };
    spendCalls.length = 0;

    const { status, frames } = await postChat(token, {
      message: "a".repeat(CHAT_MESSAGE_MAX_LENGTH),
    });

    // The route adds no bound of its own: the contract's ceiling is the boundary.
    expect(status).toBe(200);
    expect(frames.at(-1)?.event).toBe("done");
    expect(spendCalls).toContain("router.generate");
  }, 15000);

  it("accepts 2,000 astral code points (4,000 UTF-16 units) and runs the route", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Jawaban berdasar konteks. QS. 2:255" };
    spendCalls.length = 0;

    const message = "😀".repeat(CHAT_MESSAGE_MAX_LENGTH);
    expect(message.length).toBe(CHAT_MESSAGE_MAX_LENGTH * 2);
    const { status, frames } = await postChat(token, { message });

    // The served maxLength counts these 2,000 code points, so the route must
    // accept them: whether the run answers or declines the message
    // deterministically is the pipeline's call, never a body refusal.
    expect(status).toBe(200);
    expect(frames.at(-1)?.event).toBe("done");
    expect(store.allChatMessages().find((m) => m.role === "user")?.content).toBe(message);
  }, 15000);

  it("answers with an SSE stream and persists the trace", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Jawaban berdasar konteks. QS. 2:255" };

    const { status, frames, answer, meta } = await postChat(token, {
      message: "Apa itu Ayat Kursi?",
    });
    expect(status).toBe(200);
    expect(frames.at(-1)?.event).toBe("done");
    expect(answer).toContain("QS. 2:255");

    const trace = store.allTraces().get(meta.messageId) as
      | { id: string; events: { kind: string; cost?: { modelId: string; tokensIn: number } }[] }
      | undefined;
    expect(trace).toBeTruthy();
    expect(trace?.id).toBe(meta.traceId);
    // Traceability: chunks + scores, model identity, tokens, cost.
    const retrieval = trace?.events.find((e) => e.kind === "retrieval") as
      | { detail: { chunks: { id: string; score?: number }[] } }
      | undefined;
    expect(retrieval?.detail.chunks.length).toBeGreaterThan(0);
    expect(retrieval?.detail.chunks[0]?.score).toBeGreaterThan(0);
    const llmCalls = trace?.events.filter((e) => e.kind === "llm_call") ?? [];
    expect(llmCalls.length).toBeGreaterThan(0);
    for (const call of llmCalls) {
      expect(call.cost?.modelId).toBeTruthy();
      expect(typeof call.cost?.tokensIn).toBe("number");
    }

    const assistant = store.allChatMessages().find((m) => m.role === "assistant");
    expect(assistant?.answerTraceId).toBe(meta.traceId);
  }, 15000);

  // The stream-to-history join is a client-facing contract (ADR-0056): the id
  // `meta` carries is the chat message row's id, so a client that keeps the
  // streamed answer can address the same answer in the rehydrated transcript
  // without translating id spaces. One mint feeds the trace's `message_id` and
  // the chat row's `id`.
  it("streams the chat message id the rehydrated transcript returns", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Jawaban berdasar konteks. QS. 2:255" };

    const { status, frames, meta } = await postChat(token, { message: "Apa itu Ayat Kursi?" });
    expect(status).toBe(200);

    const rowId = store.allChatMessages().find((m) => m.role === "assistant")?.id as string;
    expect(rowId).toBe(meta.messageId);
    // The trace's message reference is the same value, not a parallel id.
    expect(store.allTraces().has(rowId)).toBe(true);

    const res = await createApi().request(
      `/v1/chat/sessions/${meta.sessionId}/messages`,
      { headers: { authorization: `Bearer ${token}` } },
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      messages: {
        id: string;
        role: string;
        citations?: { messageId: string };
        trace?: { messageId: string };
      }[];
    };
    const assistant = body.messages.find((m) => m.role === "assistant");
    expect(assistant?.id).toBe(meta.messageId);
    expect(assistant?.citations?.messageId).toBe(meta.messageId);
    expect(assistant?.trace?.messageId).toBe(meta.messageId);

    const citationsFrame = JSON.parse(
      frames.find((f) => f.event === "citations")?.data ?? "null",
    ) as { messageId: string };
    expect(citationsFrame.messageId).toBe(meta.messageId);
  }, 15000);

  // The same join when the caller mints a RE-CASED uuid: `chat_messages.id` is
  // a uuid column (canonical lowercase on read) while `answer_traces.message_id`
  // is TEXT (keeps the bytes it is given). The seam must canonicalise, not the
  // caller's spelling: otherwise the stream would name `0B8F…` while the
  // transcript and the trace name `0b8f…` — the split this change removes,
  // reached by case.
  it("streams the canonical message id when the minted id is an uppercase uuid", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Jawaban berdasar konteks. QS. 2:255" };

    // Every mint in the request (chat session, answer message, trace row) is an
    // uppercase uuid, so the route hands the seam the spelling the uuid column
    // cannot keep.
    let n = 0;
    const mintUpper = (): ReturnType<typeof crypto.randomUUID> =>
      `0B8FE2A5-6B1A-4D0E-9A7C-${(0x1f2e3d4c5b60 + n++).toString(16).toUpperCase()}` as ReturnType<
        typeof crypto.randomUUID
      >;
    const spy = vi.spyOn(Crypto.prototype, "randomUUID").mockImplementation(mintUpper);
    try {
      const { status, frames, meta } = await postChat(token, { message: "Apa itu Ayat Kursi?" });
      expect(status).toBe(200);

      // The stream carries the canonical form the row stores, never the mint's
      // spelling.
      expect(meta.messageId).toBe(meta.messageId.toLowerCase());

      const rowId = store.allChatMessages().find((m) => m.role === "assistant")?.id as string;
      expect(rowId).toBe(meta.messageId);
      // The trace's message reference is that same canonical value.
      expect(store.allTraces().has(meta.messageId)).toBe(true);
      expect(store.allTraces().has(meta.messageId.toUpperCase())).toBe(false);

      const res = await createApi().request(
        `/v1/chat/sessions/${meta.sessionId}/messages`,
        { headers: { authorization: `Bearer ${token}` } },
        env,
      );
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        messages: {
          id: string;
          role: string;
          citations?: { messageId: string };
          trace?: { messageId: string };
        }[];
      };
      const assistant = body.messages.find((m) => m.role === "assistant");
      expect(assistant?.id).toBe(meta.messageId);
      expect(assistant?.citations?.messageId).toBe(meta.messageId);
      expect(assistant?.trace?.messageId).toBe(meta.messageId);

      const citationsFrame = JSON.parse(
        frames.find((f) => f.event === "citations")?.data ?? "null",
      ) as { messageId: string };
      const traceFrame = JSON.parse(frames.find((f) => f.event === "trace")?.data ?? "null") as {
        messageId: string;
      };
      expect(citationsFrame.messageId).toBe(meta.messageId);
      expect(traceFrame.messageId).toBe(meta.messageId);

      // The feedback leg: the streamed id names the persisted answer, so the
      // same value a client holds is accepted — not a 404 from the placeholder.
      const feedbackRes = await createApi().request(
        "/v1/feedback",
        {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${token}` },
          body: JSON.stringify({ messageId: meta.messageId, rating: "up" }),
        },
        env,
      );
      expect(feedbackRes.status).toBe(200);
    } finally {
      spy.mockRestore();
    }
  }, 15000);

  it("replays the vendor's own delta sequence, with appended rules as a trailing delta", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { streamDeltas: ["Menurut ", "QS. 2:255 ", "Allah Mahahidup."] };

    const { answer, frames } = await postChat(token, { message: "Apa itu Ayat Kursi?" });
    const deltas = frames.filter((f) => f.event === "delta");
    // The vendor's deltas byte-identical first, then the appended rules.
    expect(deltas.slice(0, 3).map((d) => d.data)).toEqual([
      "Menurut ",
      "QS. 2:255 ",
      "Allah Mahahidup.",
    ]);
    expect(deltas.length).toBeGreaterThanOrEqual(3);
    expect(deltas.map((d) => d.data).join("")).toBe(answer);
    expect(answer.startsWith("Menurut QS. 2:255 Allah Mahahidup.")).toBe(true);
    expect(answer).toContain("bukan fatwa");
  }, 15000);

  it("emits the user-facing trace frame after citations, derived from the persisted trace (#12)", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Jawaban berdasar konteks. QS. 2:255" };

    const { status, frames, meta } = await postChat(token, { message: "Apa itu Ayat Kursi?" });
    expect(status).toBe(200);

    // Wire order: meta → deltas → citations → trace → done.
    const events = frames.map((f) => f.event);
    expect(events.indexOf("trace")).toBeGreaterThan(events.indexOf("citations"));
    expect(events.at(-1)).toBe("done");

    const traceFrame = JSON.parse(frames.find((f) => f.event === "trace")?.data ?? "null") as {
      messageId: string;
      sources: { id: string; source?: string }[];
      technical: { chunks: { id: string; score?: number }[]; models: string[] };
    };
    expect(traceFrame.messageId).toBe(meta.messageId);
    const persisted = store.allTraces().get(meta.messageId) as
      | { events: { kind: string; detail?: { chunks?: { id: string; score?: number }[] } }[] }
      | undefined;
    const persistedRef = persisted?.events
      .find((e) => e.kind === "retrieval")
      ?.detail?.chunks?.at(0);
    expect(traceFrame.technical.chunks[0]?.id).toBe(persistedRef?.id);
    expect(traceFrame.technical.chunks[0]?.score).toBe(persistedRef?.score);
    expect(traceFrame.sources[0]?.source).toBe("Al-Baqarah");
    expect(traceFrame.technical.models.length).toBeGreaterThan(0);
  }, 15000);

  it("does not show an instruction-echo router reply's sub-queries in the live trace frame", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    currentOverrides = {
      routerText: routerInstructionEchoReply(),
      answerText: "Jawaban berdasar konteks.",
    };

    const { status, frames, meta } = await postChat(token, { message: ROUTER_ECHO_QUESTION });
    expect(status).toBe(200);

    const traceFrame = JSON.parse(frames.find((f) => f.event === "trace")?.data ?? "null") as {
      technical: { subQueries: string[] };
    };
    // The caller's own question remains the factual retrieval query; the router's
    // prompt schema, sub-query rules and instruction line are not published as
    // sub-queries.
    expect(traceFrame.technical.subQueries).toEqual([ROUTER_ECHO_QUESTION]);
    expect(traceFrame.technical.subQueries).not.toContain(ROUTER_ECHO_SCHEMA_SUB_QUERY);
    expect(traceFrame.technical.subQueries).not.toContain(ROUTER_ECHO_RULES_SUB_QUERY);
    expect(traceFrame.technical.subQueries).not.toContain(ROUTER_ECHO_PROMPT_LINE_SUB_QUERY);

    const persisted = store.allTraces().get(meta.messageId) as
      | {
          events: {
            kind: string;
            detail?: Record<string, unknown>;
          }[];
        }
      | undefined;
    const subQueries = persisted?.events
      .filter((event) => event.kind === "subquery")
      .map((event) => String(event.detail?.["text"] ?? ""));
    expect(subQueries).toEqual([ROUTER_ECHO_QUESTION]);
    expect(subQueries).not.toContain(ROUTER_ECHO_PROMPT_LINE_SUB_QUERY);
    const intent = persisted?.events.find((event) => event.kind === "intent");
    expect(intent?.detail?.["reasoning"]).toBeUndefined();
  }, 15000);

  it("keeps a legitimate model sub-query in the live trace frame beside a dropped echo", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    currentOverrides = {
      routerText: routerInstructionEchoReply([
        ROUTER_ECHO_SCHEMA_SUB_QUERY,
        "hukum riba Al-Baqarah 275",
      ]),
      answerText: "Jawaban berdasar konteks.",
    };

    const { status, frames } = await postChat(token, { message: ROUTER_ECHO_QUESTION });
    expect(status).toBe(200);
    const traceFrame = JSON.parse(frames.find((f) => f.event === "trace")?.data ?? "null") as {
      technical: { subQueries: string[] };
    };
    expect(traceFrame.technical.subQueries).toEqual([
      ROUTER_ECHO_QUESTION,
      "hukum riba Al-Baqarah 275",
    ]);
    expect(traceFrame.technical.subQueries).not.toContain(ROUTER_ECHO_SCHEMA_SUB_QUERY);
  }, 15000);

  it("refuses an answer whose citation is not in the retrieved context (the #10 invariant)", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    // Retrieval is empty; the model fabricates two citations.
    currentOverrides = {
      answerText: "Menurut QS. 2:255, Allah Mahahidup. QS. 9:99 juga menyebutkannya.",
    };

    const { status, answer } = await postChat(token, { message: "Apa itu Ayat Kursi?" });
    expect(status).toBe(200);
    expect(answer).not.toContain("QS. 2:255");
    expect(answer).not.toContain("QS. 9:99");
    expect(answer).toBe("tidak menemukan dalil yang memadai");

    // The refusal is visible on the trace (the eval harness reads this event).
    const assistant = store.allChatMessages().find((m) => m.role === "assistant");
    expect(assistant?.content).toBe("tidak menemukan dalil yang memadai");
    const trace = [...store.allTraces().values()].at(0) as
      | { events: { kind: string; detail?: { trigger?: string } }[] }
      | undefined;
    const refusal = trace?.events.find((e) => e.kind === "refusal");
    expect(refusal).toBeTruthy();
    expect(refusal?.detail?.trigger).toBe("ungrounded_citation");
  }, 15000);

  it("refuses when only one of two citations is grounded", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    // The store carries QS. 2:255; the answer also cites a fabricated QS. 112:1.
    await seed(store);
    currentOverrides = { answerText: "QS. 2:255 menjelaskan keesaan Allah. Lihat QS. 112:1." };

    const { answer } = await postChat(token, { message: "Apa itu Ayat Kursi?" });
    expect(answer).toBe("tidak menemukan dalil yang memadai");
  }, 15000);

  it("answers a reviewer call failure with the product refusal rather than an upstream error", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = {
      answerText: "Ayat kursi adalah QS. 2:255.",
      reviewerFails: true,
    };

    const { status, answer } = await postChat(token, { message: "Apa itu Ayat Kursi?" });
    expect(status).toBe(200);
    expect(answer).toBe("jawaban tidak didukung oleh dalil yang ditemukan");
    expect(answer).not.toContain("Ayat kursi");
    const assistant = store.allChatMessages().find((message) => message.role === "assistant");
    expect(assistant?.content).toBe("jawaban tidak didukung oleh dalil yang ditemukan");
    const trace = [...store.allTraces().values()].at(0) as
      | { events: { kind: string; detail?: { trigger?: string } }[] }
      | undefined;
    expect(trace?.events.find((event) => event.kind === "refusal")?.detail?.trigger).toBe(
      "reviewer_fail",
    );
    expect(trace?.events.some((event) => event.kind === "review")).toBe(false);
    currentOverrides = {};
  }, 15000);

  it("grounds a draft written with surah-name labels against the retrieved numeric verses", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    const ids = await seedQuranAyahs(store, [284, 285, 286]);
    currentOverrides = {
      answerText:
        "QS. al-Baqarah:284 menegaskan bahwa segala yang ada di langit dan bumi milik Allah, " +
        "QS. al-Baqarah:285 menegaskan keimanan kepada Allah dan para utusan-Nya, " +
        "dan QS. al-Baqarah:286 menegaskan Allah tidak membebani seseorang melampaui kesanggupannya.",
    };

    const { status, answer, frames, meta } = await postChat(token, {
      message: "QS. 2:286?",
      language: "en",
    });
    expect(status).toBe(200);
    expect(answer).toContain("QS. al-Baqarah:286");

    const frame = JSON.parse(frames.find((f) => f.event === "citations")?.data ?? "null") as {
      refusal: boolean;
      citations: { label: string; carrier: string; arabic: string }[];
      occurrences: { label: string; carrier: string; start: number; end: number }[];
    };
    expect(frame.refusal).toBe(false);
    expect(frame.citations.map((citation) => citation.label)).toEqual([
      "QS. al-Baqarah:284",
      "QS. al-Baqarah:285",
      "QS. al-Baqarah:286",
    ]);
    expect(frame.citations.map((citation) => citation.carrier)).toEqual([
      ids.get(284),
      ids.get(285),
      ids.get(286),
    ]);
    expect(frame.occurrences).toHaveLength(3);
    const first = frame.occurrences[0]!;
    expect(answer.slice(first.start, first.end)).toBe("QS. al-Baqarah:284");

    const trace = store.allTraces().get(meta.messageId) as
      | { events: { kind: string; detail?: Record<string, unknown> }[] }
      | undefined;
    expect(
      trace?.events.find((event) => event.kind === "citation_resolution")?.detail?.["resolutions"],
    ).toEqual([
      { written: "QS. al-Baqarah:284", labels: ["QS. 2:284"] },
      { written: "QS. al-Baqarah:285", labels: ["QS. 2:285"] },
      { written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] },
    ]);
    expect(trace?.events.find((event) => event.kind === "review")?.detail?.["grounded"]).toEqual([
      "QS. 2:284",
      "QS. 2:285",
      "QS. 2:286",
    ]);
    const traceFrame = JSON.parse(frames.find((f) => f.event === "trace")?.data ?? "null") as {
      technical: { citationResolutions?: { written: string; labels: string[] }[] };
    };
    expect(traceFrame.technical.citationResolutions).toEqual([
      { written: "QS. al-Baqarah:284", labels: ["QS. 2:284"] },
      { written: "QS. al-Baqarah:285", labels: ["QS. 2:285"] },
      { written: "QS. al-Baqarah:286", labels: ["QS. 2:286"] },
    ]);
  }, 15000);

  it("still refuses a surah-name draft when one cited address was not retrieved", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seedQuranAyahs(store, [285, 286]);
    currentOverrides = {
      answerText:
        "QS. al-Baqarah:284 menegaskan bahwa segala yang ada di langit dan bumi milik Allah, " +
        "QS. al-Baqarah:285 menegaskan keimanan kepada Allah dan para utusan-Nya, " +
        "dan QS. al-Baqarah:286 menegaskan Allah tidak membebani seseorang melampaui kesanggupannya.",
    };

    const { status, answer, meta } = await postChat(token, {
      message: "QS. 2:286?",
      language: "en",
    });
    expect(status).toBe(200);
    expect(answer).toBe(DEFAULT_REFUSALS.en);
    const trace = store.allTraces().get(meta.messageId) as
      | { events: { kind: string; detail?: Record<string, unknown>; reason?: string }[] }
      | undefined;
    const refusal = trace?.events.find((event) => event.kind === "refusal");
    expect(refusal?.detail?.["trigger"]).toBe("ungrounded_citation");
    expect(refusal?.reason).toContain("QS. al-Baqarah:284");
    expect(refusal?.reason).not.toContain("QS. al-Baqarah:286");
    expect(
      trace?.events.find((event) => event.kind === "citation_resolution")?.detail?.["resolutions"],
    ).toHaveLength(3);
  }, 15000);

  it("refuses a fabricated citation written without brackets", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    // Prose form: the citation carries no brackets.
    currentOverrides = { answerText: "Rasulullah bersabda dalam HR. Bukhari no. 99999 hal ini." };

    const { answer } = await postChat(token, { message: "Hadits tentang niat?" });
    expect(answer).toBe("tidak menemukan dalil yang memadai");
  }, 15000);

  it("ships a hybrid refusal with its grounded chip on the wire (#436)", async () => {
    // A hybrid draft end to end: the draft quotes the retrieved QS. 2:255 and then runs
    // into the canonical insufficiency sentence, so it is reviewed by the paid
    // reviewer (the stub passes it), records `generator_refusal` after the pass,
    // and applies the `Always` rules.
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = {
      answerText:
        "Allah Mahahidup sebagaimana firman-Nya dalam [QS. 2:255].\n\n" +
        `Untuk bagian lain dari pertanyaan ini saya ${DEFAULT_REFUSALS.id}.`,
    };

    const { status, answer, frames, meta } = await postChat(token, {
      message: "Apa itu Ayat Kursi, dan kapan Kiamat?",
    });
    expect(status).toBe(200);

    const frame = JSON.parse(frames.find((f) => f.event === "citations")?.data ?? "null") as {
      refusal: boolean;
      dhaifWarning: boolean;
      citations: { label: string; arabic: string }[];
    };
    expect(frame.refusal).toBe(true);
    expect(frame.citations.map((c) => c.label)).toEqual(["QS. 2:255"]);
    // The chip is resolved, not a label without display data.
    expect(frame.citations[0]?.arabic).toBe(AYAT_KURSI.textAr);
    expect(frame.dhaifWarning).toBe(false);
    // The reader's text still carries the draft: partial answer, its verse and the
    // refusal sentence — the reviewer replaced nothing, and the rules ran after the
    // draft with this draft carrying no disclaimer, so none of its text was rewritten.
    expect(answer).toContain("Allah Mahahidup");
    expect(answer).toContain("[QS. 2:255]");
    expect(answer).toContain(DEFAULT_REFUSALS.id);
    const trace = store.allTraces().get(meta.messageId) as
      | { events: { kind: string; detail?: Record<string, unknown> }[] }
      | undefined;
    // The paid reviewer was called and cleared the hybrid; its refusal event is
    // recorded only after that pass, so the trace carries exactly one refusal and
    // one review.
    expect(trace?.events.some((e) => e.kind === "review")).toBe(true);
    expect(trace?.events.filter((e) => e.kind === "refusal")).toHaveLength(1);
    expect(trace?.events.find((e) => e.kind === "refusal")?.detail?.["trigger"]).toBe(
      "generator_refusal",
    );
    // The hybrid is reviewed, and the deterministic "Always" rules still run on
    // the delivered answer.
    expect(answer).toContain(ulamaDisclaimer("id"));
    const applied = trace?.events.find((e) => e.kind === "product_rules")?.detail?.["applied"];
    expect(Array.isArray(applied) && applied.includes("ulama_disclaimer")).toBe(true);
  }, 15000);

  it("computes the grade flag for a hybrid refusal: warning line in the text, warning card in the frame (#439)", async () => {
    // A draft that quotes a dhaif-graded hadith and then runs into the canonical
    // refusal sentence: the grade flag is computed from the delivered text.
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store, {
      textRaw: "طَلَبُ الْعِلْمِ فَرِيضَةٌ",
      textAr: "طَلَبُ الْعِلْمِ فَرِيضَةٌ",
      textId: "Menuntut ilmu itu kewajiban.",
      citation: { sourceType: "hadith" },
      metadata: {
        sourceType: "hadith",
        citation: DHAIF_HADITH_CITATION,
        grade: "dhaif",
      },
    } as never);
    currentOverrides = {
      answerText:
        `Haditsnya berbunyi demikian [${DHAIF_HADITH_CITATION}], namun sanadnya lemah.\n\n` +
        `Untuk bagian lain dari pertanyaan ini saya ${DEFAULT_REFUSALS.id}.`,
    };

    const { status, answer, frames, meta } = await postChat(token, {
      message: "Sebutkan hadits menuntut ilmu sampai ke negeri China dan sanadnya!",
    });
    expect(status).toBe(200);

    const frame = JSON.parse(frames.find((f) => f.event === "citations")?.data ?? "null") as {
      refusal: boolean;
      dhaifWarning: boolean;
      citations: { label: string }[];
    };
    // The hybrid keeps its chip AND its refusal flag, and the grade flag is computed
    // for the same text; the grade rides the sheet's badge, not the label.
    expect(frame.refusal).toBe(true);
    expect(
      frame.citations
        .map((c) => c.label)
        .some((label) => label.startsWith("HR. Tirmidhi no. 2878")),
    ).toBe(true);
    expect(frame.dhaifWarning).toBe(true);
    // The surfaces agree: the text carries the warning line and the trace names the rule.
    expect(answer).toContain(dhaifWarning("id"));
    expect(answer).toContain(DEFAULT_REFUSALS.id);
    const trace = store.allTraces().get(meta.messageId) as
      | { events: { kind: string; detail?: Record<string, unknown> }[] }
      | undefined;
    const rules = trace?.events.find((e) => e.kind === "product_rules");
    expect(rules?.detail?.["applied"]).toContain("dhaif_warning");
    expect(trace?.events.find((e) => e.kind === "refusal")?.detail?.["trigger"]).toBe(
      "generator_refusal",
    );
    expect(trace?.events.some((e) => e.kind === "review")).toBe(true);
  }, 15000);

  it("uses prior turns of the session as follow-up context", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "Jawaban lanjutan. QS. 2:255" };

    const first = await postChat(token, { message: "Apa itu Ayat Kursi?" });
    expect(first.status).toBe(200);
    const second = await postChat(token, {
      message: "Apa dalilnya?",
      sessionId: first.meta.sessionId,
    });
    expect(second.status).toBe(200);

    const messages = await runStoreEffect<readonly { role: string; content: string }[]>(
      store.getChatMessages(first.meta.sessionId, { limit: 10 }),
    );
    expect(messages.length).toBe(4);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant"]);
  }, 15000);

  /**
   * The same-session follow-up end to end. The first turn establishes a topic
   * and cites its hadith; the second turn names that hadith only by reference.
   * The invariant: the follow-up's retrieval carries the prior topic, so the
   * citation is grounded in evidence THIS run fetched — and the citation gate is
   * unchanged, because the same draft is still refused when no prior turn
   * carries the topic.
   */
  const FOLLOW_UP_TOPIC = "menuntut ilmu";
  const FOLLOW_UP_CITATION = "HR. Bukhari no. 52 (Sahih)";
  const FOLLOW_UP_DRAFT = `Menuntut ilmu itu kewajiban bagi setiap muslim [${FOLLOW_UP_CITATION}].`;

  /** Seed the hadith the first turn establishes and the follow-up refers to. */
  async function seedFollowUpHadith(
    store: ReturnType<typeof createMemoryRagStore>,
    citation = FOLLOW_UP_CITATION,
  ): Promise<void> {
    const parentId = await runStoreEffect<string>(
      store.insertDocParent({
        sourceKey: "hadith/bukhari",
        title: "Sahih al-Bukhari",
        metadata: {},
      }),
    );
    await runStoreEffect<string>(
      store.insertDocChild({
        parentId,
        textRaw: "طَلَبُ الْعِلْمِ فَرِيضَةٌ",
        textAr: "طَلَبُ الْعِلْمِ فَرِيضَةٌ",
        textId: "Menuntut ilmu itu kewajiban.",
        citation: { sourceType: "hadith" },
        metadata: {
          sourceType: "hadith",
          collection: "bukhari",
          hadithNo: "52",
          grade: "sahih",
          citation,
        },
        embeddingPrimary: [1, 0, 0],
        embeddingFallback: [1, 0, 0],
        ordinal: 0,
      } as never),
    );
  }

  /**
   * The reading a real router gives when the prior turns ride the call: a
   * follow-up whose own words name no topic is decomposed from the topic of the
   * turn it refers back to. Every call's turns are recorded so a case can assert
   * which session's history reached the prompt.
   */
  function followUpRouter(
    seen: { role: string; content: string }[][],
  ): (turns: readonly { role: string; content: string }[]) => string {
    return (turns) => {
      seen.push(turns.map((turn) => ({ ...turn })));
      const history = turns
        .slice(1, -1)
        .map((turn) => turn.content)
        .join("\n");
      const current = turns.at(-1)?.content ?? "";
      const topicKnown = history.includes(FOLLOW_UP_TOPIC) || current.includes(FOLLOW_UP_TOPIC);
      return JSON.stringify({
        intent: "factual",
        category: "hadith",
        subQueries: [
          topicKnown
            ? { text: `hadis ${FOLLOW_UP_TOPIC}`, role: "sanad" }
            : { text: "Jelaskan hadits itu.", role: "sanad" },
        ],
      });
    };
  }

  /** The retrieval this case asserts: the topic-bearing query reaches the hadith
   * and the follow-up's bare words do not. The memory stand-in returns every
   * seeded row to every search, so the window is declared (distance floor). */
  const followUpEmbedFor = (text: string): readonly number[] =>
    text.includes(FOLLOW_UP_TOPIC) ? [1, 0, 0] : [0, 1, 0];

  it("answers a same-session follow-up from the prior turn's topic with a grounded citation", async () => {
    const { store, token } = await wiredStore();
    await seedFollowUpHadith(store);
    currentStore = withDistanceFloor(store, 0.5);
    const routerCalls: { role: string; content: string }[][] = [];
    currentOverrides = {
      answerText: FOLLOW_UP_DRAFT,
      embedFor: followUpEmbedFor,
      routerReply: followUpRouter(routerCalls),
    };

    const first = await postChat(token, { message: "Sebutkan hadis tentang menuntut ilmu!" });
    expect(first.status).toBe(200);
    expect(first.answer).toContain(FOLLOW_UP_CITATION);

    const second = await postChat(token, {
      message: "Jelaskan hadits itu.",
      sessionId: first.meta.sessionId,
    });
    expect(second.status).toBe(200);

    // A grounded follow-up answer: the draft ships unchanged, and the citation
    // frame agrees the citation is grounded.
    expect(second.answer).toContain(FOLLOW_UP_CITATION);
    const frame = JSON.parse(
      second.frames.find((f) => f.event === "citations")?.data ?? "null",
    ) as { refusal: boolean; citations: { label: string }[] };
    expect(frame.refusal).toBe(false);
    expect(
      frame.citations.some((citation) => citation.label.startsWith("HR. Bukhari no. 52")),
    ).toBe(true);

    // The follow-up's router call carried the session's prior pair, oldest first.
    expect(routerCalls[1]?.map((turn) => turn.role)).toEqual([
      "system",
      "user",
      "assistant",
      "user",
    ]);
    expect(routerCalls[1]?.[1]?.content).toContain(FOLLOW_UP_TOPIC);

    // The trace proves the evidence path: the window the call carried, the
    // resolved retrieval sub-query, and no ungrounded refusal.
    const trace = store.allTraces().get(second.meta.messageId) as
      | { events: { kind: string; detail?: Record<string, unknown> }[] }
      | undefined;
    const intent = trace?.events.find((event) => event.kind === "intent");
    expect((intent?.detail?.["attributes"] as Record<string, unknown>)?.["historyTurns"]).toBe(2);
    const subQueries = trace?.events
      .filter((event) => event.kind === "subquery")
      .map((event) => String(event.detail?.["text"] ?? ""));
    expect(subQueries).toContain(`hadis ${FOLLOW_UP_TOPIC}`);
    expect(
      trace?.events.some(
        (event) => event.kind === "refusal" && event.detail?.["trigger"] === "ungrounded_citation",
      ),
    ).toBe(false);
  }, 15000);

  it("still refuses the anaphoric follow-up when no prior turn carries the topic", async () => {
    const { store, token } = await wiredStore();
    await seedFollowUpHadith(store);
    currentStore = withDistanceFloor(store, 0.5);
    currentOverrides = {
      answerText: FOLLOW_UP_DRAFT,
      embedFor: followUpEmbedFor,
      routerReply: followUpRouter([]),
    };

    // A fresh session: the same question and the same draft, with no prior turn
    // to resolve the reference. The gate refuses exactly as it did before the
    // change — the fix adds retrieval evidence, it never licenses the earlier
    // answer's citation.
    const followUp = await postChat(token, { message: "Jelaskan hadits itu." });
    expect(followUp.status).toBe(200);
    expect(followUp.answer).not.toContain(FOLLOW_UP_CITATION);
    expect(followUp.answer).toBe("tidak menemukan dalil yang memadai");
    const trace = store.allTraces().get(followUp.meta.messageId) as
      | { events: { kind: string; detail?: Record<string, unknown> }[] }
      | undefined;
    expect(trace?.events.find((event) => event.kind === "refusal")?.detail?.["trigger"]).toBe(
      "ungrounded_citation",
    );
  }, 15000);

  it("keeps each session's follow-up history on that session", async () => {
    const { store, token } = await wiredStore();
    await seedFollowUpHadith(store);
    currentStore = withDistanceFloor(store, 0.5);
    const routerCalls: { role: string; content: string }[][] = [];
    currentOverrides = {
      answerText: FOLLOW_UP_DRAFT,
      embedFor: followUpEmbedFor,
      routerReply: followUpRouter(routerCalls),
    };

    const a = await postChat(token, { message: "Sebutkan hadis tentang menuntut ilmu!" });
    const b = await postChat(token, { message: "Apa hukum riba?" });
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const aFollowUp = await postChat(token, {
      message: "Jelaskan hadits itu.",
      sessionId: a.meta.sessionId,
    });
    const bFollowUp = await postChat(token, {
      message: "Jelaskan hadits itu.",
      sessionId: b.meta.sessionId,
    });
    expect(aFollowUp.status).toBe(200);
    expect(bFollowUp.status).toBe(200);

    // Call order is A1, B1, A2, B2. Each follow-up carries its own session's
    // turns and nothing from the other session — history is session-scoped.
    const prompt = (index: number) =>
      routerCalls[index]?.map((turn) => turn.content).join("\n") ?? "";
    expect(prompt(2)).toContain(FOLLOW_UP_TOPIC);
    expect(prompt(2)).not.toContain("riba");
    expect(prompt(3)).toContain("riba");
    expect(prompt(3)).not.toContain(FOLLOW_UP_TOPIC);
  }, 15000);

  /**
   * **The earlier answer is not the generator's citable material.**
   *
   * A session is seeded directly with a pair whose answer cites a label this run
   * does not retrieve, and the generator stub answers as a real model does when
   * the prompt shows it that label: it reuses it. The draft citing the earlier
   * answer's label is then refused by the citation gate — the user-visible
   * refusal this case must not produce — while a prompt that carries only this
   * run's evidence produces the retrieved label and ships the answer.
   */
  it("answers the seeded follow-up from this run's retrieval, not the earlier answer's label", async () => {
    const staleCitation = "HR. Ibn Majah no. 224";
    const currentCitation = "HR. Ibn Majah no. 100 (Sahih)";
    const staleDraft = `Menuntut ilmu itu kewajiban [${staleCitation}].`;
    const currentDraft = `Menuntut ilmu itu kewajiban bagi setiap muslim [${currentCitation}].`;
    const { store, token } = await wiredStore();
    await seedFollowUpHadith(store, currentCitation);
    currentStore = withDistanceFloor(store, 0.5);

    const userId = await runStoreEffect<string | null>(store.resolveUserId(token));
    if (userId === null) throw new Error("the wired store minted no user for this token");
    const sessionId = await runStoreEffect<string>(store.createChatSession({ userId }));
    for (const message of [
      { role: "user", content: `Sebutkan hadis tentang ${FOLLOW_UP_TOPIC}!` },
      { role: "assistant", content: staleDraft },
    ]) {
      await runStoreEffect(
        store.insertChatMessage({ sessionId, role: message.role, content: message.content }),
      );
    }

    currentOverrides = {
      // A generator that copies what its prompt presented: the draft is a
      // function of the turns the stage actually delivered.
      answerFor: (turns) =>
        turns.some((turn) => turn.content.includes(staleCitation)) ? staleDraft : currentDraft,
      embedFor: followUpEmbedFor,
      routerReply: followUpRouter([]),
    };

    const followUp = await postChat(token, { message: "Jelaskan hadits itu.", sessionId });
    expect(followUp.status).toBe(200);

    // The retrieved label is cited, the stale one is not named, and the answer
    // ships — the citations frame agrees it is grounded.
    expect(followUp.answer).toContain(currentCitation);
    expect(followUp.answer).not.toContain(staleCitation);
    const frame = JSON.parse(
      followUp.frames.find((f) => f.event === "citations")?.data ?? "null",
    ) as { refusal: boolean; citations: { label: string }[] };
    expect(frame.refusal).toBe(false);
    expect(
      frame.citations.some((citation) => citation.label.startsWith("HR. Ibn Majah no. 100")),
    ).toBe(true);

    // The router still carried the session's full pair; the assembled context holds
    // the reference turn ahead of this run's evidence and nothing else.
    const trace = store.allTraces().get(followUp.meta.messageId) as
      | { events: { kind: string; detail?: Record<string, unknown> }[] }
      | undefined;
    const intent = trace?.events.find((event) => event.kind === "intent");
    expect((intent?.detail?.["attributes"] as Record<string, unknown>)?.["historyTurns"]).toBe(2);
    const assembly = trace?.events.find((event) => event.kind === "assembly");
    expect(assembly?.detail?.["turnCount"]).toBe(2);
    expect(
      trace?.events.some(
        (event) => event.kind === "refusal" && event.detail?.["trigger"] === "ungrounded_citation",
      ),
    ).toBe(false);
  }, 15000);

  /**
   * A non-UUID `sessionId` cannot name a session (`chat_sessions.id` is a uuid), so
   * the contract refuses it with the existing 400 — before auth, the store, or any
   * pipeline stage.
   */
  it("rejects a non-UUID sessionId with the documented 400 and creates nothing (#271)", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "an answer that must never be produced" };
    spendCalls.length = 0;

    const res = await postRaw(token, { message: "Apa maksud Ayat Kursi?", sessionId: "en" });

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });

    // Nothing happens behind the rejection, measured rather than inferred.
    expect(spendCalls).toEqual([]);
    expect(store.allChatMessages()).toEqual([]);
    expect(store.allTraces().size).toBe(0);
    expect(store.allChatSessions()).toEqual([]);
  });

  it("names the offending field in the 400's diagnostic detail (#271)", async () => {
    // The DETAIL makes the rejection diagnosable in ops, naming the field that failed.
    const warnings: string[] = [];
    const parsed = await parseChatRequest(
      new Request("http://localhost/v1/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "hi", sessionId: "en" }),
      }),
      { warn: (msg, fields) => warnings.push(`${msg} ${JSON.stringify(fields ?? {})}`) },
    );
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error).toBe("invalid_request");
    expect(parsed.detail).toContain("sessionId");
    expect(warnings.join(" ")).toContain("sessionId");
  });

  it("escapes a control character the schema echoes back out of the logged detail", async () => {
    // Valibot embeds the received value in its message, so a JSON-legal control
    // character in a schema-invalid field would otherwise reach the log raw.
    // The schema detail is log-only and passes the boundary's sanitizer.
    const entries: { msg: string; fields?: Record<string, unknown> }[] = [];
    const parsed = await parseChatRequest(
      new Request("http://localhost/v1/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "hi", language: "i\u0001d" }),
      }),
      { warn: (msg, fields) => entries.push(fields === undefined ? { msg } : { msg, fields }) },
    );
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    expect(parsed.error).toBe("invalid_request");
    expect(parsed.detail).toContain("\\u0001");
    expect(parsed.detail).not.toContain("\u0001");
    const logged = String(entries[0]?.fields?.["detail"] ?? "");
    expect(logged).toContain("\\u0001");
    expect(logged).not.toContain("\u0001");
  });

  it("answers 404 for a well-formed but unknown session UUID, like a foreign one", async () => {
    const { store, token } = await wiredStore();
    currentStore = store;
    currentOverrides = { answerText: "ok" };
    // The format check must not become an existence oracle: a UUID that names
    // nothing and a UUID owned by someone else answer identically.
    const unknown = await postRaw(token, { message: "hi", sessionId: crypto.randomUUID() });
    const foreignSessionId = await runStoreEffect<string>(
      store.createChatSession({ userId: "someone-else" }),
    );
    const foreign = await postRaw(token, { message: "hi", sessionId: foreignSessionId });

    expect(unknown.status).toBe(404);
    expect(foreign.status).toBe(404);
    expect(await unknown.json()).toEqual(await foreign.json());
  });
});

/**
 * The malformed-body contract on the app side. The exact bodies Schemathesis
 * generates, plus the byte-level classes a schema-driven generator cannot name:
 * undecodable UTF-8, raw controls, missing media type, and an over-ceiling body.
 * Every rejection is a documented 4xx with the JSON error shape, and nothing
 * behind the boundary (session, message, trace, provider) runs.
 */
describe("POST /v1/chat — malformed-body contract", () => {
  /** Concatenate text and raw bytes into one request body. */
  function jsonBytes(...parts: (string | Uint8Array)[]): Uint8Array {
    const encoder = new TextEncoder();
    const chunks = parts.map((part) => (typeof part === "string" ? encoder.encode(part) : part));
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  async function postBytes(
    token: string | null,
    body: BodyInit | Uint8Array | null,
    contentType: string | null = "application/json",
  ): Promise<Response> {
    const headers: Record<string, string> = {};
    if (contentType !== null) headers["content-type"] = contentType;
    if (token !== null) headers.authorization = `Bearer ${token}`;
    return createApi().request(
      "/v1/chat",
      { method: "POST", headers, body: body as BodyInit | null },
      env,
    );
  }

  async function armedStore(): Promise<{
    store: ReturnType<typeof createMemoryRagStore>;
    token: string;
  }> {
    const { store, token } = await wiredStore();
    currentStore = store;
    await seed(store);
    currentOverrides = { answerText: "an answer that must never be produced" };
    spendCalls.length = 0;
    return { store, token };
  }

  it("rejects invalid UTF-8 with 400 invalid_encoding, never decoding it into a different message", async () => {
    const { store, token } = await armedStore();
    // A lone continuation byte is what a client sending raw C1 text produces;
    // `Request.text()` would turn it into U+FFFD and ask the pipeline a
    // question the user never typed.
    const body = jsonBytes('{"message":"Apa itu ', new Uint8Array([0x93]), '?"}');
    const res = await postBytes(token, body);

    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ error: "invalid_encoding" });
    expect(spendCalls).toEqual([]);
    expect(store.allChatMessages()).toEqual([]);
    expect(store.allChatSessions()).toEqual([]);
  });

  it("rejects a missing Content-Type with 415 unsupported_media_type", async () => {
    const { store, token } = await armedStore();
    const res = await postBytes(token, JSON.stringify({ message: "hello" }), null);
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: "unsupported_media_type" });
    expect(spendCalls).toEqual([]);
    expect(store.allChatSessions()).toEqual([]);
  });

  it("rejects a non-JSON Content-Type with 415", async () => {
    const { token } = await armedStore();
    const res = await postBytes(token, JSON.stringify({ message: "hello" }), "text/plain");
    expect(res.status).toBe(415);
    expect(await res.json()).toEqual({ error: "unsupported_media_type" });
    expect(spendCalls).toEqual([]);
  });

  it("rejects a body over the documented ceiling with 413 payload_too_large", async () => {
    const { store, token } = await armedStore();
    const body = JSON.stringify({ message: "hello", pad: "a".repeat(BODY_MAX_BYTES) });
    const res = await postBytes(token, body);
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
    expect(spendCalls).toEqual([]);
    expect(store.allChatSessions()).toEqual([]);
  });

  it("rejects the large NUL-padded message class with 400 invalid_request", async () => {
    const { store, token } = await armedStore();
    // The body the staging fuzz generated: a legal JSON string carrying 1,999
    // escaped U+0000, rejected by the contract's storable-text rule. It is here
    // because the app-side answer must be a 400, whatever the proxy in front
    // does with a body this size.
    const body = `{"message":")${"\\u0000".repeat(1999)}"}`;
    const res = await postBytes(token, body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request" });
    expect(spendCalls).toEqual([]);
    expect(store.allChatMessages()).toEqual([]);
  });

  it("rejects raw NUL and control padding with 400 invalid_json", async () => {
    const { token } = await armedStore();
    for (const pad of [new Uint8Array([0x00]), new Uint8Array([0x01]), new Uint8Array([0x1f])]) {
      const res = await postBytes(token, jsonBytes('{"message":"a', pad, 'b"}'));
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_json" });
    }
    expect(spendCalls).toEqual([]);
  });

  it("rejects a JSON body of the wrong shape with 400 invalid_request", async () => {
    const { token } = await armedStore();
    for (const raw of ["[]", "null", '"message"', "{}", '{"message":42}']) {
      const res = await postBytes(token, raw);
      expect(res.status, raw).toBe(400);
      expect(await res.json(), raw).toEqual({ error: "invalid_request" });
    }
    expect(spendCalls).toEqual([]);
  });
});
