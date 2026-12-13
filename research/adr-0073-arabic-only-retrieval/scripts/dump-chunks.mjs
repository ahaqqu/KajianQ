#!/usr/bin/env bun
/**
 * dump-chunks.mjs — free step: read the staged al-Umm transcription through the
 * domain pack's own parser and chunker, and write the exact chunk rows the
 * ingest pass would write (id, citation, metadata) to a scratch JSONL.
 *
 * No store, no network, no provider call. The chunk ids are the parent source
 * key plus the child ordinal, the same identity the store upserts on, so a
 * ground-truth label here names a real row.
 *
 *   bun research/adr-0073-arabic-only-retrieval/scripts/dump-chunks.mjs \
 *     [--source <path>] [--out <path>]
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
// Relative entry into the domain pack: this prototype lives outside the
// workspace packages, so the `@app/*` dependency links are not on its resolution
// path. The import is the same public surface the ingest CLI uses.
import * as domain from "../../../packages/kajianq-domain/src/index.ts";

const args = process.argv.slice(2);
const valueOf = (flag, fallback) => {
  const at = args.indexOf(flag);
  return at === -1 ? fallback : args[at + 1];
};

const source =
  valueOf("--source", null) ?? ".scratch/corpus/al-umm-openiti/0204Shafici.Umm.Shamela0001655-ara1";
const out = valueOf("--out", ".scratch/adr-0073-retrieval/al-umm-chunks.jsonl");
const workId = "al-umm";

const raw = new Uint8Array(readFileSync(source));
const { parsed, chunking } = domain.readKitabTranscription(
  { archiveKey: `kitab/${workId}/shamela-0001655`, raw },
  { workId, requireEdition: true, requireVolumes: true },
);

const rows = [];
for (const parent of chunking.parents) {
  for (const child of parent.children) {
    const m = child.metadata ?? {};
    rows.push({
      id: child.sourceKey,
      parent: parent.sourceKey,
      ordinal: child.ordinal,
      volume: m.volume,
      page: m.page,
      kitab: m.kitab,
      bab: m.bab,
      sectionKind: m.sectionKind,
      citation: m.citation,
      chars: child.textPrimary.length,
      text: child.textPrimary,
    });
  }
}

mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");

const chars = rows.reduce((n, r) => n + r.chars, 0);
const byVolume = new Map();
for (const r of rows) byVolume.set(r.volume, (byVolume.get(r.volume) ?? 0) + 1);
console.log(
  JSON.stringify(
    {
      work: workId,
      editionConfirmed: parsed.editionConfirmed,
      parents: chunking.parents.length,
      chunks: rows.length,
      chars,
      meanChunkChars: Math.round(chars / rows.length),
      longestChunkChars: chunking.stats.longestChunkChars,
      chunksByVolume: Object.fromEntries([...byVolume].sort((a, b) => a[0] - b[0])),
      kitabSections: new Set(rows.map((r) => r.kitab)).size,
      out,
    },
    null,
    1,
  ),
);
