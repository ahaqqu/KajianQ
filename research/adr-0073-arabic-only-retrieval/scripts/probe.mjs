#!/usr/bin/env bun
/**
 * probe.mjs — the paid step's feasibility check, run before the corpus embed:
 * prove the wire answers at the configured dimensions, measure the metered
 * tokens-per-character on this corpus, and project the full corpus cost.
 *
 *   GOOGLE_EMBEDDING_API_KEY=… bun scripts/probe.mjs [--sample 48]
 *
 * Writes `.scratch/adr-0073-retrieval/probe.json`; no corpus embedding yet.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { cosine, costMicroUsd, countTokens, embedBatch, loadEmbedder } from "./embed-lib.mjs";

const CHUNKS = ".scratch/adr-0073-retrieval/al-umm-chunks.jsonl";
const OUT = ".scratch/adr-0073-retrieval/probe.json";

const args = process.argv.slice(2);
const sampleAt = args.indexOf("--sample");
const sampleSize = sampleAt === -1 ? 48 : Number(args[sampleAt + 1]);

const embedder = loadEmbedder();
const rows = readFileSync(CHUNKS, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

// A deterministic stride sample across the whole store, so the token ratio is
// not taken from one chapter's style.
const stride = Math.max(1, Math.floor(rows.length / sampleSize));
const sample = [];
for (let i = 0; i < rows.length && sample.length < sampleSize; i += stride) sample.push(rows[i]);

const texts = sample.map((row) => row.text);
const first = await embedBatch(embedder, texts.slice(0, Math.ceil(texts.length / 2)));
const second = await embedBatch(embedder, texts.slice(Math.ceil(texts.length / 2)));
// The embeddings wire reports no `usage`; the vendor's own countTokens is the
// tokenizer behind the invoice, so the projection uses it rather than a guess.
const tokens = await countTokens(embedder, texts);
const chars = texts.reduce((n, t) => n + t.length, 0);
const tokensPerChar = tokens / chars;
const corpusChars = rows.reduce((n, r) => n + r.chars, 0);
const projectedTokens = Math.round(tokensPerChar * corpusChars);
const projectedCost = costMicroUsd(embedder, projectedTokens);

// Determinism: the same text embedded twice should land on (near) the same vector.
const again = await embedBatch(embedder, [texts[0]]);
const determinism = cosine(first.vectors[0], again.vectors[0]);

const report = {
  vendor: embedder.vendorId,
  model: embedder.modelId,
  dimensions: embedder.dimensions,
  sample: texts.length,
  promptTokensFromCountTokens: tokens,
  sampleChars: chars,
  tokensPerChar: Number(tokensPerChar.toFixed(4)),
  corpusChunks: rows.length,
  corpusChars,
  projectedPromptTokens: projectedTokens,
  projectedCostUsd: Number((projectedCost / 1_000_000).toFixed(4)),
  priceMicroUsdPerMTok: embedder.priceInMicroUsdPerMTok,
  sameTextCosine: Number(determinism.toFixed(6)),
  vectorNorm: Number(Math.sqrt(first.vectors[0].reduce((n, x) => n + x * x, 0)).toFixed(4)),
  spendSoFarUsd: Number(
    (
      costMicroUsd(embedder, tokens + (await countTokens(embedder, [texts[0]]))) / 1_000_000
    ).toFixed(6),
  ),
};

mkdirSync(".scratch/adr-0073-retrieval", { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
