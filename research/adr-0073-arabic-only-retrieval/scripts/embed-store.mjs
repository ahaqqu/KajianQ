#!/usr/bin/env bun
/**
 * embed-store.mjs — the paid step: embed a store (al-Umm's Arabic chunks, or the
 * Indonesian side of the hadith control) with the catalog's `embedder` model.
 *
 * Batches are sized by characters so no request approaches the vendor's input
 * limit; batch order is deterministic, and each finished batch is appended to a
 * parts file so a crash resumes without paying for completed batches again.
 * Vectors are written as little-endian float32 in input order, beside an ids
 * file and a stats file carrying the vendor-tokenised prompt count and its cost.
 *
 *   GOOGLE_EMBEDDING_API_KEY=… bun scripts/embed-store.mjs \
 *     --name al-umm --input .scratch/…/al-umm-chunks.jsonl --text-field text
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { costMicroUsd, countTokens, embedBatch, loadEmbedder } from "./embed-lib.mjs";

const DIR = ".scratch/adr-0073-retrieval";
const MAX_CHARS_PER_REQUEST = 24_000;
const MAX_TEXTS_PER_REQUEST = 64;
const TOKEN_COUNT_BATCH = 400;

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const at = args.indexOf(flag);
  return at === -1 ? fallback : args[at + 1];
};
const name = valueOf("--name", null);
const input = valueOf("--input", null);
const textField = valueOf("--text-field", "text");
const idField = valueOf("--id-field", "id");
if (!name || !input) throw new Error("--name and --input are required");

const embedder = loadEmbedder();
const rows = readFileSync(input, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const texts = rows.map((row) => row[textField]);
const ids = rows.map((row) => row[idField]);

// Deterministic batches: greedy fill under both caps.
const batches = [];
let current = [];
let chars = 0;
for (let i = 0; i < texts.length; i += 1) {
  const length = texts[i].length;
  if (
    current.length > 0 &&
    (chars + length > MAX_CHARS_PER_REQUEST || current.length === MAX_TEXTS_PER_REQUEST)
  ) {
    batches.push(current);
    current = [];
    chars = 0;
  }
  current.push(i);
  chars += length;
}
if (current.length > 0) batches.push(current);

const partsPath = `${DIR}/${name}.parts.jsonl`;
const done = new Map();
if (existsSync(partsPath)) {
  for (const line of readFileSync(partsPath, "utf8").split("\n")) {
    if (!line) continue;
    const part = JSON.parse(line);
    done.set(part.batch, part.vectors);
  }
}

// Exact vendor-tokenised size of the store, for the cost line (the embeddings
// wire reports no usage block). Cached so a resumed run does not re-count.
const tokensPath = `${DIR}/${name}.tokens.json`;
let promptTokens;
if (existsSync(tokensPath)) {
  promptTokens = JSON.parse(readFileSync(tokensPath, "utf8")).promptTokens;
} else {
  promptTokens = 0;
  for (let i = 0; i < texts.length; i += TOKEN_COUNT_BATCH) {
    promptTokens += await countTokens(embedder, texts.slice(i, i + TOKEN_COUNT_BATCH));
  }
  writeFileSync(tokensPath, JSON.stringify({ promptTokens }));
}

const projectedCostUsd = costMicroUsd(embedder, promptTokens) / 1_000_000;
if (projectedCostUsd > 0.8) {
  throw new Error(
    `projected store cost $${projectedCostUsd.toFixed(2)} exceeds the $0.80 brief cap; refusing to embed`,
  );
}
console.log(
  JSON.stringify({
    name,
    texts: texts.length,
    batches: batches.length,
    promptTokens,
    projectedCostUsd: Number(projectedCostUsd.toFixed(4)),
  }),
);

const startedAt = Date.now();
let requests = 0;
const pending = [...batches.keys()].filter((index) => !done.has(index));
let cursor = 0;
// A small worker pool: the vendor answers one batch in seconds and the cap is
// request-rate, not tokens, so four in flight keeps the run under the brief's
// wall-clock without approaching any published limit.
const workers = Array.from({ length: Math.min(4, pending.length) }, async () => {
  while (cursor < pending.length) {
    const index = pending[cursor];
    cursor += 1;
    const result = await embedBatch(
      embedder,
      batches[index].map((i) => texts[i]),
    );
    requests += 1;
    const encoded = result.vectors.map((vector) => Buffer.from(vector.buffer).toString("base64"));
    writeFileSync(
      partsPath,
      JSON.stringify({ batch: index, vectors: encoded, ms: result.ms }) + "\n",
      {
        flag: "a",
      },
    );
    done.set(index, encoded);
    if ([...done.keys()].length % 10 === 0) {
      console.log(
        JSON.stringify({
          embedded: [...done.keys()].length,
          total: batches.length,
          requests,
          ms: Date.now() - startedAt,
        }),
      );
    }
  }
});
await Promise.all(workers);
console.log(
  JSON.stringify({
    embedded: [...done.keys()].length,
    total: batches.length,
    requests,
    ms: Date.now() - startedAt,
  }),
);

// Assemble in input order and check the count.
const allVectors = new Float32Array(texts.length * embedder.dimensions);
let seen = 0;
for (const [index, batch] of batches.entries()) {
  const encoded = done.get(index);
  if (!encoded) throw new Error(`batch ${index} missing from the parts file`);
  for (const [offset, textIndex] of batch.entries()) {
    const bytes = Buffer.from(encoded[offset], "base64");
    const vector = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4);
    allVectors.set(vector, textIndex * embedder.dimensions);
    seen += 1;
  }
}
if (seen !== texts.length) throw new Error(`assembled ${seen} vectors for ${texts.length} texts`);

mkdirSync(DIR, { recursive: true });
writeFileSync(`${DIR}/${name}.f32`, new Uint8Array(allVectors.buffer));
writeFileSync(`${DIR}/${name}.ids.json`, JSON.stringify(ids));
const costUsd = costMicroUsd(embedder, promptTokens) / 1_000_000;
const stats = {
  name,
  model: `${embedder.vendorId}:${embedder.modelId}`,
  dimensions: embedder.dimensions,
  texts: texts.length,
  batches: batches.length,
  requests,
  promptTokensFromCountTokens: promptTokens,
  tokensPerChar: Number((promptTokens / texts.reduce((n, t) => n + t.length, 0)).toFixed(4)),
  costUsd: Number(costUsd.toFixed(4)),
  wallClockMs: Date.now() - startedAt,
};
writeFileSync(`${DIR}/${name}.stats.json`, JSON.stringify(stats, null, 1));
console.log(JSON.stringify(stats, null, 1));

// One cheap self-check that the assembled file is readable and sane: the first
// vector must be finite and non-zero.
const first = allVectors.slice(0, embedder.dimensions);
if (first.some((x) => !Number.isFinite(x)) || first.every((x) => x === 0)) {
  throw new Error("assembled vector 0 is not finite");
}
