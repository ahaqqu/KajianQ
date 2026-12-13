#!/usr/bin/env bun
/**
 * embed-lib.mjs — the one provider call this harness makes, resolved from the
 * repository's provider catalog so the experiment cannot silently use a
 * different model than the corpus will.
 *
 * The wire is the catalog's `chat-completions` protocol embedding form
 * (`POST <baseUrl>/embeddings`, `{model, input, dimensions}`), the same body the
 * infra adapter builds in `packages/infra/src/providers/chat-wire.ts`. The key
 * comes from the resolved `apiKeyEnv` and is never printed or written.
 */
import { readFileSync } from "node:fs";

const MODELS_PATH = new URL("../../../packages/infra/src/providers/models.json", import.meta.url);

export function loadEmbedder(role = "embedder") {
  const catalog = JSON.parse(readFileSync(MODELS_PATH, "utf8"));
  const chain = catalog.roles?.[role]?.chain ?? [];
  const [vendorId, modelId] = String(chain[0] ?? "").split(":");
  if (!vendorId || !modelId) throw new Error(`role ${role} has no embeddable chain head`);
  const vendor = catalog.vendors[vendorId];
  const model = vendor?.models?.[modelId];
  if (!vendor || !model) throw new Error(`unknown ${vendorId}:${modelId}`);
  if (!model.capabilities?.includes("embed")) throw new Error(`${modelId} is not an embedder`);
  const key = process.env[vendor.apiKeyEnv];
  if (!key) throw new Error(`${vendor.apiKeyEnv} is unset; export it before any paid run`);
  return {
    vendorId,
    modelId,
    baseUrl: vendor.baseUrl,
    dimensions: model.dimensions,
    priceInMicroUsdPerMTok: model.priceMicroUsdPerMTok?.in ?? 0,
    key,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Embed one batch. Returns vectors in input order plus the vendor's metered
 * prompt tokens (null when it reported none). Retries only the failures that
 * can succeed on a retry; a 4xx other than 429 is a hard error.
 */
export async function embedBatch(embedder, texts) {
  if (texts.length === 0) return { vectors: [], promptTokens: 0 };
  let lastError;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (attempt > 0) await sleep(1500 * 2 ** (attempt - 1));
    const started = Date.now();
    let response;
    try {
      response = await fetch(`${embedder.baseUrl}/embeddings`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${embedder.key}`,
        },
        body: JSON.stringify({
          model: embedder.modelId,
          input: texts,
          dimensions: embedder.dimensions,
        }),
      });
    } catch (err) {
      lastError = err;
      continue;
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      lastError = new Error(`HTTP ${response.status} from embeddings: ${body.slice(0, 300)}`);
      if (response.status === 429 || response.status >= 500) continue;
      throw lastError;
    }
    const json = await response.json();
    const vectors = (json.data ?? [])
      .slice()
      .sort((a, b) => (a.index ?? 0) - (b.index ?? 0))
      .map((d) => d.embedding ?? []);
    if (vectors.length !== texts.length) {
      throw new Error(`embeddings returned ${vectors.length} vectors for ${texts.length} texts`);
    }
    for (const vector of vectors) {
      if (vector.length !== embedder.dimensions) {
        throw new Error(
          `embeddings returned ${vector.length} dims, expected ${embedder.dimensions}`,
        );
      }
    }
    return {
      vectors: vectors.map((v) => Float32Array.from(v)),
      promptTokens: typeof json.usage?.prompt_tokens === "number" ? json.usage.prompt_tokens : null,
      ms: Date.now() - started,
    };
  }
  throw lastError ?? new Error("embedding failed");
}

/** Cosine similarity for already-normalized-or-not vectors. */
export function cosine(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i];
    const y = b[i];
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Cost of `tokens` prompt tokens in micro-USD, from the catalog's price. */
export function costMicroUsd(embedder, tokens) {
  return (tokens * embedder.priceInMicroUsdPerMTok) / 1_000_000;
}

/**
 * The vendor's own token count for a list of texts (free endpoint), used for
 * cost accounting because the embeddings wire returns no `usage` block. Batches
 * are caller-sized; the endpoint returns the sum over `contents`.
 */
export async function countTokens(embedder, texts) {
  if (texts.length === 0) return 0;
  const root = embedder.baseUrl.replace(/\/openai\/?$/u, "");
  let lastError;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1));
    try {
      const response = await fetch(`${root}/models/${embedder.modelId}:countTokens`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": embedder.key,
        },
        body: JSON.stringify({
          contents: texts.map((text) => ({ parts: [{ text }] })),
        }),
      });
      if (!response.ok) {
        const body = await response.text().catch(() => "");
        lastError = new Error(`HTTP ${response.status} from countTokens: ${body.slice(0, 300)}`);
        if (response.status === 429 || response.status >= 500) continue;
        throw lastError;
      }
      const json = await response.json();
      return typeof json.totalTokens === "number" ? json.totalTokens : 0;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError ?? new Error("countTokens failed");
}
