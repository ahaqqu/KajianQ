#!/usr/bin/env bun
/**
 * dump-hadith.mjs — free step for the translated-corpus control: download the
 * Arabic + Indonesian editions of one hadith collection through the same parser
 * and alignment the repo's hadith ingestion uses, and write a deterministic
 * 1,000-document Indonesian store plus 30 candidate target passages.
 *
 * The point of the arm: a store that DOES carry a translation. Retrieval there is
 * same-language (Indonesian question → Indonesian passage), which is the ceiling
 * the Arabic-only store is compared against.
 *
 *   bun scripts/dump-hadith.mjs [--collection bukhari] [--docs 1000] [--candidates 30]
 *
 * Network is the edition fetch only (free); no provider call. Files are cached
 * under the gitignored scratch dir.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import * as domain from "../../../packages/kajianq-domain/src/index.ts";

const DIR = ".scratch/adr-0073-retrieval";
const BASE = "https://cdn.jsdelivr.net/gh/fawazahmed0/hadith-api@1/editions";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const at = args.indexOf(flag);
  return at === -1 ? fallback : args[at + 1];
};
const collection = valueOf("--collection", "bukhari");
const docCount = Number(valueOf("--docs", 1000));
const candidateCount = Number(valueOf("--candidates", 30));

async function cachedEdition(lang) {
  const path = `${DIR}/${lang}-${collection}.json`;
  if (!existsSync(path)) {
    const response = await fetch(`${BASE}/${lang}-${collection}.json`);
    if (!response.ok) throw new Error(`edition fetch ${lang} failed: HTTP ${response.status}`);
    writeFileSync(path, new Uint8Array(await response.arrayBuffer()));
  }
  return JSON.parse(readFileSync(path, "utf8"));
}

mkdirSync(DIR, { recursive: true });
const [arabic, indonesian] = await Promise.all([cachedEdition("ara"), cachedEdition("ind")]);
const corpus = domain.buildHadithCorpus({
  arabic: { [collection]: arabic },
  indonesian: { [collection]: indonesian },
});

const usable = corpus.records.filter((r) => r.textId !== null && r.textId.trim().length > 0);
if (usable.length < docCount) throw new Error(`only ${usable.length} aligned records`);

// Deterministic stride sample across the collection, so the store is not one book.
const docs = [];
const stride = Math.max(1, Math.floor(usable.length / docCount));
for (let i = 0; i < usable.length && docs.length < docCount; i += stride) {
  const record = usable[i];
  docs.push({
    id: `${collection}:${record.hadithNo}`,
    text: record.textId,
  });
}

// Candidate targets spread by stride for question authoring; the author picks
// 24 of these and labels the same id.
const candidates = [];
const cStride = Math.max(1, Math.floor(usable.length / candidateCount));
for (let i = 0; i < usable.length && candidates.length < candidateCount; i += cStride) {
  const record = usable[i];
  candidates.push({
    id: `${collection}:${record.hadithNo}`,
    hadithNo: record.hadithNo,
    text_id: record.textId,
    text_ar: record.textAr,
  });
}

// The 30 authoring candidates are drawn from the full collection, so the
// store must contain them: a question whose target was sampled out would be an
// unanswerable item. Adding them keeps the stride sample and makes every label
// retrievable.
const seen = new Set(docs.map((d) => d.id));
for (const candidate of candidates) {
  if (seen.has(candidate.id)) continue;
  docs.push({ id: candidate.id, text: candidate.text_id });
  seen.add(candidate.id);
}

writeFileSync(`${DIR}/hadith-id-docs.jsonl`, docs.map((d) => JSON.stringify(d)).join("\n") + "\n");
writeFileSync(`${DIR}/hadith-candidates.json`, JSON.stringify({ collection, candidates }, null, 1));

const unmatched = [...corpus.alignment.values()].reduce((n, s) => n + s.unmatched.length, 0);
console.log(
  JSON.stringify(
    {
      collection,
      alignedRecords: corpus.records.length,
      unmatchedPairs: unmatched,
      docs: docs.length,
      meanDocChars: Math.round(docs.reduce((n, d) => n + d.text.length, 0) / docs.length),
      candidates: candidates.length,
    },
    null,
    1,
  ),
);
