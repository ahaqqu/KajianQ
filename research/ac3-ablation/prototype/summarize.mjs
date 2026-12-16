#!/usr/bin/env bun
/**
 * Free post-measurement reporting: reads the measured results and the paid
 * ledger and prints the arm table, the per-question deltas and the #431 row's
 * retrieval detail. It makes no provider call and no store read.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const RESULTS = "research/ac3-ablation/data/results.json";
const LEDGER = "research/ac3-ablation/data/paid-ledger.jsonl";
const OUT = "research/ac3-ablation/data/tables.md";

if (!existsSync(RESULTS)) {
  console.error(`no results at ${RESULTS}`);
  process.exit(1);
}
const results = JSON.parse(readFileSync(RESULTS, "utf8"));
const ledger = existsSync(LEDGER)
  ? readFileSync(LEDGER, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line))
  : [];
const arms = ["A", "B", "C"];
const fmt = (v) =>
  v === null || v === undefined
    ? "—"
    : typeof v === "number"
      ? String(Number(v.toFixed(3)))
      : String(v);
const mean = (values) =>
  values.length === 0 ? null : values.reduce((a, b) => a + b, 0) / values.length;

const lines = [];
const push = (line = "") => lines.push(line);

push(`# AC3 ablation tables`);
push();
push(`head: ${results.meta?.head ?? "unknown"}; generated: ${new Date().toISOString()}`);
push(`runtime: ${JSON.stringify(results.meta?.runtime ?? {}, null, 0)}`);
push();
push(`## Arm means`);
push();
push(
  `| arm | questions | mean source-type recall | mean citation-address recall | paid micro-USD |`,
);
push(`| --- | --- | --- | --- | --- |`);
for (const arm of arms) {
  const rows = results.questions.map((q) => q.arms[arm]).filter(Boolean);
  if (rows.length === 0) continue;
  const source = rows.map((r) => r.metrics?.sourceTypeRecall).filter((v) => v !== undefined);
  const address = rows.map((r) => r.metrics?.citationAddressRecall).filter((v) => v !== undefined);
  push(
    `| ${arm} | ${rows.length} | ${fmt(mean(source))} | ${fmt(mean(address))} | ${rows.reduce((s, r) => s + (r.costMicroUsd ?? 0), 0)} |`,
  );
}
push();

push(`## Means on meaningful subsets`);
push();
const subsets = [
  ["all fixture rows", results.questions],
  ["answerable rows", results.questions.filter((q) => q.expectedBehavior === "answer")],
  [
    "rows with required citations",
    results.questions.filter((q) => (q.requiredCitations ?? []).length > 0),
  ],
];
push(`| subset | n | A source | A address | B source | B address | C source | C address |`);
push(`| --- | --- | --- | --- | --- | --- | --- | --- |`);
for (const [label, rows] of subsets) {
  const cells = [];
  for (const arm of arms) {
    const measured = rows.map((q) => q.arms[arm]?.metrics).filter(Boolean);
    cells.push(
      measured.length === 0
        ? ["—", "—"]
        : [
            fmt(mean(measured.map((r) => r.sourceTypeRecall))),
            fmt(mean(measured.map((r) => r.citationAddressRecall))),
          ],
    );
  }
  push(`| ${label} | ${rows.length} | ${cells.map((c) => `${c[0]} | ${c[1]}`).join(" | ")} |`);
}
push();

push(`## Per-question results`);
push();
push(
  `| question | A source | A address | B source | B address | C source | C address | Δ B−A source | Δ B−A address | B router sources | B filters |`,
);
push(`| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |`);
let lowerSource = 0;
let lowerAddress = 0;
let higherAddress = 0;
for (const q of results.questions) {
  const a = q.arms.A?.metrics;
  const b = q.arms.B?.metrics;
  const c = q.arms.C?.metrics;
  if (!a || !b) {
    push(
      `| ${q.id} | ${fmt(a?.sourceTypeRecall)} | ${fmt(a?.citationAddressRecall)} | ${fmt(b?.sourceTypeRecall)} | ${fmt(b?.citationAddressRecall)} | ${fmt(c?.sourceTypeRecall)} | ${fmt(c?.citationAddressRecall)} | — | — | — | — |`,
    );
    continue;
  }
  const ds = b.sourceTypeRecall - a.sourceTypeRecall;
  const da = b.citationAddressRecall - a.citationAddressRecall;
  if (ds < 0) lowerSource += 1;
  if (da < 0) lowerAddress += 1;
  if (da > 0) higherAddress += 1;
  push(
    `| ${q.id} | ${fmt(a.sourceTypeRecall)} | ${fmt(a.citationAddressRecall)} | ${fmt(b.sourceTypeRecall)} | ${fmt(b.citationAddressRecall)} | ${fmt(c?.sourceTypeRecall)} | ${fmt(c?.citationAddressRecall)} | ${fmt(ds)} | ${fmt(da)} | ${JSON.stringify(q.arms.B?.route?.sources ?? [])} | ${JSON.stringify(q.arms.B?.route?.filters ?? {})} |`,
  );
}
push();
push(
  `Questions where B < A: source-type ${lowerSource}, citation-address ${lowerAddress}. Questions where B > A on address: ${higherAddress}.`,
);
push();

push(`## Required citations by arm`);
push();
push(`| question | required | A | B | C |`);
push(`| --- | --- | --- | --- | --- |`);
for (const q of results.questions) {
  const required = q.arms.A?.metrics?.required ?? q.arms.B?.metrics?.required ?? [];
  if (required.length === 0) continue;
  const cell = (arm) =>
    (q.arms[arm]?.metrics?.required ?? [])
      .map((r) => `${r.label}: ${r.present ? "present" : "MISSING"}`)
      .join("; ") || "—";
  push(
    `| ${q.id} | ${q.requiredCitations.join("; ")} | ${cell("A")} | ${cell("B")} | ${cell("C")} |`,
  );
}
push();

push(`## gs-v0-014 retrieval detail`);
const g14 = results.questions.find((q) => q.id === "gs-v0-014");
if (g14) {
  push();
  push(`question: ${g14.question}`);
  push(
    `expectedSourceTypes: ${JSON.stringify(g14.expectedSourceTypes)}; requiredCitations: ${JSON.stringify(g14.requiredCitations)}`,
  );
  for (const arm of arms) {
    const row = g14.arms[arm];
    if (!row) continue;
    push();
    push(`### arm ${arm}`);
    push(
      `metrics: source-type ${fmt(row.metrics?.sourceTypeRecall)}, address ${fmt(row.metrics?.citationAddressRecall)}; required ${JSON.stringify(row.metrics?.required)}`,
    );
    push(
      `route: intent=${row.route?.intent}; sources=${JSON.stringify(row.route?.sources)}; filters=${JSON.stringify(row.route?.filters)}`,
    );
    push(`sub-queries: ${JSON.stringify(row.route?.subqueries)}`);
    push(`filter relaxations: ${JSON.stringify(row.filterRelaxations ?? [])}`);
    push(
      `retrieval: ${JSON.stringify(row.retrieval)}; rerank ${JSON.stringify({ outcome: row.rerank?.outcome, reason: row.rerank?.reason, candidates: row.rerank?.candidateCount })}`,
    );
    const relevant = (row.metrics?.chunks ?? []).filter(
      (c) => (c.citation ?? "").startsWith("QS. 98") || (c.satisfiesRequired?.length ?? 0) > 0,
    );
    push(`QS. 98 / required chunks (${relevant.length}):`);
    for (const c of relevant) {
      push(
        `- ${c.citation ?? "(no label)"} · ${c.sourceType ?? "(no source type)"} · origin=${c.origin ?? "fused"} · required=${JSON.stringify(c.satisfiesRequired)}`,
      );
    }
  }
} else {
  push();
  push("gs-v0-014 not present in results");
}
push();

push(`## Spend by purpose and model`);
push();
push(`| arm | experiment | purpose | model | calls | tokens in | tokens out | cost micro-USD |`);
push(`| --- | --- | --- | --- | --- | --- | --- | --- |`);
const groups = new Map();
for (const line of ledger) {
  const key = `${line.arm}|${line.experiment}|${line.purpose ?? line.kind}|${line.modelId}`;
  const row = groups.get(key) ?? {
    arm: line.arm,
    experiment: line.experiment,
    purpose: line.purpose ?? line.kind,
    modelId: line.modelId,
    calls: 0,
    tokensIn: 0,
    tokensOut: 0,
    costMicroUsd: 0,
  };
  row.calls += 1;
  row.tokensIn += line.tokensIn ?? 0;
  row.tokensOut += line.tokensOut ?? 0;
  row.costMicroUsd += line.costMicroUsd ?? 0;
  groups.set(key, row);
}
for (const row of [...groups.values()].sort(
  (a, b) =>
    a.experiment.localeCompare(b.experiment) ||
    a.arm.localeCompare(b.arm) ||
    a.purpose.localeCompare(b.purpose),
)) {
  push(
    `| ${row.arm} | ${row.experiment} | ${row.purpose} | ${row.modelId} | ${row.calls} | ${row.tokensIn} | ${row.tokensOut} | ${row.costMicroUsd} |`,
  );
}
push();
const total = ledger.reduce((s, line) => s + (line.costMicroUsd ?? 0), 0);
push(`Ledger total: ${total} micro-USD across ${ledger.length} paid calls.`);
push();

writeFileSync(OUT, `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
