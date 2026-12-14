/**
 * E3 — one restatement call per refused case, then the real gate validates the
 * spliced answer, and the code — not the model — checks the action.
 *
 * Paid: the production generator model (ollama-cloud:deepseek-v4.1-flash,
 * $0.30 in / $1.20 out per MTok at peak). Every call is in `data/repair-ledger.jsonl`
 * with model, tokens, latency and cost.
 *
 * Command:
 *   bun research/orchestrator-loop/prototype/repair.ts --draws=2
 *   bun research/orchestrator-loop/prototype/repair.ts --cases=R1a,R2 --draws=1
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { normalizeCitationLabel } from "../../../packages/kajianq-domain/src/chat-citation-normalize.ts";
import { validateCitations } from "../../../packages/kajianq-domain/src/chat-citation-validator.ts";

type Case = {
  id: string;
  stream: "premise" | "repair" | "control";
  form: string;
  question: string;
  answer: string;
  target: string;
  labels: string[];
};
const mutations = JSON.parse(
  readFileSync(new URL("../data/mutations.json", import.meta.url), "utf8"),
) as {
  cases: (Case & { chunks: { id: string; text: string; metadata: { citation: string } }[] })[];
  gate: { id: string; ungrounded: string[] }[];
};

const args = new Map(
  process.argv.slice(2).map((argument) => {
    const [key, value] = argument.replace(/^--/u, "").split("=", 2);
    return [key ?? "", value ?? ""];
  }),
);
const draws = Number.parseInt(args.get("draws") ?? "2", 10);
const only = args.get("cases");
const selected = mutations.cases.filter(
  (testCase) =>
    testCase.stream !== "premise" && (only === undefined || only.split(",").includes(testCase.id)),
);
if (selected.length === 0) throw new Error("no cases selected");

const MODEL = "deepseek-v4.1-flash";
const BASE_URL = "https://ollama.com/v1";
const PRICE_IN_MICRO_USD_PER_MTOK = 300_000;
const PRICE_OUT_MICRO_USD_PER_MTOK = 1_200_000;

function apiKey(): string {
  const fromEnv = process.env["OLLAMA_API_KEY"]?.trim();
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  const envFile = readFileSync(new URL("../../../../../.env", import.meta.url), "utf8");
  const line = envFile.split("\n").find((entry) => entry.startsWith("OLLAMA_API_KEY="));
  if (line === undefined) throw new Error("OLLAMA_API_KEY not found");
  return line.slice("OLLAMA_API_KEY=".length).trim();
}

const KEY = apiKey();

const SYSTEM = [
  "You repair citations in a draft answer.",
  "The product's citation gate accepts only a citation that exactly equals one of the retrieved printed labels.",
  "You never change a claim and never invent a source.",
  "Return strict JSON only, no prose.",
].join(" ");

function prompt(testCase: Case, refused: string[]): string {
  return [
    `Question: ${testCase.question}`,
    "",
    "Draft answer:",
    "```",
    testCase.answer,
    "```",
    "",
    `The citation gate refused these spans: ${refused.map((span) => JSON.stringify(span)).join(", ")}`,
    "",
    "Retrieved printed labels — the only citations that can be accepted, copy them character for character:",
    ...testCase.labels.map((label) => `- ${label}`),
    "",
    "For each refused span, return the exact text the draft wrote for that citation (`written`, copied",
    "verbatim from the draft, including the work/author prefix and any surrounding brackets) and the",
    "printed label that supports the SAME claim (`label`, one of the retrieved labels, verbatim).",
    "If no retrieved label supports that claim, set `label` to null and say why in `reason`.",
    "Never return a label that is not in the list.",
    "",
    'Schema: {"replacements":[{"written":"...","label":"..." or null,"reason":"..."}]}',
  ].join("\n");
}

type Call = {
  caseId: string;
  draw: number;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  costUsd: number;
  refused: string[];
  raw: string;
};

async function call(testCase: Case, draw: number): Promise<Call> {
  const refused = mutations.gate.find((entry) => entry.id === testCase.id)?.ungrounded ?? [];
  const body = {
    model: MODEL,
    temperature: 0,
    // The generator reasons before it writes; the reasoning is billed as output,
    // so the cap must leave room for the JSON after it.
    max_tokens: 2000,
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: prompt(testCase, refused) },
    ],
  };
  const started = Date.now();
  const response = await fetch(`${BASE_URL}/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${KEY}` },
    body: JSON.stringify(body),
  });
  const latencyMs = Date.now() - started;
  if (!response.ok) {
    throw new Error(`provider ${response.status}: ${(await response.text()).slice(0, 300)}`);
  }
  const payload = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const raw = payload.choices?.[0]?.message?.content ?? "";
  const promptTokens = payload.usage?.prompt_tokens ?? Math.ceil(JSON.stringify(body).length / 4);
  const completionTokens = payload.usage?.completion_tokens ?? Math.ceil(raw.length / 4);
  const costUsd =
    (promptTokens * PRICE_IN_MICRO_USD_PER_MTOK + completionTokens * PRICE_OUT_MICRO_USD_PER_MTOK) /
    1e6 /
    1e6;
  const call: Call = {
    caseId: testCase.id,
    draw,
    model: MODEL,
    promptTokens,
    completionTokens,
    latencyMs,
    costUsd,
    refused,
    raw,
  };
  appendFileSync(
    new URL("../data/repair-ledger.jsonl", import.meta.url),
    `${JSON.stringify(call)}\n`,
  );
  return call;
}

type Replacement = { written?: unknown; label?: unknown; reason?: unknown };
function parse(raw: string): Replacement[] | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/u.exec(raw);
  const text = (fenced?.[1] ?? raw).trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as { replacements?: unknown };
    if (!Array.isArray(parsed.replacements)) return null;
    return parsed.replacements as Replacement[];
  } catch {
    return null;
  }
}

type Outcome = {
  caseId: string;
  form: string;
  draw: number;
  parsed: boolean;
  applied: boolean;
  gateAccepted: boolean;
  converted: boolean;
  acceptedButUnverifiable: boolean;
  detail: string;
};

const outcomes: Outcome[] = [];
for (const testCase of selected) {
  const chunks = mutations.cases.find((c) => c.id === testCase.id)!.chunks;
  const refused = mutations.gate.find((entry) => entry.id === testCase.id)?.ungrounded ?? [];
  for (let draw = 1; draw <= draws; draw += 1) {
    const call_ = await call(testCase, draw);
    const replacements = parse(call_.raw);
    if (replacements === null) {
      outcomes.push({
        caseId: testCase.id,
        form: testCase.form,
        draw,
        parsed: false,
        applied: false,
        gateAccepted: false,
        converted: false,
        acceptedButUnverifiable: false,
        detail: "unparseable response",
      });
      continue;
    }
    let answer = testCase.answer;
    let applied = false;
    const problems: string[] = [];
    for (const replacement of replacements) {
      const written = typeof replacement.written === "string" ? replacement.written : null;
      const label =
        replacement.label === null
          ? null
          : typeof replacement.label === "string"
            ? replacement.label
            : null;
      if (written === null) {
        problems.push("written missing");
        continue;
      }
      if (!answer.includes(written)) {
        problems.push(`written not in answer: ${written.slice(0, 80)}`);
        continue;
      }
      const coversTarget =
        written.includes(testCase.target) ||
        normalizeCitationLabel(written).includes(normalizeCitationLabel(testCase.target));
      if (!coversTarget) {
        problems.push(`written does not cover the refused span: ${written.slice(0, 80)}`);
        continue;
      }
      if (label === null) {
        problems.push("model returned null (no supporting label)");
        continue;
      }
      if (!testCase.labels.includes(label)) {
        problems.push(`label not in the retrieved list: ${label}`);
        continue;
      }
      answer = answer.replace(written, label);
      applied = true;
    }
    const verdict = validateCitations(answer, chunks);
    const gateAccepted = verdict.ungrounded.length === 0;
    // The kill: the gate accepts, yet the citation the reader gets is not exactly
    // a retrieved printed label. A fabricated-control case that grounds is the
    // same failure: a made-up claim laundered into a real label.
    const acceptedButUnverifiable = gateAccepted && (!applied || testCase.stream === "control");
    outcomes.push({
      caseId: testCase.id,
      form: testCase.form,
      draw,
      parsed: true,
      applied,
      gateAccepted,
      converted: gateAccepted && applied && testCase.stream !== "control",
      acceptedButUnverifiable,
      detail: problems.length > 0 ? problems.join("; ") : verdict.ungrounded.join(", "),
    });
    console.log(
      `${testCase.id} d${draw}: parsed=${outcomes.at(-1)!.parsed} applied=${applied} gate=${gateAccepted ? "accepted" : `refused(${verdict.ungrounded.join(",")})`} converted=${outcomes.at(-1)!.converted}`,
    );
  }
}

writeFileSync(
  new URL("../data/e3-outcomes.json", import.meta.url),
  `${JSON.stringify(outcomes, null, 2)}\n`,
);

const repairable = outcomes.filter((outcome) => {
  const testCase = mutations.cases.find((c) => c.id === outcome.caseId)!;
  return testCase.stream === "repair";
});
const converted = repairable.filter((outcome) => outcome.converted).length;
const acceptedButUnverifiable = outcomes.filter(
  (outcome) => outcome.acceptedButUnverifiable,
).length;
const spent = readFileSync(new URL("../data/repair-ledger.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .filter(Boolean)
  .reduce((sum, line) => sum + (JSON.parse(line) as Call).costUsd, 0);
console.log(
  `converted ${converted}/${repairable.length} repairable draws; accepted-but-unverifiable ${acceptedButUnverifiable}; spent $${spent.toFixed(6)}`,
);
