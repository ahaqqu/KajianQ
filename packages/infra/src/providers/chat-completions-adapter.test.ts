import { Effect, Stream } from "effect";
import { describe, expect, it } from "vite-plus/test";
import {
  createChatCompletionsProvider,
  errorKindForStatus,
  isRetryable,
  type FetchLike,
} from "./chat-completions-adapter";
import { chatBody, jsonResponse, testVendor } from "./test-fixtures";
import { runFail } from "@app/rag-core/testing";
import type { StreamHandle } from "@app/rag-core";

function makeProvider(modelId: "m-chat" | "m-embed", fetchImpl: FetchLike, apiKey = "k-1") {
  return createChatCompletionsProvider({
    vendor: testVendor,
    modelId,
    model: testVendor.models[modelId],
    apiKey,
    fetchImpl,
  });
}

/** Drain a StreamHandle's deltas and resolve its deferred cost. */
async function consume(handle: StreamHandle) {
  const chunks = await Effect.runPromise(Stream.runCollect(handle.deltas));
  const cost = await Effect.runPromise(handle.cost());
  return { text: Array.from(chunks).join(""), cost };
}

describe("chat-completions adapter", () => {
  it("generate posts to the chat-completions wire and computes cost from usage × price", async () => {
    const calls: { url: string; body: Record<string, unknown>; auth: string | undefined }[] = [];
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body), auth: init.headers.authorization });
      return jsonResponse(chatBody());
    };
    const provider = makeProvider("m-chat", fetchImpl);

    const result = await Effect.runPromise(
      provider.generate({
        turns: [{ role: "user", content: "hi" }],
        options: { temperature: 0.2 },
      }),
    );

    expect(result.text).toBe("hello there");
    // 12 tokens in @ 500 µ$/MTok + 34 out @ 3000 µ$/MTok → 0.006 + 0.102 µ$
    expect(result.cost.tokensIn).toBe(12);
    expect(result.cost.tokensOut).toBe(34);
    expect(result.cost.costMicroUsd).toBe(Math.ceil((12 * 500 + 34 * 3000) / 1e6));
    expect(result.cost.modelId).toBe("m-chat");
    expect(result.cost.estimated).toBeFalsy(); // metered usage → not an estimate

    const first = calls[0];
    expect(first?.url).toBe("https://example.invalid/v1/chat/completions");
    expect(first?.auth).toBe("Bearer k-1");
    expect(first?.body.model).toBe("m-chat");
    expect(first?.body.stream).toBe(false);
    expect(first?.body.temperature).toBe(0.2);
  });

  it("generate without usage reports an estimated cost, marked estimated", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse({ choices: [{ message: { content: "hi there" } }] });
    const provider = makeProvider("m-chat", fetchImpl);
    const result = await Effect.runPromise(
      provider.generate({
        turns: [{ role: "user", content: "12345678" }], // 8 chars → est. 2 tokens
      }),
    );
    expect(result.cost.tokensIn).toBe(2);
    expect(result.cost.tokensOut).toBe(0);
    expect(result.cost.estimated).toBe(true);
  });

  it("carries the wire finish_reason on the generation result", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse({
        choices: [{ message: { content: "cut" }, finish_reason: "length" }],
        usage: { prompt_tokens: 2, completion_tokens: 3 },
      });
    const provider = makeProvider("m-chat", fetchImpl);
    const result = await Effect.runPromise(
      provider.generate({ turns: [{ role: "user", content: "hi" }] }),
    );
    expect(result.finishReason).toBe("length");
  });

  it("maps HTTP statuses to retryable/non-retryable error kinds", () => {
    expect(errorKindForStatus(429)).toBe("rate_limited");
    expect(errorKindForStatus(500)).toBe("server");
    expect(errorKindForStatus(401)).toBe("bad_request");
    expect(isRetryable("rate_limited")).toBe(true);
    expect(isRetryable("server")).toBe(true);
    expect(isRetryable("transport")).toBe(true);
    expect(isRetryable("bad_request")).toBe(false);
    expect(isRetryable("exhausted")).toBe(false);
  });

  it("a non-retryable failure surfaces the typed ProviderError", async () => {
    const fetchImpl: FetchLike = async () => jsonResponse({ error: { message: "bad key" } }, 401);
    const provider = makeProvider("m-chat", fetchImpl);
    const err = await runFail(provider.generate({ turns: [{ role: "user", content: "hi" }] }));
    expect(err._tag).toBe("ProviderError");
    expect(err.kind).toBe("bad_request");
  });

  it("error responses include the vendor's message body (capped)", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse({ error: { message: "quota exceeded for this key" } }, 429);
    const provider = makeProvider("m-chat", fetchImpl);
    const err = await runFail(provider.generate({ turns: [{ role: "user", content: "hi" }] }));
    expect(err.message).toContain("quota exceeded");
    expect(err._tag).toBe("ProviderError");
  });

  it("embed posts to the embeddings wire and aligns vectors with inputs", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return jsonResponse({
        data: [{ embedding: [0.1, 0.2] }, { embedding: [0.3, 0.4] }],
        usage: { prompt_tokens: 9 },
      });
    };
    const provider = makeProvider("m-embed", fetchImpl);

    const result = await Effect.runPromise(provider.embed({ texts: ["a", "b"], dimensions: 8 }));
    expect(result.vectors).toEqual([
      [0.1, 0.2],
      [0.3, 0.4],
    ]);
    expect(result.cost.tokensIn).toBe(9);
    expect(result.cost.estimated).toBeFalsy(); // metered prompt tokens
    expect(bodies[0]?.model).toBe("m-embed");
    expect(bodies[0]?.dimensions).toBe(8);
  });

  it("embed requests the configured dimensions when the caller does not ask", async () => {
    // Regression pin for the first real corpus ingest: a live embedding
    // endpoint returns its native size (3072) unless `dimensions` is sent, and
    // the store rejects anything but the schema's 1536. Every in-repo caller
    // that omits `spec.dimensions` — the ingestion pipeline, the chat
    // retriever — must therefore get the model's configured dimensionality,
    // not the vendor's default.
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return jsonResponse({ data: [{ embedding: [0.1, 0.2] }] });
    };
    const provider = makeProvider("m-embed", fetchImpl);

    await Effect.runPromise(provider.embed({ texts: ["a"] }));

    // The fixture's m-embed declares dimensions: 8.
    expect(bodies[0]?.dimensions).toBe(8);
  });

  it("embed lets an explicit caller dimension win over the configured one", async () => {
    const bodies: Record<string, unknown>[] = [];
    const fetchImpl: FetchLike = async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      return jsonResponse({ data: [{ embedding: [0.1, 0.2] }] });
    };
    const provider = makeProvider("m-embed", fetchImpl);

    await Effect.runPromise(provider.embed({ texts: ["a"], dimensions: 4 }));

    expect(bodies[0]?.dimensions).toBe(4);
  });

  it("embed without usage estimates tokens from chars, never the text count", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse({ data: [{ embedding: [0.1] }, { embedding: [0.2] }] });
    const provider = makeProvider("m-embed", fetchImpl);
    // Two long-ish texts: estimate must be char-derived (≈10 tokens), NOT 2.
    const result = await Effect.runPromise(
      provider.embed({
        texts: ["12345678", "12345678"], // 8 chars each → 2+2 estimated tokens
      }),
    );
    expect(result.cost.tokensIn).toBe(4);
    expect(result.cost.estimated).toBe(true);
    expect(result.cost.tokensIn).not.toBe(2); // the old text-count bug
  });

  it("embed rejects a misaligned vector count as a server error", async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse({ data: [{ embedding: [0.1] }], usage: { prompt_tokens: 1 } });
    const provider = makeProvider("m-embed", fetchImpl);
    const err = await runFail(provider.embed({ texts: ["a", "b"] }));
    expect(err.kind).toBe("server");
  });

  it("stream yields deltas and resolves cost from the final usage chunk", async () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"Hel"}}]}',
      'data: {"choices":[{"delta":{"content":"lo"}}]}',
      'data: {"usage":{"prompt_tokens":5,"completion_tokens":2},"choices":[{"delta":{}}]}',
      "data: [DONE]",
    ].join("\n\n");
    const fetchImpl: FetchLike = async () =>
      new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    const provider = makeProvider("m-chat", fetchImpl);

    const handle = await Effect.runPromise(
      provider.stream({ turns: [{ role: "user", content: "hi" }] }),
    );
    const { text, cost } = await consume(handle);
    expect(text).toBe("Hello");
    expect(cost.tokensIn).toBe(5);
    expect(cost.tokensOut).toBe(2);
    expect(cost.estimated).toBeFalsy(); // usage chunk was metered
  });

  it("stream without usage reports an estimated cost (never metered-zero)", async () => {
    const sse = ['data: {"choices":[{"delta":{"content":"abcdefgh"}}]}', "data: [DONE]"].join(
      "\n\n",
    );
    const fetchImpl: FetchLike = async () =>
      new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } });
    const provider = makeProvider("m-chat", fetchImpl);

    const handle = await Effect.runPromise(
      provider.stream({
        turns: [{ role: "user", content: "12345678" }], // 8 chars → est. 2 in
      }),
    );
    const { cost } = await consume(handle);
    expect(cost.tokensIn).toBe(2); // estimate: ceil(8/4)
    expect(cost.tokensOut).toBe(2); // estimate: ceil(8/4)
    expect(cost.estimated).toBe(true);
    expect(cost.costMicroUsd).toBeGreaterThan(0);
  });

  it("capability mismatch is a bad_request, not a wire call", async () => {
    const fetchImpl: FetchLike = async () => {
      throw new Error("must not be called");
    };
    const embedOnly = makeProvider("m-embed", fetchImpl);
    const err = await runFail(embedOnly.generate({ turns: [{ role: "user", content: "x" }] }));
    expect(err.kind).toBe("bad_request");
  });

  it("a stream failing mid-flight fails the cost effect with a transport error", async () => {
    const sse = ['data: {"choices":[{"delta":{"content":"Hel"}}]}'].join("\n\n");
    const fetchImpl: FetchLike = async () =>
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode(sse));
            controller.error(new Error("wire cut"));
          },
        }),
        { status: 200, headers: { "content-type": "text/event-stream" } },
      );
    const provider = makeProvider("m-chat", fetchImpl);
    const handle = await Effect.runPromise(
      provider.stream({ turns: [{ role: "user", content: "hi" }] }),
    );
    const exit = await Effect.runPromiseExit(Stream.runCollect(handle.deltas));
    expect(exit._tag).toBe("Failure");
    // The mid-flight failure fails cost with a typed transport ProviderError
    // (shared: @app/rag-core/testing's runFail).
    const costFailure = await runFail(handle.cost());
    expect(costFailure._tag).toBe("ProviderError");
    expect(costFailure.kind).toBe("transport");
  });
});
