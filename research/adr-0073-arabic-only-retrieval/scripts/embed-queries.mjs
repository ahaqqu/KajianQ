#!/usr/bin/env bun
/**
 * embed-queries.mjs — the paid step for every query in the experiment: the
 * Indonesian and Arabic questions for al-Umm, the Indonesian questions for the
 * hadith control, the harness proofs, and the planted synthetic passage.
 *
 * One call per set keeps cost visible; all vectors are written to one JSON with
 * the set and the text, so the report can quote a failing question by ID.
 *
 *   GOOGLE_EMBEDDING_API_KEY=… bun scripts/embed-queries.mjs
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { costMicroUsd, countTokens, embedBatch, loadEmbedder } from "./embed-lib.mjs";

const DIR = ".scratch/adr-0073-retrieval";
const DATA = "research/adr-0073-arabic-only-retrieval/data";

const readJsonl = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

const embedder = loadEmbedder();
const entries = [];

for (const row of readJsonl(`${DATA}/questions.jsonl`)) {
  entries.push({ set: "umm-id", id: row.q_id, text: row.question_id, target: row.target });
  entries.push({ set: "umm-ar", id: row.q_id, text: row.question_ar, target: row.target });
}
for (const row of readJsonl(`${DATA}/hadith-questions.jsonl`)) {
  entries.push({ set: "hadith-id", id: row.h_id, text: row.question_id, target: row.target });
}
for (const row of readJsonl(`${DATA}/proofs.jsonl`)) {
  entries.push({ set: row.set, id: row.p_id, text: row.question, target: row.target });
}
const plantedPath = `${DIR}/planted-passage.json`;
if (existsSync(plantedPath)) {
  const planted = JSON.parse(readFileSync(plantedPath, "utf8"));
  entries.push({ set: "planted-doc", id: planted.id, text: planted.text, target: planted.id });
}

const startedAt = Date.now();
const output = [];
let promptTokens = 0;
let requests = 0;
for (const set of new Set(entries.map((entry) => entry.set))) {
  const rows = entries.filter((entry) => entry.set === set);
  const result = await embedBatch(
    embedder,
    rows.map((row) => row.text),
  );
  requests += 1;
  promptTokens += await countTokens(
    embedder,
    rows.map((row) => row.text),
  );
  for (const [index, row] of rows.entries()) {
    output.push({ ...row, vector: Array.from(result.vectors[index]) });
  }
}

writeFileSync(
  `${DIR}/query-embeddings.json`,
  JSON.stringify({
    model: `${embedder.vendorId}:${embedder.modelId}`,
    dimensions: embedder.dimensions,
    queries: output,
  }),
);
const costUsd = costMicroUsd(embedder, promptTokens) / 1_000_000;
const stats = {
  queries: output.length,
  bySet: Object.fromEntries(
    [...new Set(entries.map((e) => e.set))].map((set) => [
      set,
      entries.filter((e) => e.set === set).length,
    ]),
  ),
  requests,
  promptTokensFromCountTokens: promptTokens,
  costUsd: Number(costUsd.toFixed(4)),
  wallClockMs: Date.now() - startedAt,
};
writeFileSync(`${DIR}/query-embeddings.stats.json`, JSON.stringify(stats, null, 1));
console.log(JSON.stringify(stats, null, 1));
