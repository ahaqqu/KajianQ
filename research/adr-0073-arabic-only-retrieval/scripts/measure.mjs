#!/usr/bin/env bun
/**
 * measure.mjs — free step: score the stored vectors and write the measurement.
 *
 * Nothing here spends money or touches a database. It reads the vector files the
 * paid steps wrote, ranks each query against the store, and reports:
 *
 *   - recall@{1,5,10} for the Indonesian arm, the Arabic control and the
 *     translated-corpus control;
 *   - the duplicate-answer audit: a top-ten chunk that states the same ruling is
 *     accepted only where the audit file says so (each accepted chunk was read);
 *   - the harness self-proofs (planted passage, unique-span excerpt, 40-token
 *     excerpt, permutation chance floor, off-topic score floor);
 *   - the failure taxonomy of every miss, and the near-miss checks.
 *
 * Primary metric: audited recall@10, the fraction of questions whose answer is
 * somewhere in the ten chunks serving would pass to the answer model.
 *
 *   bun scripts/measure.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";

const DIR = ".scratch/adr-0073-retrieval";
const DATA = "research/adr-0073-arabic-only-retrieval/data";
const DIMENSIONS = 1536;

const readJsonl = (path) =>
  readFileSync(path, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));

function loadStore(name) {
  const ids = JSON.parse(readFileSync(`${DIR}/${name}.ids.json`, "utf8"));
  const raw = readFileSync(`${DIR}/${name}.f32`);
  const floats = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
  if (floats.length !== ids.length * DIMENSIONS) {
    throw new Error(`${name}: ${floats.length} floats for ${ids.length} ids at ${DIMENSIONS} dims`);
  }
  const vectors = new Float32Array(floats.length);
  for (let row = 0; row < ids.length; row += 1) {
    let norm = 0;
    for (let d = 0; d < DIMENSIONS; d += 1) {
      const x = floats[row * DIMENSIONS + d];
      norm += x * x;
    }
    norm = Math.sqrt(norm) || 1;
    for (let d = 0; d < DIMENSIONS; d += 1) {
      vectors[row * DIMENSIONS + d] = floats[row * DIMENSIONS + d] / norm;
    }
  }
  return { name, ids, vectors, indexById: new Map(ids.map((id, index) => [id, index])) };
}

function normalizeQuery(vector) {
  let norm = 0;
  for (const x of vector) norm += x * x;
  norm = Math.sqrt(norm) || 1;
  return Float32Array.from(vector, (x) => x / norm);
}

function rankAll(query, store) {
  const { ids, vectors } = store;
  const scores = new Float32Array(ids.length);
  for (let row = 0; row < ids.length; row += 1) {
    let dot = 0;
    const base = row * DIMENSIONS;
    for (let d = 0; d < DIMENSIONS; d += 1) dot += query[d] * vectors[base + d];
    scores[row] = dot;
  }
  const order = Array.from(ids.keys()).sort((a, b) => scores[b] - scores[a]);
  return { scores, order };
}

const tokensOf = (text) =>
  text
    .replace(/[\u064B-\u065F\u0670]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);

function longestSharedRun(a, b) {
  const short = a.length <= b.length ? a : b;
  const long = a.length <= b.length ? b : a;
  let best = 0;
  let previous = new Uint16Array(long.length + 1);
  for (let i = 1; i <= short.length; i += 1) {
    const current = new Uint16Array(long.length + 1);
    for (let j = 1; j <= long.length; j += 1) {
      if (short[i - 1] === long[j - 1]) {
        current[j] = previous[j - 1] + 1;
        if (current[j] > best) best = current[j];
      }
    }
    previous = current;
  }
  return best;
}

const wilson = (k, n, z = 1.96) => {
  if (n === 0) return [0, 0];
  const p = k / n;
  const denominator = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / denominator;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / denominator;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
};
const pct = (value) => `${(value * 100).toFixed(1)}%`;
const ci = (k, n) => {
  const [low, high] = wilson(k, n);
  return `${pct(k / n)} [${pct(low)}, ${pct(high)}]`;
};
const hitsAt = (results, k) => results.filter((row) => row.rank <= k).length;
const auditedHits = (results) => results.filter((row) => row.auditedHit).length;

const umm = loadStore("al-umm");
const hadith = loadStore("hadith-id");
const chunks = new Map(readJsonl(`${DIR}/al-umm-chunks.jsonl`).map((row) => [row.id, row]));
const hadithDocs = new Map(readJsonl(`${DIR}/hadith-id-docs.jsonl`).map((row) => [row.id, row]));
const planted = JSON.parse(readFileSync(`${DIR}/planted-passage.json`, "utf8"));
const audit = JSON.parse(readFileSync(`${DATA}/duplicate-audit.json`, "utf8"));
const embeddings = JSON.parse(readFileSync(`${DIR}/query-embeddings.json`, "utf8")).queries;
const bySet = new Map();
for (const entry of embeddings) {
  const list = bySet.get(entry.set) ?? [];
  list.push(entry);
  bySet.set(entry.set, list);
}
const queriesOf = (set) =>
  (bySet.get(set) ?? []).map((entry) => ({ ...entry, vector: normalizeQuery(entry.vector) }));

const questions = readJsonl(`${DATA}/questions.jsonl`);
const hadithQuestions = readJsonl(`${DATA}/hadith-questions.jsonl`);
const rowOf = (id) => chunks.get(id) ?? hadithDocs.get(id) ?? null;
const targetTokens = new Map();
for (const row of [...questions, ...hadithQuestions]) {
  const text = rowOf(row.target)?.text;
  if (text) targetTokens.set(row.target, tokensOf(text));
}
const auditFor = (armKey, qid) => new Set(audit[armKey]?.[qid]?.valid ?? []);

function evaluate(set, labels, store, idOfLabel, armKey) {
  const queries = queriesOf(set);
  if (queries.length !== labels.length)
    throw new Error(`${set}: ${queries.length} queries for ${labels.length} labels`);
  const results = [];
  for (const [index, query] of queries.entries()) {
    const label = labels[index];
    const target = idOfLabel(label);
    const { scores, order } = rankAll(query.vector, store);
    const position = store.indexById.get(target);
    if (position === undefined) throw new Error(`${set}: target ${target} is not in the store`);
    const targetScore = scores[position];
    const rank = order.findIndex((row) => row === position) + 1;
    const top = order.slice(0, 10).map((row) => ({ id: store.ids[row], score: scores[row] }));
    const targetRow = rowOf(target);
    const top1Row = rowOf(top[0].id);
    const top1SameBab = Boolean(targetRow?.bab && top1Row?.bab && top1Row.bab === targetRow.bab);
    const top1SamePage = Boolean(
      targetRow?.volume != null &&
      top1Row?.volume === targetRow.volume &&
      top1Row?.page === targetRow.page,
    );
    const anyBabAt10 =
      Boolean(targetRow?.bab) && top.some((hit) => rowOf(hit.id)?.bab === targetRow.bab);
    const anyPageAt10 =
      targetRow?.volume != null &&
      top.some((hit) => {
        const row = rowOf(hit.id);
        return row && row.volume === targetRow.volume && row.page === targetRow.page;
      });
    // Heuristic duplicates (≥6 shared tokens) are recorded for the audit, not
    // counted. Only an accepted id from the audit file makes a duplicate a hit.
    let duplicateHit = false;
    const duplicateIds = [];
    if (rank > 10 && targetTokens.has(target)) {
      const wanted = targetTokens.get(target);
      for (const hit of top) {
        const text = rowOf(hit.id)?.text;
        if (!text) continue;
        const shared = longestSharedRun(wanted, tokensOf(text));
        if (shared >= 6) {
          duplicateHit = true;
          duplicateIds.push({ id: hit.id, shared });
        }
      }
    }
    const accepted = armKey
      ? [...auditFor(armKey, label.q_id ?? label.h_id)].filter((id) =>
          top.some((hit) => hit.id === id),
        )
      : [];
    const auditedHit = rank <= 10 || accepted.length > 0;
    results.push({
      id: label.q_id ?? label.h_id,
      target,
      rank,
      targetScore,
      topScore: top[0]?.score ?? 0,
      top,
      topHasSamePage: anyPageAt10,
      topHasSameBab: anyBabAt10,
      top1SameBab,
      top1SamePage,
      anyBabAt10,
      anyPageAt10,
      topHadTinyChunk: top.some((hit) => (chunks.get(hit.id)?.chars ?? 999) < 60),
      duplicateHit,
      duplicateIds,
      acceptedDuplicates: accepted,
      auditedHit,
    });
  }
  return results;
}

const main = evaluate("umm-id", questions, umm, (label) => label.target, "indonesian");
const control = evaluate("umm-ar", questions, umm, (label) => label.target, "arabic");
const translated = evaluate("hadith-id", hadithQuestions, hadith, (label) => label.target, null);

const armSummary = (name, results) => ({
  arm: name,
  n: results.length,
  recall1: hitsAt(results, 1) / results.length,
  recall5: hitsAt(results, 5) / results.length,
  auditedRecall10: auditedHits(results) / results.length,
  strictRecall10: hitsAt(results, 10) / results.length,
  heuristicRecall10:
    results.filter((row) => row.rank <= 10 || row.duplicateHit).length / results.length,
  auditAccepted: results.filter((row) => row.acceptedDuplicates.length > 0).length,
  mrr: results.reduce((sum, row) => sum + 1 / row.rank, 0) / results.length,
  ciAudited10: wilson(auditedHits(results), results.length),
  ci1: wilson(hitsAt(results, 1), results.length),
  top1SameBab: results.filter((row) => row.top1SameBab).length / results.length,
  top1SamePage: results.filter((row) => row.top1SamePage).length / results.length,
  anyBabAt10: results.filter((row) => row.anyBabAt10).length / results.length,
  anyPageAt10: results.filter((row) => row.anyPageAt10).length / results.length,
  top10WithTinyChunk: results.filter((row) => row.topHadTinyChunk).length / results.length,
});

const arms = [
  armSummary("Indonesian → Arabic (al-Umm, no translation)", main),
  armSummary("Arabic → Arabic (same passages, monolingual control)", control),
  armSummary("Indonesian → Indonesian (hadith with stored translation)", translated),
];

const groupBy = (labels, results, keyOf, hitOf) => {
  const groups = new Map();
  for (const [index, label] of labels.entries()) {
    const key = keyOf(label);
    const list = groups.get(key) ?? [];
    list.push(results[index]);
    groups.set(key, list);
  }
  return [...groups].map(([key, list]) => ({
    key,
    n: list.length,
    recall1: hitsAt(list, 1) / list.length,
    recall5: hitsAt(list, 5) / list.length,
    recall10: hitOf(list) / list.length,
  }));
};
const byVolume = groupBy(questions, main, (label) => label.volume, auditedHits);
const byStyle = groupBy(questions, main, (label) => label.style, auditedHits);

const permutation = (() => {
  const top10 = main.map((row) => new Set(row.top.map((hit) => hit.id)));
  const labels = questions.map((label) => label.target);
  let seed = 20261213;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const draws = [];
  for (let draw = 0; draw < 2000; draw += 1) {
    const shuffled = labels.slice();
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    let hits = 0;
    for (let i = 0; i < top10.length; i += 1) if (top10[i].has(shuffled[i])) hits += 1;
    draws.push(hits / labels.length);
  }
  draws.sort((a, b) => a - b);
  return {
    draws: draws.length,
    mean: draws.reduce((n, x) => n + x, 0) / draws.length,
    p05: draws[Math.floor(draws.length * 0.05)],
    p95: draws[Math.floor(draws.length * 0.95)],
    max: draws[draws.length - 1],
    chanceFloor: 10 / umm.ids.length,
  };
})();

const proofs = { self: [], selfLong: [], selfGeneric: [], offtopic: [], planted: {} };
const rankOf = (query, store, target) => {
  const { order } = rankAll(query.vector, store);
  const position = store.indexById.get(target);
  return {
    rank: order.findIndex((row) => row === position) + 1,
    topId: store.ids[order[0]],
    top: order,
  };
};
for (const query of queriesOf("self")) {
  const { rank, topId } = rankOf(query, umm, query.target);
  proofs.self.push({ id: query.id, target: query.target, rank, topId });
}
for (const query of queriesOf("self-long")) {
  const { rank, topId } = rankOf(query, umm, query.target);
  proofs.selfLong.push({ id: query.id, target: query.target, rank, topId });
}
for (const query of queriesOf("self-generic")) {
  const { rank, topId } = rankOf(query, umm, query.target);
  proofs.selfGeneric.push({ id: query.id, target: query.target, rank, topId });
}
for (const query of queriesOf("offtopic")) {
  const { scores, order } = rankAll(query.vector, umm);
  proofs.offtopic.push({ id: query.id, topScore: scores[order[0]], topId: umm.ids[order[0]] });
}
for (const set of ["planted-ar", "planted-id"]) {
  const query = queriesOf(set)[0];
  const extended = {
    ...umm,
    ids: [...umm.ids, planted.id],
    indexById: new Map([...umm.indexById, [planted.id, umm.ids.length]]),
  };
  const extendedVectors = new Float32Array((umm.ids.length + 1) * DIMENSIONS);
  extendedVectors.set(umm.vectors, 0);
  extendedVectors.set(queriesOf("planted-doc")[0].vector, umm.ids.length * DIMENSIONS);
  extended.vectors = extendedVectors;
  const { scores, order } = rankAll(query.vector, extended);
  proofs.planted[set] = {
    id: query.id,
    rank: order.findIndex((row) => row === umm.ids.length) + 1,
    topId: extended.ids[order[0]],
    topScore: scores[order[0]],
  };
}

const failureOf = (row) => {
  const target = rowOf(row.target);
  const top1 = rowOf(row.top[0].id);
  if (!target || !top1) return "no metadata";
  if (top1.bab === target.bab) return "right bab, wrong chunk";
  if (top1.kitab === target.kitab) return "right kitab, wrong bab";
  if (top1.volume === target.volume && Math.abs(top1.page - target.page) <= 3)
    return "same page neighbourhood";
  if (top1.volume === target.volume) return "same volume, unrelated chapter";
  return "unrelated section";
};

const missesOf = (results) =>
  results
    .filter((row) => !row.auditedHit)
    .map((row) => {
      const label = questions.find((item) => item.q_id === row.id);
      const top1 = rowOf(row.top[0].id);
      return {
        q_id: row.id,
        question: label.question_id,
        target: row.target,
        target_citation: label.citation,
        target_bab: rowOf(row.target)?.bab ?? null,
        rank: row.rank,
        top1_id: row.top[0].id,
        top1_citation: top1?.citation ?? null,
        top1_bab: top1?.bab ?? null,
        top1_score: row.top[0].score,
        target_score: row.targetScore,
        topHasSameBab: row.topHasSameBab,
        topHasSamePage: row.topHasSamePage,
        rejectedDuplicates: row.duplicateIds.filter(
          (dup) => !row.acceptedDuplicates.includes(dup.id),
        ),
        failure: failureOf(row),
      };
    });

const scoreStats = (results) => {
  const sorted = results.map((row) => row.topScore).sort((a, b) => a - b);
  const targetSorted = results.map((row) => row.targetScore).sort((a, b) => a - b);
  const median = (list) => list[Math.floor(list.length / 2)];
  return {
    medianTopScore: Number(median(sorted).toFixed(4)),
    minTopScore: Number(sorted[0].toFixed(4)),
    maxTopScore: Number(sorted[sorted.length - 1].toFixed(4)),
    medianTargetScore: Number(median(targetSorted).toFixed(4)),
  };
};

// Post-hoc filter sensitivity: the 69 sub-60-character fragments are real rows
// the ingest would write, but a heading-only fragment can win a sparse query
// (one did: the diya question's top-1 is a 12-character '[باب الديات]'). Dropping
// them at retrieval is a one-line filter, so its effect on the same vectors is
// worth measuring before recommending a translation.
const filterSensitivity = (() => {
  const out = [];
  for (const threshold of [0, 60, 100, 150]) {
    const row = { minChars: threshold, arms: [] };
    for (const [set, labels, armKey, name] of [
      ["umm-id", questions, "indonesian", "Indonesian → Arabic"],
      ["umm-ar", questions, "arabic", "Arabic → Arabic"],
    ]) {
      const queries = queriesOf(set);
      let audited = 0;
      let exact = 0;
      for (const [index, query] of queries.entries()) {
        const label = labels[index];
        const { order } = rankAll(query.vector, umm);
        const kept = order.filter(
          (rowIndex) => (chunks.get(umm.ids[rowIndex])?.chars ?? 999) >= threshold,
        );
        const position = umm.indexById.get(label.target);
        const rank = kept.indexOf(position) + 1;
        const top = new Set(kept.slice(0, 10).map((rowIndex) => umm.ids[rowIndex]));
        if (rank <= 10) exact += 1;
        if (rank <= 10 || [...auditFor(armKey, label.q_id)].some((id) => top.has(id))) audited += 1;
      }
      row.arms.push({
        arm: name,
        auditedRecall10: audited / queries.length,
        exactRecall10: exact / queries.length,
      });
    }
    out.push(row);
  }
  return out;
})();

const tinyChunks = [...chunks.values()].filter((row) => row.chars < 60);
const acceptedRows = [
  ...Object.entries(audit.indonesian).flatMap(([qid, info]) =>
    info.valid.map((id) => ({ arm: "Indonesian", q_id: qid, chunk: id, note: info.note })),
  ),
  ...Object.entries(audit.arabic).flatMap(([qid, info]) =>
    info.valid.map((id) => ({ arm: "Arabic", q_id: qid, chunk: id, note: info.note })),
  ),
];

const report = {
  generatedAt: new Date().toISOString(),
  store: {
    work: "al-umm",
    chunks: umm.ids.length,
    dimensions: DIMENSIONS,
    meanChunkChars: Math.round(
      [...chunks.values()].reduce((n, row) => n + row.chars, 0) / chunks.size,
    ),
    tinyChunks: tinyChunks.length,
    queryModel: JSON.parse(readFileSync(`${DIR}/query-embeddings.json`, "utf8")).model,
    querySets: Object.fromEntries([...bySet.keys()].map((set) => [set, bySet.get(set).length])),
  },
  spend: {
    alUmmEmbedding: JSON.parse(readFileSync(`${DIR}/al-umm.stats.json`, "utf8")),
    hadithEmbedding: JSON.parse(readFileSync(`${DIR}/hadith-id.stats.json`, "utf8")),
    queries: JSON.parse(readFileSync(`${DIR}/query-embeddings.stats.json`, "utf8")),
    probe: JSON.parse(readFileSync(`${DIR}/probe.json`, "utf8")),
  },
  arms,
  byVolume,
  byStyle,
  permutation,
  proofs,
  scoreStats: {
    ummId: scoreStats(main),
    ummAr: scoreStats(control),
    hadithId: scoreStats(translated),
    offtopic: (() => {
      const values = proofs.offtopic.map((row) => row.topScore).sort((a, b) => a - b);
      return {
        medianTopScore: Number(values[Math.floor(values.length / 2)].toFixed(4)),
        maxTopScore: Number(values[values.length - 1].toFixed(4)),
      };
    })(),
  },
  misses: { indonesian: missesOf(main), arabic: missesOf(control) },
  filterSensitivity,
  audit: {
    criteria: audit.criteria,
    accepted: acceptedRows,
    indonesianAcceptedQueries: Object.values(audit.indonesian).filter(
      (info) => info.valid.length > 0,
    ).length,
    arabicAcceptedQueries: Object.values(audit.arabic).filter((info) => info.valid.length > 0)
      .length,
    indonesianRejectedQueries: Object.entries(audit.indonesian)
      .filter(([, info]) => info.valid.length === 0)
      .map(([qid]) => qid),
    arabicRejectedQueries: Object.entries(audit.arabic)
      .filter(([, info]) => info.valid.length === 0)
      .map(([qid]) => qid),
  },
  perQuestion: main.map((row) => ({
    q_id: row.id,
    target: row.target,
    rank: row.rank,
    auditedHit: row.auditedHit,
    duplicateHit: row.duplicateHit,
    duplicateIds: row.duplicateIds,
    acceptedDuplicates: row.acceptedDuplicates,
    top1: row.top[0].id,
    top10: row.top.map((hit) => hit.id),
  })),
  perQuestionControl: control.map((row) => ({
    q_id: row.id,
    target: row.target,
    rank: row.rank,
    auditedHit: row.auditedHit,
    duplicateHit: row.duplicateHit,
    duplicateIds: row.duplicateIds,
    acceptedDuplicates: row.acceptedDuplicates,
    top1: row.top[0].id,
    top10: row.top.map((hit) => hit.id),
  })),
};

writeFileSync(`${DIR}/results.json`, JSON.stringify(report, null, 1));

const armRow = (arm) =>
  `| ${arm.arm} | ${arm.n} | ${ci(Math.round(arm.recall1 * arm.n), arm.n)} | ${ci(Math.round(arm.recall5 * arm.n), arm.n)} | ${ci(Math.round(arm.auditedRecall10 * arm.n), arm.n)} | ${pct(arm.strictRecall10)} | ${pct(arm.heuristicRecall10)} | ${arm.mrr.toFixed(3)} |`;

const table = [
  "| arm | n | recall@1 (exact) | recall@5 (exact) | recall@10 (audited) | recall@10 (exact) | recall@10 (heuristic) | MRR |",
  "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ...arms.map(armRow),
].join("\n");

const proofLines = [
  `- planted synthetic passage, Arabic query: rank ${proofs.planted["planted-ar"].rank} (top-1: \`${proofs.planted["planted-ar"].topId}\`)`,
  `- planted synthetic passage, Indonesian query (canary): rank ${proofs.planted["planted-id"].rank} (top-1: \`${proofs.planted["planted-id"].topId}\`)`,
  `- store-unique 12-token excerpt, rank 1: ${proofs.self.filter((row) => row.rank === 1).length}/8; ranks ${proofs.self.map((row) => row.rank).join(", ")}`,
  `- 40-token excerpt from the same passages, rank 1: ${proofs.selfLong.filter((row) => row.rank === 1).length}/8; ranks ${proofs.selfLong.map((row) => row.rank).join(", ")}`,
  `- formulaic 10-token excerpt (diagnostic only): ranks ${proofs.selfGeneric.map((row) => row.rank).join(", ")}`,
  `- permutation floor over the real rankings: mean ${pct(permutation.mean)}, p05 ${pct(permutation.p05)}, max ${pct(permutation.max)}; analytic chance ${pct(permutation.chanceFloor)}`,
  `- off-topic top-1 cosine: median ${report.scoreStats.offtopic.medianTopScore}, max ${report.scoreStats.offtopic.maxTopScore}; real-question median ${report.scoreStats.ummId.medianTopScore}`,
].join("\n");

const missRow = (row) =>
  `| ${row.q_id} | ${row.failure} | ${row.rank} | \`${row.top1_id}\` | ${row.topHasSameBab ? "yes" : "no"} | ${row.topHasSamePage ? "yes" : "no"} |`;
const missTable = (
  rows,
) => `| q_id | failure mode of top-1 | target rank | top-1 chunk | same bab in top-10 | same page in top-10 |
| --- | --- | --- | --- | --- | --- |
${rows.length === 0 ? "| — | none | — | — | — | — |" : rows.map(missRow).join("\n")}`;

const markdown = `# Measured results — Indonesian question → Arabic-only al-Umm

Generated by \`scripts/measure.mjs\` from the stored vectors. Model \`${report.store.queryModel}\`,
${DIMENSIONS} dimensions; store ${report.store.chunks} Arabic chunks (mean ${report.store.meanChunkChars}
chars; no Indonesian text; ${report.store.tinyChunks} fragments under 60 chars).

## Recall

${table}

Primary metric is **audited recall@10**: the answer is anywhere in the ten chunks serving would
pass to the answer model. \`exact\` counts only the labelled chunk id; \`heuristic\` also counts any
top-ten chunk sharing ≥6 tokens (the raw rule, before reading — superseded by the audit).
\`recall@1\` and \`recall@5\` are exact-chunk figures and are not audited.

## Near misses (Indonesian arm)

- top-1 is in the labelled passage's bab: ${pct(arms[0].top1SameBab)}; same printed page: ${pct(arms[0].top1SamePage)}.
- the labelled passage's bab appears anywhere in the top ten: ${pct(arms[0].anyBabAt10)}; its page: ${pct(arms[0].anyPageAt10)}.
- top ten contains a sub-60-character fragment chunk: ${pct(arms[0].top10WithTinyChunk)} of queries.

## By query style (Indonesian arm)

| style | n | recall@1 | recall@5 | recall@10 (audited) |
| --- | --- | --- | --- | --- |
${byStyle.map((row) => `| ${row.key} | ${row.n} | ${pct(row.recall1)} | ${pct(row.recall5)} | ${pct(row.recall10)} |`).join("\n")}

## By volume (Indonesian arm)

| volume | n | recall@1 | recall@5 | recall@10 (audited) |
| --- | --- | --- | --- | --- |
${byVolume.map((row) => `| ${row.key} | ${row.n} | ${pct(row.recall1)} | ${pct(row.recall5)} | ${pct(row.recall10)} |`).join("\n")}

## Harness self-proofs

${proofLines}

## Duplicate-answer audit

${acceptedRows.length} chunks accepted across ${Object.values(audit.indonesian).filter((i) => i.valid.length).length}
Indonesian questions and ${Object.values(audit.arabic).filter((i) => i.valid.length).length} Arabic questions.
Rejected outright (no retrieved chunk states the answer): Indonesian ${report.audit.indonesianRejectedQueries.join(", ") || "none"};
Arabic ${report.audit.arabicRejectedQueries.join(", ") || "none"}.

Criteria: ${audit.criteria}

| arm | q_id | accepted chunk | why |
| --- | --- | --- | --- |
${acceptedRows.map((row) => `| ${row.arm} | ${row.q_id} | \`${row.chunk}\` | ${row.note} |`).join("\n")}

## Misses at 10 after the audit — Indonesian arm

${missTable(report.misses.indonesian)}

## Misses at 10 after the audit — Arabic control

${missTable(report.misses.arabic)}

## Post-hoc length filter (same vectors, fragments dropped before ranking)

| min chunk chars | Indonesian audited@10 | Indonesian exact@10 | Arabic audited@10 | Arabic exact@10 |
| --- | --- | --- | --- | --- |
${filterSensitivity.map((row) => `| ${row.minChars} | ${pct(row.arms[0].auditedRecall10)} | ${pct(row.arms[0].exactRecall10)} | ${pct(row.arms[1].auditedRecall10)} | ${pct(row.arms[1].exactRecall10)} |`).join("\n")}

## Score distributions

\`\`\`json
${JSON.stringify(report.scoreStats, null, 2)}
\`\`\`
`;
writeFileSync("research/adr-0073-arabic-only-retrieval/RESULTS.md", markdown);

console.log(markdown);
console.log(`\nresults: ${DIR}/results.json`);
