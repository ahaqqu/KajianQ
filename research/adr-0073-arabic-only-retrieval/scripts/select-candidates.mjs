#!/usr/bin/env bun
/**
 * select-candidates.mjs — free step: choose the ground-truth passages the
 * labelled questions are written against, before any embedding is run.
 *
 * Deterministic and stratified: per printed volume, seats are dealt round-robin
 * across that volume's kitab (book) sections, so the sample is not one chapter's
 * style. Within a kitab the chunk is taken by a fixed stride and must sit under
 * a bab heading and be a self-contained length. The same seed and stride give
 * the same candidate list on a re-run.
 *
 *   bun scripts/select-candidates.mjs [--per-volume 8] [--spares 4]
 *
 * Writes `.scratch/adr-0073-retrieval/candidates.json` (full passage text stays
 * in scratch; only the chosen ids and citations are committed with the labels).
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";

const CHUNKS = ".scratch/adr-0073-retrieval/al-umm-chunks.jsonl";
const OUT = ".scratch/adr-0073-retrieval/candidates.json";
const MIN_CHARS = 260;
const MAX_CHARS = 1300;

const args = process.argv.slice(2);
const numberAt = (flag, fallback) => {
  const at = args.indexOf(flag);
  return at === -1 ? fallback : Number(args[at + 1]);
};
const perVolume = numberAt("--per-volume", 8);
const spares = numberAt("--spares", 4);

const rows = readFileSync(CHUNKS, "utf8")
  .split("\n")
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const byVolume = new Map();
for (const row of rows) {
  if (row.sectionKind !== "bab") continue;
  if (row.chars < MIN_CHARS || row.chars > MAX_CHARS) continue;
  const list = byVolume.get(row.volume) ?? [];
  list.push(row);
  byVolume.set(row.volume, list);
}

const candidates = {};
for (const volume of [...byVolume.keys()].sort((a, b) => a - b)) {
  const pool = byVolume.get(volume);
  // Kitab sections in document order, with their chunk counts, so seats can be
  // dealt to every book before any book takes a second seat.
  const books = new Map();
  for (const row of pool) {
    const list = books.get(row.kitab) ?? [];
    list.push(row);
    books.set(row.kitab, list);
  }
  const bookList = [...books.entries()];
  const seats = Array.from({ length: perVolume + spares }, (_, i) => bookList[i % bookList.length]);
  const usedBabs = new Set();
  const picked = [];
  const cursor = new Map();
  let seat = 0;
  while (picked.length < perVolume + spares && seat < seats.length * 4) {
    const [kitab, chunks] = seats[seat % seats.length];
    seat += 1;
    const at = cursor.get(kitab) ?? 0;
    cursor.set(kitab, at + 1);
    // Stride over the book so repeated seats reach different parts of it.
    const stride = Math.max(1, Math.floor(chunks.length / (perVolume + spares)));
    const row = chunks[(at * stride) % chunks.length];
    if (!row || usedBabs.has(`${row.kitab}/${row.bab}`)) continue;
    usedBabs.add(`${row.kitab}/${row.bab}`);
    picked.push(row);
  }
  candidates[volume] = picked.map((row) => ({
    id: row.id,
    volume: row.volume,
    page: row.page,
    kitab: row.kitab,
    bab: row.bab,
    citation: row.citation,
    chars: row.chars,
    text: row.text,
  }));
}

mkdirSync(".scratch/adr-0073-retrieval", { recursive: true });
writeFileSync(OUT, JSON.stringify(candidates, null, 1));
console.log(
  JSON.stringify(
    Object.fromEntries(
      Object.entries(candidates).map(([volume, list]) => [
        volume,
        { candidates: list.length, books: new Set(list.map((r) => r.kitab)).size },
      ]),
    ),
    null,
    1,
  ),
);
