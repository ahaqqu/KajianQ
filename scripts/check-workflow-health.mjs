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
 *   - the workflow's state is one GitHub applies without an operator —
 *     `disabled_inactivity` (switched off after a period without runs) or `deleted`
 *     (the file no longer exists). The capability is gone either way, and an
 *     automatic disable reading as a decision is exactly the quiet death this
 *     observer exists for;
 *   - the workflow has succeeded before but its most recent success is older than
 *     the window declared for that workflow in `STALE_AFTER_DAYS`, one entry per
 *     watched workflow, so no workflow is judged by another's cadence.
 *
 * WHAT IS DELIBERATELY QUIET
 *   - a workflow that has never run: there is nothing to judge and a new one is
 *     not broken;
 *   - a workflow whose state is `disabled_manually`: that one records an operator
 *     decision, and an alert that fires on the intended state gets muted;
 *   - a `startup_failure` that is no longer the newest run: a later run means the
 *     trigger is being accepted again, so history must not alert forever about a
 *     condition already resolved.
 *
 * FAIL CLOSED
 *   An unreadable input fails the run instead of reporting health: an unparsable
 *   workflow, a workflow with no readable `on:` block, a workflow the API does not
 *   list, a non-2xx or non-JSON API response, a run element that is not an object
 *   carrying an id and a status or conclusion, a workflow state this observer cannot
 *   classify, a watched workflow with no stated window, a rejected
 *   `STALE_AFTER_DAYS` value, and a missing repository or token. A watcher that
 *   treats a failed read as a pass is the defect it exists to catch.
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
 * `GH_TOKEN` (or `GITHUB_TOKEN`), `STALE_AFTER_DAYS` as one `<workflow path>=<days>`
 * entry per watched workflow, and optionally `GITHUB_API_URL`. It reads the
 * checked-out workflows and writes nothing.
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
const MANUAL_STOP_STATE = "disabled_manually";
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The states GitHub applies to a workflow without an operator asking, with the
 * meaning a maintainer needs. They fail the run: the capability is gone whether or
 * not anyone chose it, and `disabled_inactivity` is the quiet death this observer
 * exists for.
 */
const GITHUB_APPLIED_STATES = new Map([
  [
    "disabled_inactivity",
    {
      verdict: "disabled-inactivity",
      meaning:
        "GitHub switches a workflow off after a period with no runs, so this one stopped " +
        "without an operator deciding to stop it",
      next:
        "re-enable the workflow in Actions and give its trigger a reason to run; if the " +
        "capability is no longer wanted, retire the workflow rather than letting the alert speak for it",
    },
  ],
  [
    "deleted",
    {
      verdict: "deleted",
      meaning: "the workflow file no longer exists, so the capability it carried is gone",
      next:
        "restore the workflow file if the capability is still wanted, then enable it in Actions; " +
        "if it was retired, keep it retired and remove the trigger that put it in the watched set",
    },
  ],
]);

/**
 * The verdicts a healthy run may report. `ok` is derived from this set, so a verdict
 * added later fails the run until it is named here, never the other way round.
 */
const HEALTHY_VERDICTS = new Set(["ok", "never-run", "disabled"]);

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

/** A positive whole number of days, or a refusal. */
function parseWindowDays(value, where) {
  const days = Number(value);
  if (!Number.isInteger(days) || days <= 0) {
    throw new HealthRefusal(`${where} is "${value}", not a positive whole number of days`);
  }
  return days;
}

/**
 * The staleness window each watched workflow is judged by, from
 * `<workflow path>=<days>` entries separated by newlines or commas. One entry per
 * watched workflow is the point: a workflow judged by another's cadence fires on its
 * normal case, so a watched workflow with no entry is a refusal, not a default.
 */
export function readStaleWindows(value) {
  if (value === undefined || String(value).trim() === "") {
    throw new HealthRefusal(
      "STALE_AFTER_DAYS is not set — each watched workflow's staleness window is a policy " +
        "value the calling workflow states, not a default this script invents",
    );
  }
  const windows = new Map();
  for (const entry of String(value)
    .split(/[\n,]+/)
    .map((part) => part.trim())
    .filter(Boolean)) {
    const separator = entry.indexOf("=");
    if (separator <= 0 || separator === entry.length - 1) {
      throw new HealthRefusal(
        `STALE_AFTER_DAYS entry "${entry}" is not <workflow path>=<days> — the window is ` +
          "stated per watched workflow, so this cannot read which workflow it belongs to",
      );
    }
    const path = entry.slice(0, separator).trim();
    const days = parseWindowDays(entry.slice(separator + 1).trim(), `STALE_AFTER_DAYS for ${path}`);
    if (windows.has(path)) {
      throw new HealthRefusal(
        `STALE_AFTER_DAYS states ${path} more than once — one window per watched workflow`,
      );
    }
    windows.set(path, days);
  }
  return windows;
}

/** The declared window for one watched workflow, or a refusal naming it: no watched
 * workflow may inherit another's cadence. */
export function windowDaysFor(path, windows) {
  const days = windows.get(path);
  if (days === undefined) {
    throw new HealthRefusal(
      `${path} has no staleness window in STALE_AFTER_DAYS — a workflow judged by another's ` +
        `cadence would fire on its own normal case, so add \`${path}=<days>\` where the ` +
        "calling workflow states it",
    );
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

/** One workflow's verdict. `ok` is derived from the verdict through one allowlist, so
 * a verdict cannot be recorded as healthy by forgetting to say otherwise; `detail` is
 * printed under the headline, and carries the run id and the next step on every
 * failure. */
function outcome(path, verdict, headline, detail = []) {
  return { path, verdict, ok: HEALTHY_VERDICTS.has(verdict), headline, detail };
}

/**
 * Judge one watched workflow from the three facts the API supplies: its state, its
 * newest run, and its newest successful run. Pure — the fixture tests pin every
 * branch without a network.
 */
export function judgeWorkflow({ path, state, latestRun, lastSuccess, now, staleAfterDays }) {
  const windowDays = parseWindowDays(staleAfterDays, `${path}: the staleness window`);
  if (typeof state !== "string" || state.trim() === "") {
    throw new HealthRefusal(
      `${path}: the API reported no workflow state — a deliberate stop cannot be told from a ` +
        "rejected trigger, so this refuses to judge it",
    );
  }

  if (state === MANUAL_STOP_STATE) {
    return outcome(
      path,
      "disabled",
      "disabled_manually — an operator stopped it, so its runs are not judged",
    );
  }
  const applied = GITHUB_APPLIED_STATES.get(state);
  if (applied) {
    return outcome(path, applied.verdict, `${state} — ${applied.meaning}`, [
      `next: ${applied.next}`,
    ]);
  }
  if (state !== ACTIVE_STATE) {
    throw new HealthRefusal(
      `${path}: the API reported workflow state "${state}", which this observer cannot classify — ` +
        "reading an unrecognised state as healthy would be the silence this watcher exists to " +
        "break, so this refuses instead",
    );
  }
  if (!latestRun) {
    return outcome(path, "never-run", "has never run — nothing to judge, and no window applies");
  }
  const conclusion = latestRun.conclusion ?? latestRun.status ?? "unknown";
  const latest = `newest run ${latestRun.id} (${conclusion})`;
  if (latestRun.conclusion === STARTUP_FAILURE) {
    return outcome(
      path,
      "startup-failure",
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
    `${latest} is not a startup_failure; last success ${lastSuccess.id} was ` +
      `${ageDays} day(s) ago, inside the ${windowDays}-day window`,
  );
}

/**
 * A run this observer can judge: an object with a positive integer id and at least
 * one of `status` / `conclusion` as a non-empty string. Anything else is a failed
 * read, not a workflow that never ran, so it refuses with the element and what was
 * unreadable named.
 */
function assertReadableRun(run, index, url) {
  const problems = [];
  if (run === null || typeof run !== "object" || Array.isArray(run)) {
    const shape =
      run === null ? "is null" : Array.isArray(run) ? "is a list" : `is a ${typeof run}`;
    problems.push(shape);
  } else {
    if (!Number.isInteger(run.id) || run.id <= 0) problems.push("has no positive integer id");
    const named = ["status", "conclusion"].filter(
      (field) => typeof run[field] === "string" && run[field].trim() !== "",
    );
    if (named.length === 0) {
      problems.push("has neither a non-empty status nor a non-empty conclusion");
    }
  }
  if (problems.length > 0) {
    throw new HealthRefusal(
      `${url} returned workflow_runs[${index}] that ${problems.join(" and ")} — a run this ` +
        "observer cannot read cannot be judged, so this fails instead of reading as health",
    );
  }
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
 * success to ask for, so that request is skipped. Each workflow is judged by its own
 * declared window; one without an entry refuses before any request is made for it.
 */
export async function verify({ watched, client, now = Date.now(), windows }) {
  const outcomes = [];
  for (const workflow of watched) {
    const staleAfterDays = windowDaysFor(workflow.file, windows);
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
    body.workflow_runs.forEach((run, index) => assertReadableRun(run, index, url));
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
  const watched = watchedWorkflows(REPO_ROOT);
  const windows = readStaleWindows(process.env.STALE_AFTER_DAYS);
  const client = createActionsClient({
    repository,
    token,
    apiUrl: process.env.GITHUB_API_URL,
  });

  const { outcomes, failures } = await verify({ watched, client, windows });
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
