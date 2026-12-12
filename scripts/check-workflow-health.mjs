#!/usr/bin/env bun
/**
 * check-workflow-health.mjs — the scheduled observer for a workflow that stopped
 * being accepted.
 *
 * THE GAP THIS CLOSES
 *   A workflow whose trigger a repository event policy rejects starts no job.
 *   GitHub records the attempt as a run whose conclusion is `startup_failure` and
 *   attaches the reason to the run's check suite — which has no check run, so no
 *   REST endpoint reaches it. Nothing on a pull request can see such a run: it
 *   is not a check, so no roll-up lists it and no required-check setting can
 *   require it; it has no log to open and cannot be re-run. The capability the
 *   workflow carries is simply absent, and absence reads as success. That is why
 *   this is a scheduled observer and not a gate: there is nothing per-commit to
 *   gate on.
 *
 * WHAT IS WATCHED
 *   Every workflow in `WORKFLOW_DIR` that declares an event in
 *   `POLICY_BLOCKABLE_EVENTS`. The set is derived from each `on:` block on every
 *   run, never listed by file name, so a workflow that starts declaring such an
 *   event is watched without an edit here. A set that ends up empty is a refusal,
 *   not a quiet pass: a watcher that watches nothing cannot fail.
 *
 * WHAT FAILS THE RUN
 *   - the newest run concluded `startup_failure`, naming the workflow, the run id
 *     and its page, because GitHub exposes no reason this API can read;
 *   - the workflow has succeeded before but its most recent success is older than
 *     `STALE_AFTER_DAYS` — the window is the calling workflow's policy value, not
 *     a default invented here, so it is stated where a maintainer changes it.
 *
 * WHAT IS DELIBERATELY QUIET
 *   - a workflow that has never run: there is nothing to judge and a new one is
 *     not broken;
 *   - a workflow whose state is not `active` (`disabled_inactivity`,
 *     `disabled_manually`, ...): a deliberate stop is not a failure, and an alert
 *     that fires on the intended state gets muted;
 *   - a `startup_failure` that is no longer the newest run: a later run means the
 *     trigger is being accepted again, so history must not alert forever about a
 *     condition already resolved.
 *
 * FAIL CLOSED
 *   An unreadable input fails the run instead of reporting health: an unparsable
 *   workflow, a workflow with no readable `on:` block, a workflow the API does not
 *   list, a non-2xx or non-JSON API response, a rejected `STALE_AFTER_DAYS`, and a
 *   missing repository or token. A watcher that treats a failed read as a pass is
 *   the defect it exists to catch.
 *
 * WHAT IT DOES NOT COVER
 *   - a startup failure on a workflow whose events a policy cannot block: an
 *     invalid workflow file fails on every event, but that is a different signal
 *     and the pull request that introduces it is the place to see it;
 *   - why a trigger was rejected: the reason is a check-suite annotation the API
 *     does not expose, which is why the failure names the run page instead;
 *   - a workflow whose job runs and fails: its own run is red, which is a signal
 *     this observer is not needed for.
 *
 * Run: `bun scripts/check-workflow-health.mjs` with `GITHUB_REPOSITORY`, a token in
 * `GH_TOKEN` (or `GITHUB_TOKEN`), `STALE_AFTER_DAYS` and optionally
 * `GITHUB_API_URL`. It reads the checked-out workflows and writes nothing.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, "..");
export const WORKFLOW_DIR = ".github/workflows";

/**
 * Events a repository's Actions event policy can reject outright: a workflow
 * declaring one of these can sit dead with no job, no check run and no log, which
 * is the state this observer exists to surface. A second event joins this list
 * only when its rejection becomes reachable.
 */
export const POLICY_BLOCKABLE_EVENTS = ["pull_request_target"];

const STARTUP_FAILURE = "startup_failure";
const ACTIVE_STATE = "active";
const DAY_MS = 24 * 60 * 60 * 1000;

/** Every "cannot verify" state — the refusal the caller turns into exit 1. */
export class HealthRefusal extends Error {}

function runtimeYamlParser() {
  if (typeof Bun === "undefined" || typeof Bun.YAML?.parse !== "function") {
    throw new HealthRefusal(
      "no YAML parser available (this script runs under Bun and reads triggers with Bun.YAML) — " +
        "refusing to guess which workflows are watched",
    );
  }
  return (text) => Bun.YAML.parse(text);
}

/**
 * The events one workflow declares, from `doc.on` in its three source shapes (a
 * scalar, a list, a mapping) plus YAML 1.1's boolean `on` key. `yamlParse` is
 * injectable so the tests can feed parsed documents without a YAML dependency.
 */
export function parseEvents(text, where, yamlParse) {
  const parse = yamlParse ?? runtimeYamlParser();
  let doc;
  try {
    doc = parse(text);
  } catch (error) {
    throw new HealthRefusal(
      `cannot parse ${where}: ${error.message} — an unreadable trigger could be a ` +
        "policy-blocked one, so this refuses rather than skipping it",
    );
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    throw new HealthRefusal(`${where} is not a mapping — cannot read its triggers`);
  }
  const on = doc.on ?? doc[true];
  if (typeof on === "string") return [on];
  if (Array.isArray(on)) {
    return on.map((event, index) => {
      if (typeof event !== "string" || event.trim() === "") {
        throw new HealthRefusal(
          `${where}'s on[${index}] is not an event name — cannot read its triggers`,
        );
      }
      return event;
    });
  }
  if (on === null || typeof on !== "object") {
    throw new HealthRefusal(
      `${where} has no readable \`on:\` block — this observer derives the watched set from it`,
    );
  }
  return Object.keys(on);
}

/**
 * Every workflow under `root` that declares a policy-blockable event, with the
 * events that put it here. Sorted by path for a deterministic log. An empty set
 * refuses: see the header.
 */
export function watchedWorkflows(root, yamlParse) {
  const dir = join(root, WORKFLOW_DIR);
  if (!existsSync(dir)) {
    throw new HealthRefusal(`no ${WORKFLOW_DIR} directory under ${root} — nothing to watch`);
  }
  const watched = [];
  const names = readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .sort();
  for (const name of names) {
    const file = `${WORKFLOW_DIR}/${name}`;
    const events = parseEvents(readFileSync(join(dir, name), "utf8"), file, yamlParse).filter(
      (event) => POLICY_BLOCKABLE_EVENTS.includes(event),
    );
    if (events.length > 0) watched.push({ file, events });
  }
  if (watched.length === 0) {
    throw new HealthRefusal(
      `no workflow under ${WORKFLOW_DIR} declares ${POLICY_BLOCKABLE_EVENTS.join(", ")} — this ` +
        "observer would report a vacuous OK; if the last such workflow was retired, retire this " +
        "observer in the same change",
    );
  }
  return watched;
}

/** The window is the calling workflow's value; a missing or nonsensical one is a
 * refusal, because a watcher that invents its own window would judge on a policy
 * nobody chose. */
export function readStaleAfterDays(value) {
  if (value === undefined || String(value).trim() === "") {
    throw new HealthRefusal(
      "STALE_AFTER_DAYS is not set — the staleness window is a policy value the calling " +
        "workflow states, not a default this script invents",
    );
  }
  const days = Number(value);
  if (!Number.isInteger(days) || days <= 0) {
    throw new HealthRefusal(`STALE_AFTER_DAYS is "${value}", not a positive whole number of days`);
  }
  return days;
}

function readTimestamp(value, where) {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) {
    throw new HealthRefusal(`${where} has an unreadable created_at (${value}) — cannot judge age`);
  }
  return at;
}

/** One workflow's verdict. `ok` is the run's exit status; `detail` is printed under
 * the headline, and carries the run id and the next step on every failure. */
function outcome(path, verdict, ok, headline, detail = []) {
  return { path, verdict, ok, headline, detail };
}

/**
 * Judge one watched workflow from the three facts the API supplies: its state, its
 * newest run, and its newest successful run. Pure — the fixture tests pin every
 * branch without a network.
 */
export function judgeWorkflow({ path, state, latestRun, lastSuccess, now, staleAfterDays }) {
  const windowDays = readStaleAfterDays(staleAfterDays);
  if (typeof state !== "string" || state.trim() === "") {
    throw new HealthRefusal(
      `${path}: the API reported no workflow state — a deliberate stop cannot be told from a ` +
        "rejected trigger, so this refuses to judge it",
    );
  }

  if (state !== ACTIVE_STATE) {
    return outcome(
      path,
      "disabled",
      true,
      `${state} — a deliberate stop, so its runs are not judged`,
    );
  }
  if (!latestRun) {
    return outcome(
      path,
      "never-run",
      true,
      "has never run — nothing to judge, and no window applies",
    );
  }
  const conclusion = latestRun.conclusion ?? latestRun.status ?? "unknown";
  const latest = `newest run ${latestRun.id} (${conclusion})`;
  if (latestRun.conclusion === STARTUP_FAILURE) {
    return outcome(
      path,
      "startup-failure",
      false,
      `newest run ${latestRun.id} concluded startup_failure — the trigger was rejected before any job existed`,
      [
        latestRun.html_url ? `run page: ${latestRun.html_url}` : "the run has no page url",
        "there is no job, no log and no check run: GitHub records the rejection on the run's " +
          "check suite, which this API cannot read, so the run page is the only place the reason exists",
        "next: reconcile the event this workflow declares with the repository's Actions event " +
          "policy (Settings -> Actions -> General), then dispatch the workflow and confirm a job appears",
      ],
    );
  }

  if (!lastSuccess) {
    return outcome(
      path,
      "ok",
      true,
      `${latest} is not a startup_failure; it has not succeeded yet, so the window does not apply`,
    );
  }

  const lastSuccessAt = readTimestamp(lastSuccess.created_at, `run ${lastSuccess.id}`);
  const ageMs = now - lastSuccessAt;
  if (ageMs > windowDays * DAY_MS) {
    const ageDays = Math.floor(ageMs / DAY_MS);
    return outcome(
      path,
      "stale",
      false,
      `last succeeded in run ${lastSuccess.id}, ${ageDays} day(s) ago — outside the ` +
        `${windowDays}-day window`,
      [
        lastSuccess.html_url
          ? `last success: ${lastSuccess.html_url}`
          : "the last success has no page url",
        `newest run: ${latestRun.id} (${conclusion})${latestRun.html_url ? `: ${latestRun.html_url}` : ""}`,
        "next: a workflow that succeeded before and has not since has lost the capability it " +
          "carries; check that its trigger still creates jobs and that its job still passes, and " +
          "if what triggers it has genuinely gone quiet, move the window in the calling workflow deliberately",
      ],
    );
  }

  const ageDays = Math.max(0, Math.floor(ageMs / DAY_MS));
  return outcome(
    path,
    "ok",
    true,
    `${latest} is not a startup_failure; last success ${lastSuccess.id} was ` +
      `${ageDays} day(s) ago, inside the ${windowDays}-day window`,
  );
}

/** One outcome as the lines a maintainer reads. */
export function formatOutcome(result) {
  return [
    `${result.ok ? "OK" : "FAIL"} — ${result.path}: ${result.headline}`,
    ...result.detail.map((line) => `    ${line}`),
  ].join("\n");
}

/**
 * Judge every watched workflow through `client`, which supplies `state(file)`,
 * `latestRun(file)` and `latestSuccess(file)`. A workflow that never ran has no
 * success to ask for, so that request is skipped.
 */
export async function verify({ watched, client, now = Date.now(), staleAfterDays }) {
  const outcomes = [];
  for (const workflow of watched) {
    const state = await client.state(workflow.file);
    const latestRun = await client.latestRun(workflow.file);
    const lastSuccess = latestRun ? await client.latestSuccess(workflow.file) : null;
    outcomes.push(
      judgeWorkflow({ path: workflow.file, state, latestRun, lastSuccess, now, staleAfterDays }),
    );
  }
  return { outcomes, failures: outcomes.filter((result) => !result.ok) };
}

/**
 * The REST adapter. It asks for the workflow list (state), the newest run and the
 * newest successful run directly, so the staleness check never has to reason about
 * whether a page of runs reaches back past the window. Any transport, status or
 * body failure refuses; see the header.
 */
export function createActionsClient({
  repository,
  token,
  apiUrl = "https://api.github.com",
  fetchImpl = fetch,
}) {
  const base = `${String(apiUrl).replace(/\/+$/, "")}/repos/${repository}/actions`;
  let listed;

  const read = async (url) => {
    let response;
    try {
      response = await fetchImpl(url, {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
          "x-github-api-version": "2022-11-28",
        },
      });
    } catch (error) {
      throw new HealthRefusal(
        `cannot reach ${url}: ${error.message} — a failed read is not a healthy workflow, so this ` +
          "fails instead of passing",
      );
    }
    if (!response.ok) {
      const body = await response.text().catch(() => "");
      throw new HealthRefusal(
        `${url} returned ${response.status}${body ? `: ${body.slice(0, 300)}` : ""} — a failed ` +
          "read is not a healthy workflow, so this fails instead of passing",
      );
    }
    try {
      return await response.json();
    } catch (error) {
      throw new HealthRefusal(`${url} returned a body that is not JSON: ${error.message}`);
    }
  };

  const workflowIndex = async () => {
    listed ??= (async () => {
      const body = await read(`${base}/workflows?per_page=100`);
      if (!Array.isArray(body.workflows)) {
        throw new HealthRefusal(
          `${base}/workflows returned no workflows array — cannot read state`,
        );
      }
      return new Map(body.workflows.map((workflow) => [workflow.path, workflow]));
    })();
    return listed;
  };

  const runs = async (file, query) => {
    const url = `${base}/workflows/${file.split("/").pop()}/runs?${query}`;
    const body = await read(url);
    if (!Array.isArray(body.workflow_runs)) {
      throw new HealthRefusal(`${url} returned no workflow_runs array — cannot read the runs`);
    }
    return body.workflow_runs;
  };

  return {
    async state(file) {
      const entry = (await workflowIndex()).get(file);
      if (!entry) {
        throw new HealthRefusal(
          `GitHub does not list ${file} among this repository's workflows, so its state is ` +
            "unreadable — a workflow outside the API cannot be judged",
        );
      }
      return entry.state;
    },
    async latestRun(file) {
      return (await runs(file, "per_page=1"))[0] ?? null;
    },
    async latestSuccess(file) {
      return (await runs(file, "status=success&per_page=1"))[0] ?? null;
    },
  };
}

async function main() {
  const repository = process.env.GITHUB_REPOSITORY?.trim();
  if (!repository) {
    throw new HealthRefusal(
      "GITHUB_REPOSITORY is not set — this script needs the repository whose workflows it reads",
    );
  }
  const token = (process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN)?.trim();
  if (!token) {
    throw new HealthRefusal(
      "no token in GH_TOKEN or GITHUB_TOKEN — the API refuses an anonymous read, and a watcher " +
        "that cannot read must not report healthy",
    );
  }
  const staleAfterDays = readStaleAfterDays(process.env.STALE_AFTER_DAYS);
  const watched = watchedWorkflows(REPO_ROOT);
  const client = createActionsClient({
    repository,
    token,
    apiUrl: process.env.GITHUB_API_URL,
  });

  const { outcomes, failures } = await verify({ watched, client, staleAfterDays });
  for (const result of outcomes) {
    if (result.ok) console.log(formatOutcome(result));
    else console.error(formatOutcome(result));
  }
  if (failures.length > 0) {
    console.error(
      `workflow-health: ${failures.length} of ${outcomes.length} watched workflow(s) is not ` +
        "healthy — the capability it carries may already be gone.",
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    `workflow-health: ${outcomes.length} watched workflow(s) healthy (${watched
      .map((workflow) => workflow.file)
      .join(", ")}).`,
  );
}

// Run only when invoked as a script, not when imported by tests.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    if (error instanceof HealthRefusal) {
      console.error(`workflow-health: ${error.message}`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  });
}
