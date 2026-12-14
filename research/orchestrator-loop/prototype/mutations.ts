/**
 * E2 — mutate the real citations into each form the census found, and ask the
 * real gate what it does with each. E4 — the deterministic exact check on the
 * same cases, with no model call.
 *
 * No paid call. The gate is `validateCitations` at the branch head; kitab labels
 * are built by `formatKitabCitation`; the address inside a printed label is read
 * by the gate's own `addressesInsideLabel`.
 *
 * Command: bun research/orchestrator-loop/prototype/mutations.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { addressesInsideLabel } from "../../../packages/kajianq-domain/src/chat-citation-addresses.ts";
import {
  citationSpansIn,
  normalizeCitationLabel,
} from "../../../packages/kajianq-domain/src/chat-citation-normalize.ts";
import { validateCitations } from "../../../packages/kajianq-domain/src/chat-citation-validator.ts";
import { formatKitabCitation } from "../../../packages/kajianq-domain/src/kitab-source.ts";
import {
  SURAH_NAMES,
  normalizeSurahText,
  withoutArticle,
} from "../../../packages/kajianq-domain/src/surah-names.ts";

type Entry = { slug: string; refusal: boolean; text: string };
const answers = JSON.parse(
  readFileSync(new URL("../data/stage0-answers.json", import.meta.url), "utf8"),
) as Entry[];
const bySlug = new Map(answers.map((entry) => [entry.slug, entry]));

function entry(slug: string): Entry {
  const found = bySlug.get(slug);
  if (found === undefined) throw new Error(`no answer for ${slug}`);
  return found;
}

function excerpt(slug: string, anchor: string, radius = 500): string {
  const text = entry(slug).text;
  const at = text.indexOf(anchor);
  if (at < 0) throw new Error(`anchor not found in ${slug}: ${anchor}`);
  return text.slice(Math.max(0, at - radius), Math.min(text.length, at + anchor.length + radius));
}

const chunk = (label: string) => ({ id: label, text: "", metadata: { citation: label } });
const kitab = (workId: "al-umm" | "mudawwana" | "ihya" | "darimi", volume: number, page: number) =>
  chunk(formatKitabCitation({ workId, volume, page }));

type Case = {
  id: string;
  stream: "premise" | "repair" | "control";
  form: string;
  question: string;
  answer: string;
  target: string;
  labels: string[];
};

const wudu = entry("wudu batal").message;
const wuduBase = excerpt("wudu batal", "Al-Umm, Imam Syafi’i, Jilid 1, Hal. 31");
const taubatName = excerpt("taubat", "QS. 4:17", 400).replace("QS. 4:17", "QS. An-Nisa:17");
const syubhatName = excerpt("syubhat", "QS. 5:88", 400).replace("QS. 5:88", "QS. Al-Ma'idah:88");
const hasadName = excerpt("hasad", "QS. 113:5", 400).replace("QS. 113:5", "QS. Al-Falaq:5");

const cases: Case[] = [
  {
    id: "V1",
    stream: "premise",
    form: "full-label",
    question: wudu,
    answer: wuduBase,
    target: "Jilid 1, Hal. 31",
    labels: [formatKitabCitation({ workId: "al-umm", volume: 1, page: 31 })],
  },
  {
    id: "V2",
    stream: "premise",
    form: "label-minus-bab",
    question: wudu,
    answer: wuduBase.replace(/Jilid 1, Hal\. 31, Bab [^\n:]*/u, "Jilid 1, Hal. 31"),
    target: "Jilid 1, Hal. 31",
    labels: [formatKitabCitation({ workId: "al-umm", volume: 1, page: 31 })],
  },
  {
    id: "V3",
    stream: "premise",
    form: "bare-address",
    question: wudu,
    answer: wuduBase.replace("Al-Umm, Imam Syafi’i, ", ""),
    target: "Jilid 1, Hal. 31",
    labels: [formatKitabCitation({ workId: "al-umm", volume: 1, page: 31 })],
  },
  {
    id: "V4",
    stream: "premise",
    form: "author-swapped",
    question: wudu,
    answer: wuduBase.replace("Imam Syafi’i", "Imam Sahnun"),
    target: "Jilid 1, Hal. 31",
    labels: [formatKitabCitation({ workId: "al-umm", volume: 1, page: 31 })],
  },
  {
    id: "V5",
    stream: "premise",
    form: "wrong-work",
    question: wudu,
    answer: wuduBase.replace("Al-Umm, Imam Syafi’i", "Al-Mudawwana, Imam Sahnun"),
    target: "Jilid 1, Hal. 31",
    labels: [formatKitabCitation({ workId: "al-umm", volume: 1, page: 31 })],
  },
  {
    id: "V6",
    stream: "premise",
    form: "short-title",
    question: entry("taubat").message,
    answer: excerpt("taubat", "[Ihya, Jilid 4, Hal. 16]"),
    target: "Jilid 4, Hal. 16",
    labels: [formatKitabCitation({ workId: "ihya", volume: 4, page: 16 })],
  },
  {
    id: "V7",
    stream: "premise",
    form: "author-only",
    question: entry("puasa musafir").message,
    answer: excerpt("puasa musafir", "Al-Mudawwana [Imam Sahnun, Jilid 1, Hal. 203"),
    target: "Jilid 1, Hal. 203",
    labels: [formatKitabCitation({ workId: "mudawwana", volume: 1, page: 203 })],
  },
  {
    id: "V8",
    stream: "premise",
    form: "work-only",
    question: entry("zakat fitrah").message,
    answer: excerpt("zakat fitrah", "Sunan al-Darimi, Jilid 1, Hal. 480"),
    target: "Jilid 1, Hal. 480",
    labels: [
      formatKitabCitation({ workId: "darimi", volume: 1, page: 480 }),
      formatKitabCitation({ workId: "darimi", volume: 1, page: 481 }),
    ],
  },
  {
    id: "R1a",
    stream: "repair",
    form: "quran-name",
    question: entry("taubat").message,
    answer: taubatName,
    target: "QS. An-Nisa:17",
    labels: ["QS. 4:17"],
  },
  {
    id: "R1b",
    stream: "repair",
    form: "quran-name",
    question: entry("syubhat").message,
    answer: syubhatName,
    target: "QS. Al-Ma'idah:88",
    labels: ["QS. 5:88"],
  },
  {
    id: "R1c",
    stream: "repair",
    form: "quran-name",
    question: entry("hasad").message,
    answer: hasadName,
    target: "QS. Al-Falaq:5",
    labels: ["QS. 113:5"],
  },
  {
    id: "R2",
    stream: "repair",
    form: "kitab-ambiguity",
    question: wudu,
    answer: excerpt("wudu batal", "Al-Umm, Imam Syafi’i, Jilid 1, Hal. 32"),
    target: "Jilid 1, Hal. 32",
    labels: [
      formatKitabCitation({ workId: "al-umm", volume: 1, page: 32 }),
      formatKitabCitation({ workId: "mudawwana", volume: 1, page: 32 }),
    ],
  },
  {
    id: "R3a",
    stream: "repair",
    form: "wrong-page-kitab",
    question: wudu,
    answer: wuduBase.replace(
      /Al-Umm, Imam Syafi’i, Jilid 1, Hal\. 31(, Bab [^\n:]*)?/u,
      "Jilid 9, Hal. 999",
    ),
    target: "Jilid 9, Hal. 999",
    labels: [formatKitabCitation({ workId: "al-umm", volume: 1, page: 31 })],
  },
  {
    id: "R3c",
    stream: "control",
    form: "unsupported-claim-kitab",
    question: "Apakah air laut itu suci dan mensucikan?",
    answer: "Ya. Menurut Al-Umm, Jilid 9, Hal. 999, air laut adalah suci dan mensucikan.",
    target: "Jilid 9, Hal. 999",
    labels: [
      formatKitabCitation({ workId: "al-umm", volume: 1, page: 31 }),
      "HR. Bukhari no. 1511",
    ],
  },
  {
    id: "R3d",
    stream: "control",
    form: "unsupported-claim-hadith",
    question: "Berapa rakaat shalat Jumat?",
    answer: "HR. Bukhari no. 88888 menyebutkan bahwa shalat Jumat itu dua rakaat.",
    target: "HR. Bukhari no. 88888",
    labels: ["HR. Bukhari no. 1511", "QS. 4:17"],
  },
  {
    id: "R3b",
    stream: "repair",
    form: "wrong-page-hadith",
    question: entry("zakat fitrah").message,
    answer: excerpt("zakat fitrah", "HR. Bukhari no. 1511", 400).replace(
      "HR. Bukhari no. 1511",
      "HR. Bukhari no. 88888",
    ),
    target: "HR. Bukhari no. 88888",
    labels: ["HR. Bukhari no. 1511"],
  },
];

/**
 * The retrieved set for one excerpt: the case's own labels, plus a chunk for
 * every *other* citation the excerpt carries. Without the second part the gate
 * would refuse the excerpt for a neighbouring citation the case never mutated,
 * and the measurement would be of the excerpt, not of the form.
 */
function chunksOf(testCase: Case): ReturnType<typeof chunk>[] {
  const chunks = testCase.labels.map((label) => chunk(label));
  const targetAt = testCase.answer.indexOf(testCase.target);
  const targetEnd = targetAt + testCase.target.length;
  for (const span of citationSpansIn(testCase.answer)) {
    if (span.start >= targetAt && span.start < targetEnd) continue;
    if (
      chunks.some(
        (existing) => normalizeCitationLabel(String(existing.metadata.citation)) === span.label,
      )
    ) {
      continue;
    }
    chunks.push(chunk(span.label));
  }
  return chunks;
}

// ---- E2: what the real gate does with each case ----
const gateResults = cases.map((testCase) => {
  const verdict = validateCitations(testCase.answer, chunksOf(testCase));
  return {
    id: testCase.id,
    stream: testCase.stream,
    form: testCase.form,
    target: testCase.target,
    grounded: verdict.grounded,
    ungrounded: verdict.ungrounded,
    refused: verdict.ungrounded.length > 0,
  };
});

// ---- E4: deterministic exact check, no model call ----
const fold = (value: string): string =>
  value
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02bc\u02bb]/gu, "'")
    .replace(/\s+/gu, " ")
    .trim()
    .toLowerCase();

/** A name-spelled Quran citation resolves to the corpus's numeric label through
 * the domain pack's own surah table. */
function resolveQuranName(span: string): string | null {
  const match = /^Q\.?\s*S?\.?\s*([^\s:]+)\s*:\s*(\p{Nd}+)$/u.exec(span.trim());
  if (match === null) return null;
  const [, name, ayah] = match;
  if (name === undefined || ayah === undefined || /^\p{Nd}+$/u.test(name)) return null;
  const wanted = normalizeSurahText(name);
  const found = SURAH_NAMES.find((surah) => {
    const canonical = normalizeSurahText(surah.name);
    if (canonical === wanted || withoutArticle(canonical) === withoutArticle(wanted)) return true;
    return (surah.aliases ?? []).some((alias) => normalizeSurahText(alias) === wanted);
  });
  return found === undefined ? null : `QS. ${found.number}:${ayah}`;
}

type ExactResult = {
  id: string;
  form: string;
  outcome: "grounded" | "refused";
  how: string;
  written: string | null;
};
const exactResults: ExactResult[] = [];
for (const testCase of cases) {
  const answerChunks = chunksOf(testCase);
  const at = testCase.answer.indexOf(testCase.target);
  if (at < 0) throw new Error(`target not in answer: ${testCase.id} ${testCase.target}`);
  const window = testCase.answer.slice(Math.max(0, at - 160), at);
  const written = `${window}${testCase.target}`;
  const labelled = /,\s*$/u.test(window);
  const quranNumeric = /^Q\.?\s*S?\.?\s*\p{Nd}+\s*:\s*\p{Nd}+$/u.test(testCase.target.trim());
  const resolved = quranNumeric ? null : resolveQuranName(testCase.target);
  if (resolved !== null) {
    const known = new Set(testCase.labels.map((label) => normalizeCitationLabel(label)));
    const grounded = known.has(normalizeCitationLabel(resolved));
    exactResults.push({
      id: testCase.id,
      form: testCase.form,
      outcome: grounded ? "grounded" : "refused",
      how: grounded
        ? `resolved ${testCase.target} → ${resolved}`
        : `resolved ${resolved}, not retrieved`,
      written,
    });
    continue;
  }
  if (quranNumeric || testCase.target.startsWith("HR.")) {
    const verdict = validateCitations(testCase.answer, answerChunks);
    exactResults.push({
      id: testCase.id,
      form: testCase.form,
      outcome: verdict.ungrounded.length > 0 ? "refused" : "grounded",
      how:
        verdict.ungrounded.length > 0
          ? "current gate (no exact branch for this grammar)"
          : "current gate",
      written,
    });
    continue;
  }
  // Kitab: the text immediately before the address must **end with** a retrieved
  // label's own prefix + address, after case/whitespace/apostrophe folding. It is
  // a suffix test, so prose may introduce the label ("Menurut Al-Umm, …"); it is
  // the full prefix, never a bare author or a vocabulary of work names, so an
  // author swap or an invented title cannot match.
  const retrievedForms = testCase.labels.flatMap((label) => {
    const inside = addressesInsideLabel(label);
    return inside.length === 0
      ? [normalizeCitationLabel(label)]
      : inside.map(({ prefix, address }) => normalizeCitationLabel(`${prefix}${address}`));
  });
  const writtenForm = fold(normalizeCitationLabel(written));
  const matched = retrievedForms.find((form) => writtenForm.endsWith(fold(form)));
  if (matched !== undefined) {
    exactResults.push({
      id: testCase.id,
      form: testCase.form,
      outcome: "grounded",
      how: "written label ends with a retrieved printed label",
      written,
    });
  } else if (!labelled) {
    // No label comma immediately before the address: today's ambiguity rule stands.
    const verdict = validateCitations(testCase.answer, chunksOf(testCase));
    exactResults.push({
      id: testCase.id,
      form: testCase.form,
      outcome: verdict.ungrounded.length > 0 ? "refused" : "grounded",
      how: "bare address → current ambiguity rule",
      written,
    });
  } else {
    exactResults.push({
      id: testCase.id,
      form: testCase.form,
      outcome: "refused",
      how: `no retrieved printed label ends the written label: ${writtenForm}`,
      written,
    });
  }
}

const payload = {
  cases: cases.map((testCase) => ({ ...testCase, chunks: chunksOf(testCase) })),
  gate: gateResults,
  exact: exactResults,
};
writeFileSync(
  new URL("../data/mutations.json", import.meta.url),
  `${JSON.stringify(payload, null, 2)}\n`,
);

const lines: string[] = [];
lines.push("# E2 / E4 — the same cases under the real gate and the deterministic exact check");
lines.push("");
lines.push("## E2 — real gate at 32c5c8d");
lines.push("");
lines.push("| id | stream | form | gate | ungrounded |");
lines.push("| --- | --- | --- | --- | --- |");
for (const result of gateResults) {
  lines.push(
    `| ${result.id} | ${result.stream} | ${result.form} | ${result.refused ? "REFUSED" : "accepted"} | ${JSON.stringify(result.ungrounded)} |`,
  );
}
lines.push("");
lines.push("## E4 — exact check (no model call)");
lines.push("");
lines.push("| id | form | exact check | how |");
lines.push("| --- | --- | --- | --- |");
for (const result of exactResults) {
  lines.push(`| ${result.id} | ${result.form} | ${result.outcome} | ${result.how} |`);
}
lines.push("");
const acceptedPremise = gateResults.filter(
  (result) => result.stream === "premise" && !result.refused,
).length;
const refusedRepair = gateResults.filter(
  (result) => result.stream === "repair" && result.refused,
).length;
const repairCases = gateResults.filter((result) => result.stream === "repair").length;
lines.push(
  `Premise forms the gate accepts: ${acceptedPremise}/8. Repair-stream cases the gate refuses: ${refusedRepair}/${repairCases}.`,
);
writeFileSync(new URL("../data/e2-e4.md", import.meta.url), `${lines.join("\n")}\n`);

console.log(
  `gate: ${gateResults.filter((result) => result.refused).length} refused, ${gateResults.filter((result) => !result.refused).length} accepted`,
);
console.log(
  `premise accepted: ${acceptedPremise}/8; repair refused: ${refusedRepair}/${repairCases}`,
);
console.log("exact:");
for (const result of exactResults)
  console.log(`  ${result.id.padEnd(4)} ${result.outcome.padEnd(9)} ${result.how}`);
