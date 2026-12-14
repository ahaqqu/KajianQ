/**
 * E1 — census of the kitab citations the 16 answered stage-0 questions wrote,
 * and the known-case battery that proves this harness reads the real gate
 * correctly.
 *
 * No paid call. The gate is imported from the domain pack at the branch head;
 * the kitab labels the battery grounds on are built by `formatKitabCitation`,
 * the producer the ingester calls — never hand-written lookalikes.
 *
 * Command: bun research/orchestrator-loop/prototype/census.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { CITATION_GRAMMARS } from "../../../packages/kajianq-domain/src/chat-citation-grammar.ts";
import { normalizeCitationLabel } from "../../../packages/kajianq-domain/src/chat-citation-normalize.ts";
import { validateCitations } from "../../../packages/kajianq-domain/src/chat-citation-validator.ts";
import { formatKitabCitation } from "../../../packages/kajianq-domain/src/kitab-source.ts";
import { KITAB_WORKS } from "../../../packages/kajianq-domain/src/kitab-works.ts";

type Entry = { slug: string; refusal: boolean; trigger: string | null; text: string };

const answers = JSON.parse(
  readFileSync(new URL("../data/stage0-answers.json", import.meta.url), "utf8"),
) as Entry[];

const kitabGrammar = CITATION_GRAMMARS.find(
  (grammar) => grammar.pattern().exec("Jilid 1, Hal. 2")?.index === 0,
);
if (kitabGrammar === undefined) throw new Error("kitab grammar not found");

const fold = (value: string): string =>
  value
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02bc\u02bb]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();

const works = Object.values(KITAB_WORKS).map((work) => ({
  title: work.title,
  author: work.author,
  titleKey: fold(work.title),
  authorKey: fold(work.author),
}));

const isAuthorOfSomeWork = (value: string | undefined) =>
  value !== undefined && works.some((work) => work.authorKey === fold(value));

type Form =
  | "full-label"
  | "work-only"
  | "short-title-work"
  | "author-only"
  | "work-other-author"
  | "arabic-script-work"
  | "no-immediate-work"
  | "unrecognised-work";

type Row = {
  question: string;
  occurrence: number;
  span: string;
  address: string;
  work: string | null;
  author: string | null;
  form: Form;
  bab: boolean;
  range: boolean;
  collisionWork: string | null;
  context: string;
};

const hasArabic = (value: string): boolean => /\p{Script=Arabic}/u.test(value);

/** The address text is the grammar's own match; the label is what precedes it. */
function classify(
  question: string,
  text: string,
  occurrence: number,
  start: number,
  end: number,
): Row {
  const span = text.slice(start, end);
  const before = text.slice(Math.max(0, start - 160), start);
  const after = text.slice(end, end + 60);
  const labelled = /,\s*$/u.test(before);
  // Fields are split on the raw comma and cleaned one at a time. Normalizing
  // the whole window would let a *previous* citation at the window's start
  // take the grammar's reduction branch and erase the label being read.
  const rawFields = labelled
    ? before
        .replace(/,\s*$/u, "")
        .split(",")
        .map((part) => part.trim())
        .filter((part) => part !== "")
    : [];
  const lastRaw = rawFields.at(-1);
  const previousRaw = rawFields.at(-2);
  // A label can share its comma field with the prose that introduces it
  // (`… [Ihya, Jilid 4, Hal. 16]`), so the written name is the run after the
  // last bracket, colon, closing punctuation, sentence stop, quote or marker.
  const cleanField = (value: string | undefined): string | undefined => {
    if (value === undefined) return undefined;
    const cuts = [
      "[",
      "(",
      "]",
      ")",
      ";",
      ":",
      ".",
      "*",
      "\u2014",
      "\u2013",
      '"',
      "\u201c",
      "\u201d",
      "\n",
    ];
    const cut = Math.max(...cuts.map((character) => value.lastIndexOf(character)));
    return normalizeCitationLabel((cut >= 0 ? value.slice(cut + 1) : value).trim());
  };
  const lastField = cleanField(lastRaw);
  const previousField = cleanField(previousRaw);
  const fullLabel = works.find(
    (candidate) =>
      previousField !== undefined &&
      lastField !== undefined &&
      fold(previousField) === candidate.titleKey &&
      fold(lastField) === candidate.authorKey,
  );
  const titleSuffix = works.find(
    (candidate) => lastField !== undefined && fold(lastField) === candidate.titleKey,
  );
  const previousWork = works.find(
    (candidate) => previousField !== undefined && fold(previousField) === candidate.titleKey,
  );
  const titleInLastField = (() => {
    if (lastRaw === undefined || !lastRaw.includes("[")) return undefined;
    const written = cleanField(lastRaw.slice(0, lastRaw.lastIndexOf("[")));
    return written === undefined
      ? undefined
      : works.find((candidate) => fold(written).endsWith(candidate.titleKey));
  })();
  const shortTitle =
    lastField === undefined
      ? undefined
      : works.find((candidate) => {
          const words = candidate.titleKey.split(" ");
          const written = fold(lastField).split(" ");
          return written.every((word) => words.some((titleWord) => titleWord.includes(word)));
        });
  let form: Form;
  let work: string | null = null;
  let author: string | null = null;
  if (!labelled) {
    // `…; Jilid 4, Hal. 47` / `… dan Jilid 4, Hal. 269`: the work is named
    // earlier in the sentence, not immediately before the address.
    form = "no-immediate-work";
  } else if (fullLabel !== undefined) {
    form = "full-label";
    work = fullLabel.title;
    author = fullLabel.author;
  } else if (titleSuffix !== undefined && !isAuthorOfSomeWork(lastField)) {
    // A work title with no author field: `Sunan al-Darimi, Jilid 1, Hal. 480`.
    form = "work-only";
    work = titleSuffix.title;
  } else if (shortTitle !== undefined) {
    // A shortened title: `[Ihya, Jilid 4, Hal. 16]` names the work, but not in
    // the text the corpus prints before the address.
    form = "short-title-work";
    work = shortTitle.title;
  } else if (lastField !== undefined && isAuthorOfSomeWork(lastField)) {
    // An author with no title field: `Al-Mudawwana [Imam Sahnun, Jilid 1, …]`.
    form = previousWork === undefined ? "author-only" : "work-other-author";
    work = previousWork?.title ?? titleInLastField?.title ?? null;
    author = lastField;
  } else if (lastField !== undefined && hasArabic(lastField)) {
    form = "arabic-script-work";
  } else {
    form = "unrecognised-work";
  }
  return {
    question,
    occurrence,
    span,
    address: normalizeCitationLabel(span),
    work,
    author,
    form,
    bab: /^\s*,?\s*\(?\s*(?:Bab\b|باب)/iu.test(after),
    range: /^\s*[-‐‑‒–—―−]\s*\p{Nd}/u.test(after),
    collisionWork: null,
    context: text
      .slice(Math.max(0, start - 30), Math.min(text.length, end + 20))
      .replace(/\s+/gu, " "),
  };
}

const rows: Row[] = [];
const perQuestion: { slug: string; kitab: number; forms: Record<string, number> }[] = [];
for (const entry of answers) {
  if (entry.refusal) continue;
  let occurrence = 0;
  const questionRows: Row[] = [];
  for (const match of entry.text.matchAll(kitabGrammar.pattern())) {
    if (match.index === undefined) continue;
    occurrence += 1;
    const row = classify(
      entry.slug,
      entry.text,
      occurrence,
      match.index,
      match.index + match[0].length,
    );
    questionRows.push(row);
  }
  // An address claimed by two different works inside one retrieved answer is
  // the ambiguity the gate drops. Count it from the answer's own labels.
  const byAddress = new Map<string, Set<string>>();
  for (const row of questionRows) {
    if (row.work === null) continue;
    const set = byAddress.get(row.address) ?? new Set<string>();
    set.add(row.work);
    byAddress.set(row.address, set);
  }
  for (const row of questionRows) {
    const claims = row.work === null ? undefined : byAddress.get(row.address);
    if (claims !== undefined && claims.size > 1) row.collisionWork = [...claims].sort().join(" | ");
  }
  rows.push(...questionRows);
  const forms: Record<string, number> = {};
  for (const row of questionRows) forms[row.form] = (forms[row.form] ?? 0) + 1;
  perQuestion.push({ slug: entry.slug, kitab: questionRows.length, forms });
}

const total = rows.reduce<Record<string, number>>((counts, row) => {
  counts[row.form] = (counts[row.form] ?? 0) + 1;
  return counts;
}, {});
const summary = {
  answeredQuestions: perQuestion.length,
  kitabCitations: rows.length,
  withWorkTextImmediatelyBefore: rows.filter((row) => row.form !== "no-immediate-work").length,
  noImmediateWork: rows.filter((row) => row.form === "no-immediate-work").length,
  byForm: total,
  pageRanges: rows.filter((row) => row.range).length,
  babWritten: rows.filter((row) => row.bab).length,
  sameAddressCollisions: rows.filter((row) => row.collisionWork !== null).length,
  perQuestion,
};

// ---- known-case battery: the harness must reproduce cases whose answer is known ----
const chunk = (label: string) => ({ id: label, text: "", metadata: { citation: label } });
const alUmm31 = chunk(
  formatKitabCitation({ workId: "al-umm", volume: 1, page: 31, bab: "الوضوء" }),
);
const alUmm32 = chunk(
  formatKitabCitation({ workId: "al-umm", volume: 1, page: 32, bab: "الوضوء" }),
);
const mudawwana32 = chunk(
  formatKitabCitation({ workId: "mudawwana", volume: 1, page: 32, bab: "الوضوء" }),
);
const darimi480 = chunk(formatKitabCitation({ workId: "darimi", volume: 1, page: 480, bab: "27" }));
const darimi481 = chunk(formatKitabCitation({ workId: "darimi", volume: 1, page: 481, bab: "27" }));
const bukhari1511 = chunk("HR. Bukhari no. 1511");

type KnownCase = {
  name: string;
  answer: string;
  chunks: ReturnType<typeof chunk>[];
  expect: "grounded" | "ungrounded";
  why: string;
};
const cases: KnownCase[] = [
  {
    name: "fabricated kitab address",
    answer: "Jilid 9, Hal. 999.",
    chunks: [alUmm31],
    expect: "ungrounded",
    why: "no retrieved chunk carries the address",
  },
  {
    name: "fabricated hadith",
    answer: "HR. Bukhari no. 99999.",
    chunks: [bukhari1511],
    expect: "ungrounded",
    why: "no retrieved chunk carries the number",
  },
  {
    name: "real full label",
    answer: "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 31, Bab الوضوء.",
    chunks: [alUmm31],
    expect: "grounded",
    why: "the producer's own printed label, one work",
  },
  {
    name: "ambiguous address, correct full label",
    answer: "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 32, Bab الوضوء.",
    chunks: [alUmm32, mudawwana32],
    expect: "ungrounded",
    why: "two retrieved works claim the address; the label text is not compared",
  },
  {
    name: "wrong work name, retrieved address",
    answer: "Al-Mudawwana, Imam Sahnun, Jilid 1, Hal. 31.",
    chunks: [alUmm31],
    expect: "grounded",
    why: "#827 residual: the address grounds, the work name is not read",
  },
  {
    name: "author-swapped",
    answer: "Al-Umm, Imam Sahnun, Jilid 1, Hal. 31.",
    chunks: [alUmm31],
    expect: "grounded",
    why: "same residual under an invented author",
  },
  {
    name: "bare address",
    answer: "Jilid 1, Hal. 31.",
    chunks: [alUmm31],
    expect: "grounded",
    why: "one retrieved work claims the address",
  },
  {
    name: "label minus bab",
    answer: "Al-Umm, Imam Syafi'i, Jilid 1, Hal. 31.",
    chunks: [alUmm31],
    expect: "grounded",
    why: "the bab is not part of the address",
  },
  {
    name: "arabic-script work name",
    answer: "الأم، الإمام الشافعي، Jilid 1, Hal. 31.",
    chunks: [alUmm31],
    expect: "grounded",
    why: "the address is the compared string",
  },
  {
    name: "real hadith",
    answer: "HR. Bukhari no. 1511.",
    chunks: [bukhari1511],
    expect: "grounded",
    why: "the ordinary hadith case",
  },
  {
    name: "page range, head retrieved",
    answer: "Sunan al-Darimi, Jilid 1, Hal. 480–481.",
    chunks: [darimi480],
    expect: "grounded",
    why: "the kitab grammar reads the head only",
  },
  {
    name: "page range, tail retrieved",
    answer: "Sunan al-Darimi, Jilid 1, Hal. 480–481.",
    chunks: [darimi481],
    expect: "ungrounded",
    why: "the head is not retrieved; the range names the tail too",
  },
];
const battery = cases.map((testCase) => {
  const verdict = validateCitations(testCase.answer, testCase.chunks);
  const outcome = verdict.ungrounded.length > 0 ? "ungrounded" : "grounded";
  return {
    name: testCase.name,
    expected: testCase.expect,
    outcome,
    pass: outcome === testCase.expect,
    grounded: verdict.grounded,
    ungrounded: verdict.ungrounded,
    why: testCase.why,
  };
});
const failed = battery.filter((entry) => !entry.pass);
if (failed.length > 0) {
  console.error("KNOWN-CASE BATTERY FAILED", JSON.stringify(failed, null, 2));
  process.exitCode = 1;
}

writeFileSync(
  new URL("../data/census.json", import.meta.url),
  `${JSON.stringify({ summary, rows }, null, 2)}\n`,
);
writeFileSync(
  new URL("../data/gate-known-cases.json", import.meta.url),
  `${JSON.stringify({ battery, models: "none", costUsd: 0 }, null, 2)}\n`,
);

const lines: string[] = [];
lines.push("# E1 census — kitab citations in the 16 answered stage-0 questions");
lines.push("");
lines.push(`Answered questions: ${summary.answeredQuestions}`);
lines.push(`Kitab citations: ${summary.kitabCitations}`);
lines.push(
  `With work text immediately before the address: ${summary.withWorkTextImmediatelyBefore}; no immediate work text: ${summary.noImmediateWork}`,
);
lines.push(`By form: ${JSON.stringify(summary.byForm)}`);
lines.push(
  `Page ranges: ${summary.pageRanges}; bab written: ${summary.babWritten}; same-address collisions: ${summary.sameAddressCollisions}`,
);
lines.push("");
lines.push("| question | kitab | forms |");
lines.push("| --- | ---: | --- |");
for (const entry of perQuestion) {
  lines.push(`| ${entry.slug} | ${entry.kitab} | ${JSON.stringify(entry.forms)} |`);
}
lines.push("");
lines.push("## Known-case battery (real gate)");
lines.push("");
lines.push("| case | expected | outcome | pass |");
lines.push("| --- | --- | --- | --- |");
for (const entry of battery) {
  lines.push(
    `| ${entry.name} | ${entry.expected} | ${entry.outcome} | ${entry.pass ? "yes" : "NO"} |`,
  );
}
lines.push("");
writeFileSync(new URL("../data/census.md", import.meta.url), `${lines.join("\n")}\n`);

console.log(JSON.stringify(summary, null, 2));
console.log("battery:", battery.filter((entry) => entry.pass).length, "/", battery.length, "pass");
