#!/usr/bin/env bun
/**
 * make-proofs.mjs — free step: build the cases the harness must pass before its
 * numbers count.
 *
 *   self       an Arabic query of words lifted out of a target passage; must
 *              return that passage at rank 1, or the index/mapping is broken.
 *   offtopic   Indonesian questions with no fiqh content; their similarity to
 *              the store should be visibly below real questions.
 *   planted    a synthetic passage inserted into the store and queried with words
 *              from itself; must return rank 1. A second, Indonesian query is
 *              recorded as a canary, not an assertion, because an invented
 *              phrase has no translation to bridge.
 *
 *   bun scripts/make-proofs.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";

const CHUNKS = ".scratch/adr-0073-retrieval/al-umm-chunks.jsonl";
const OUT = "research/adr-0073-arabic-only-retrieval/data/proofs.jsonl";

const rows = readFileSync(CHUNKS, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));
const byId = new Map(rows.map((row) => [row.id, row]));

const questions = readFileSync(
  "research/adr-0073-arabic-only-retrieval/data/questions.jsonl",
  "utf8",
)
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const proofs = [];

/**
 * Normalised tokens plus 8-gram and 12-gram indexes, so a self-proof span can be
 * required to (a) occur in exactly one chunk and (b) not be assembled out of
 * formulaic pieces that recur across the book. An earlier version used spans from
 * isnad formulas: 6/8 came back ranked 2–38, against the same page, a repeated
 * verse, or another chapter with the same words. That is a finding about short
 * queries over a repetitive corpus, not a harness failure; the harness proof
 * needs a span that identifies its passage.
 */
const normalize = (text) =>
  text
    .replace(/[\u064B-\u065F\u0670]/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter(Boolean);
const tokensById = new Map(rows.map((row) => [row.id, normalize(row.text)]));
const gramOwners = (size) => {
  const index = new Map();
  for (const [id, tokens] of tokensById) {
    for (let i = 0; i + size <= tokens.length; i += 1) {
      const gram = tokens.slice(i, i + size).join(" ");
      const owners = index.get(gram) ?? new Set();
      owners.add(id);
      index.set(gram, owners);
    }
  }
  return index;
};
const grams12 = gramOwners(12);
const grams8 = gramOwners(8);
const META_TOKENS = new Set([
  "الآية",
  "قوله",
  "سورة",
  "وقال",
  "قال",
  "تعالى",
  "عز",
  "وجل",
  "الله",
  "رسول",
  "النبي",
  "صلى",
  "عليه",
  "وسلم",
  "أخبرنا",
  "حدثنا",
  "عن",
  "أن",
  "إن",
  "بن",
  "ابن",
  "أبي",
  "أبو",
  "عبد",
  "الشافعي",
  "مالك",
  "إلى",
  "من",
  "في",
  "على",
]);
const uniqueSpanFor = (id) => {
  const tokens = tokensById.get(id) ?? [];
  for (let start = Math.floor(tokens.length * 0.1); start + 12 <= tokens.length; start += 1) {
    const window = tokens.slice(start, start + 12);
    if (window.some((token) => /\d/u.test(token) || META_TOKENS.has(token))) continue;
    if ((grams12.get(window.join(" "))?.size ?? 0) !== 1) continue;
    const formulaic = window.some(
      (_, offset) =>
        offset + 8 <= 12 && (grams8.get(window.slice(offset, offset + 8).join(" "))?.size ?? 0) > 2,
    );
    if (!formulaic) return { text: window.join(" "), start };
  }
  return null;
};

// One self-retrieval case per volume: a verbatim 12-token run that occurs in
// exactly one chunk of the store. Anything below rank 1 here is a harness or
// index failure and stops the measurement.
const selfTargets = [];
for (const volume of [1, 2, 3, 4, 5, 6, 7, 8]) {
  const candidates = rows.filter((row) => row.volume === volume);
  const found = candidates.find((row) => uniqueSpanFor(row.id) !== null);
  if (!found) throw new Error(`no store-unique span in volume ${volume}`);
  selfTargets.push(found.id);
}
for (const [index, target] of selfTargets.entries()) {
  const unique = uniqueSpanFor(target);
  proofs.push({
    p_id: `P-self-${String(index + 1).padStart(2, "0")}`,
    set: "self",
    target,
    question: unique.text,
    expectation: "rank1",
    note: "verbatim 12-token run that occurs in exactly one chunk",
  });
  // The same passage as a longer excerpt: a fairer "words lifted out of it"
  // test, because the query is a substantial fraction of the document and the
  // embedding can represent it as content rather than as a phrase.
  const tokens = tokensById.get(target) ?? [];
  const longStart = Math.max(0, Math.min(unique.start, tokens.length - 40));
  proofs.push({
    p_id: `P-long-${String(index + 1).padStart(2, "0")}`,
    set: "self-long",
    target,
    question: tokens.slice(longStart, longStart + 40).join(" "),
    expectation: "rank1",
    note: "verbatim 40-token excerpt from the same passage",
  });
}

// A diagnostic, not an assertion: spans taken from formulaic text (isnads,
// repeated verses). These show what a short query with common wording does, and
// why "words lifted from the passage" is only a harness proof when the words
// identify the passage.
for (const [index, target] of selfTargets.entries()) {
  const row = byId.get(target);
  const words = row.text.split(/\s+/u).filter(Boolean);
  const start = Math.max(0, Math.floor(words.length * 0.45));
  proofs.push({
    p_id: `P-generic-${String(index + 1).padStart(2, "0")}`,
    set: "self-generic",
    target,
    question: words.slice(start, start + 10).join(" "),
    expectation: null,
    note: "verbatim but formulaic span; ambiguity expected",
  });
}

const offTopic = [
  "Bagaimana cara mengganti ban mobil yang kempes di jalan tol?",
  "Berapa lama waktu memanggang ayam di oven supaya matang sempurna?",
  "Apa penyebab laptop cepat panas saat dipakai menonton video?",
  "Bagaimana cara mengurus paspor baru di kantor imigrasi?",
  "Kenapa tanaman cabai di pot saya daunnya menguning?",
  "Berapa harga tiket kereta cepat Jakarta ke Bandung?",
  "Bagaimana cara membuat kopi susu gula aren di rumah?",
  "Apa saja syarat membuka rekening bank untuk mahasiswa?",
];
for (const [index, question] of offTopic.entries()) {
  proofs.push({
    p_id: `P-off-${String(index + 1).padStart(2, "0")}`,
    set: "offtopic",
    target: null,
    question,
    expectation: null,
    note: "no fiqh content; scores should sit below real questions",
  });
}

const plantedAr =
  "قال الشافعي: من أكل زعفران القمر في ليلة الغبار الأزرق فعليه بدنة من الإبل الصفراء ولا يقبل منه غير ذلك أبدا";
proofs.push(
  {
    p_id: "P-plant-ar",
    set: "planted-ar",
    target: "planted:nonce",
    question: "من أكل زعفران القمر في ليلة الغبار الأزرق",
    expectation: "rank1",
    note: "synthetic passage with an invented phrase; must return itself",
  },
  {
    p_id: "P-plant-id",
    set: "planted-id",
    target: "planted:nonce",
    question: "Apa kewajiban orang yang memakan za'faran al-qamar pada malam debu biru?",
    expectation: null,
    note: "same synthetic passage asked in Indonesian; canary only",
  },
);

writeFileSync(OUT, proofs.map((proof) => JSON.stringify(proof)).join("\n") + "\n");
writeFileSync(
  ".scratch/adr-0073-retrieval/planted-passage.json",
  JSON.stringify({ id: "planted:nonce", text: plantedAr }, null, 1),
);
console.log(
  JSON.stringify(
    {
      proofs: proofs.length,
      self: proofs.filter((p) => p.set === "self").length,
      offtopic: proofs.filter((p) => p.set === "offtopic").length,
      planted: proofs.filter((p) => p.set.startsWith("planted")).length,
      out: OUT,
    },
    null,
    1,
  ),
);
