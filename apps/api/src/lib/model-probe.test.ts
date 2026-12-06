import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { parseModelTestRequest, probeModelCandidate, stringEnvOf } from "./model-probe";

/**
 * The Models tab's probe: one bounded synthetic call to the named catalog candidate.
 * The fake transport pins what leaves the server — the catalog's model id, a capped
 * completion — and what a failure says (the missing key's name, never a credential),
 * while a success reports the small thing the model answered.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const CHAT_OK = {
  choices: [{ message: { content: "OK" } }],
  usage: { prompt_tokens: 7, completion_tokens: 1 },
};
const EMBED_OK = {
  data: [{ embedding: Array.from({ length: 1536 }, () => 0.01) }],
  usage: { prompt_tokens: 5 },
};
const DECISION_OK = {
  answers: { probe: { type: "noul", noul: 0.95 } },
  usage: { input_tokens: 9 },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("probeModelCandidate", () => {
  it("probes the generator with a capped synthetic prompt and reports the answer", async () => {
    const calls: { url: string; body: string }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), body: String(init?.body ?? "") });
        return jsonResponse(CHAT_OK);
      }),
    );

    const result = await probeModelCandidate(
      { role: "generator", provider: "ollama-cloud", modelId: "deepseek-v4.1-flash" },
      { OLLAMA_API_KEY: "sk-test" },
    );

    expect(result.ok).toBe(true);
    expect(result.detail).toBe("OK");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(result.costMicroUsd).toBeGreaterThanOrEqual(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("/chat/completions");
    const body = JSON.parse(calls[0]?.body ?? "{}") as Record<string, unknown>;
    expect(body.model).toBe("deepseek-v4.1-flash");
    expect(body.max_tokens).toBe(8);
  });

  it("names the missing key instead of calling the vendor", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const result = await probeModelCandidate(
      { role: "generator", provider: "ollama-cloud", modelId: "deepseek-v4.1-flash" },
      {},
    );

    expect(result.ok).toBe(false);
    expect(result.error).toContain("OLLAMA_API_KEY");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fails an embedding whose width does not match the catalog", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ data: [{ embedding: [0.1, 0.2] }] })),
    );

    const result = await probeModelCandidate(
      { role: "embedder", provider: "google", modelId: "gemini-embedding-001" },
      { GOOGLE_EMBEDDING_API_KEY: "sk-test" },
    );

    expect(result.ok).toBe(false);
    expect(result.error).toContain("2 dimensions");
    expect(result.error).toContain("1536");
  });

  it("reports a matching embedding by its width", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(EMBED_OK)),
    );

    const result = await probeModelCandidate(
      { role: "embedder", provider: "google", modelId: "gemini-embedding-001" },
      { GOOGLE_EMBEDDING_API_KEY: "sk-test" },
    );

    expect(result.ok).toBe(true);
    expect(result.detail).toBe("1536 dimensions");
  });

  it("probes the decision role through its typed wire", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse(DECISION_OK)),
    );

    const result = await probeModelCandidate(
      { role: "decision", provider: "ollama-cloud-decisions", modelId: "clef:27b" },
      { OLLAMA_API_KEY: "sk-test" },
    );

    expect(result.ok).toBe(true);
    expect(result.detail).toBe("1 answer");
  });

  it("refuses a candidate the role's capability does not accept", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);

    const result = await probeModelCandidate(
      { role: "generator", provider: "google", modelId: "gemini-embedding-001" },
      { GOOGLE_EMBEDDING_API_KEY: "sk-test" },
    );

    expect(result.ok).toBe(false);
    expect(result.error).toContain("does not declare it");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses a bench role", async () => {
    const result = await probeModelCandidate(
      { role: "generator-candidates", provider: "ollama-cloud", modelId: "deepseek-v4.1-flash" },
      { OLLAMA_API_KEY: "sk-test" },
    );
    expect(result.ok).toBe(false);
    expect(result.error).toContain("not a serving role");
  });
});

describe("parseModelTestRequest", () => {
  it("accepts the three names and refuses a body missing one", () => {
    expect(
      parseModelTestRequest({ role: "generator", provider: "ollama-cloud", modelId: "m" }),
    ).toEqual({
      ok: true,
      request: { role: "generator", provider: "ollama-cloud", modelId: "m" },
    });
    expect(parseModelTestRequest({ role: "generator", provider: "" }).ok).toBe(false);
    expect(parseModelTestRequest(null).ok).toBe(false);
  });
});

describe("stringEnvOf", () => {
  it("keeps string bindings and drops the rest", () => {
    expect(stringEnvOf({ OLLAMA_API_KEY: "k", ASSETS: { fetch() {} }, N: 1 })).toEqual({
      OLLAMA_API_KEY: "k",
    });
  });
});
