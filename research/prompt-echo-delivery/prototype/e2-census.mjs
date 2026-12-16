// E2 — the legitimate-answer census: guard false positives, markup prevalence,
// and the recorded pre-gate skip rate. Writes data/e2-census.json.
import { writeFileSync } from "node:fs";
import { loadLegitimateAnswers, loadModules } from "./lib.mjs";

const mods = await loadModules();
const { promptEcho, refusal, chatPrompts } = mods;
const prompts = chatPrompts.chatSystemPrompts();
const rows = loadLegitimateAnswers();

const markupPatterns = {
  bold: /\*\*/,
  italic: /(^|[^*])\*(?!\*)[^*]+\*/,
  markdownLink: /\]\(/,
  referenceLink: /\[[^\]\n]+\]\[[^\]\n]+\]/,
  htmlTag: /<\/?[A-Za-z][^>]*>/,
  htmlEntity: /&[A-Za-z#][A-Za-z0-9]*;/,
  backtick: /`/,
  heading: /(^|\n)#{1,6} /,
  table: /(^|\n)\|/,
  footnote: /\[\^[^\]\n]+\]/,
  latexCommand: /\\[A-Za-z]+\{/,
  emojiShortcode: /:[a-z0-9_+-]+:/,
  image: /!\[[^\]\n]*\]\([^)\n]*\)/,
  scriptOrStyle: /<(script|style|template)\b/i,
  htmlComment: /<!--/,
};
const anyMarkdown = (text) =>
  [
    "bold",
    "italic",
    "markdownLink",
    "referenceLink",
    "backtick",
    "heading",
    "table",
    "footnote",
    "image",
  ].some((key) => markupPatterns[key].test(text));
const anyHtml = (text) =>
  ["htmlTag", "htmlEntity", "scriptOrStyle", "htmlComment"].some((key) =>
    markupPatterns[key].test(text),
  );

const perRow = rows.map((row) => ({
  id: row.id,
  source: row.source,
  refused: row.refused === true,
  length: row.text.length,
  guardMatch: promptEcho.echoesSystemPrompt(row.text, prompts),
  hasCanonicalSentence: refusal.isRefusalDraft(row.text),
  hasMarkdown: anyMarkdown(row.text),
  hasHtml: anyHtml(row.text),
  markup: Object.fromEntries(
    Object.entries(markupPatterns).map(([key, pattern]) => [key, pattern.test(row.text)]),
  ),
  pregate: row.pregate ?? null,
}));

const counts = {
  total: perRow.length,
  guardFalsePositives: perRow.filter((row) => row.guardMatch).length,
  legitWithoutCanonical: perRow.filter((row) => !row.refused && !row.hasCanonicalSentence).length,
  markdown: perRow.filter((row) => row.hasMarkdown).length,
  html: perRow.filter((row) => row.hasHtml).length,
  answered: perRow.filter((row) => !row.refused).length,
  stage0Pregate: {
    rows: perRow.filter((row) => row.pregate !== null).length,
    skip: perRow.filter((row) => row.pregate === "skip").length,
    escalate: perRow.filter((row) => row.pregate === "escalate").length,
    skipWithMarkdown: perRow.filter((row) => row.pregate === "skip" && row.hasMarkdown).length,
    skipWithHtml: perRow.filter((row) => row.pregate === "skip" && row.hasHtml).length,
    escalateWithMarkdown: perRow.filter((row) => row.pregate === "escalate" && row.hasMarkdown)
      .length,
  },
};
counts.stage0Pregate.skipRate =
  counts.stage0Pregate.rows === 0 ? null : counts.stage0Pregate.skip / counts.stage0Pregate.rows;

const out = { experiment: "E2", codeUnderTest: "30b8c0c", counts, rows: perRow };
writeFileSync(new URL("../data/e2-census.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(counts, null, 2));
console.log("\nrow summary (legit answers):");
for (const row of perRow.filter((r) => !r.refused)) {
  console.log(
    row.id.slice(0, 46).padEnd(48),
    "md=" + row.hasMarkdown,
    "html=" + row.hasHtml,
    "guard=" + row.guardMatch,
    "sent=" + row.hasCanonicalSentence,
    "pregate=" + row.pregate,
  );
}
