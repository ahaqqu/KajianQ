import { afterEach, describe, expect, it } from "vite-plus/test";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  HealthRefusal,
  POLICY_BLOCKABLE_EVENTS,
  REPO_ROOT,
  createActionsClient,
  formatOutcome,
  judgeWorkflow,
  parseEvents,
  readStaleWindows,
  verify,
  watchedWorkflows,
  windowDaysFor,
} from "../../scripts/check-workflow-health.mjs";

/**
 * The observer for a workflow whose trigger stopped being accepted.
 *
 * A watcher that cannot fail is the defect it exists to catch, so every verdict is
 * pinned against a fixture that models one real state, and the failure text itself
 * is asserted — a red run whose reader cannot act on it is a mute.
 *
 * The fixtures are data, not mocks of the logic: each one holds the three facts the
 * observer consumes (state, newest run, newest success) and the clock the verdict
 * is judged against. The HTTP adapter below the judgement is exercised separately,
 * through the CLI against a local server that serves those same fixtures, so the
 * request path, the parsing, the exit code and the message are all real — what is
 * stubbed is GitHub itself, never the logic.
 */
const SCRIPT = resolve(REPO_ROOT, "scripts/check-workflow-health.mjs");
const SCRIPT_URL = pathToFileURL(SCRIPT).href;
const FIXTURE_DIR = resolve(REPO_ROOT, "tests/scripts/fixtures/workflow-health");
const WATCHED_FILE = ".github/workflows/dependabot-auto-merge.yml";
const HEALTH_WORKFLOW = ".github/workflows/workflow-health.yml";
const FIXTURE_NAMES = [
  "startup-failure",
  "healthy",
  "never-run",
  "disabled",
  "disabled-inactivity",
  "deleted",
  "stale",
  "skipped-after-rejections",
];
const fixtures = Object.fromEntries(
  FIXTURE_NAMES.map((name) => [
    name,
    JSON.parse(readFileSync(join(FIXTURE_DIR, `${name}.json`), "utf8")),
  ]),
);
const tempDirs = [];

/** Bun is the only YAML parser here; the unit runner has none, so the real files are
 * read through the runtime that executes the script. The watched set drives the stub
 * below, so a newly watched workflow needs no fixture edit. */
const probe = execFileSync(
  "bun",
  [
    "-e",
    `
    import { readFileSync } from "node:fs";
    const { REPO_ROOT, parseEvents, watchedWorkflows } = await import(${JSON.stringify(SCRIPT_URL)});
    const health = ${JSON.stringify(HEALTH_WORKFLOW)};
    console.log(JSON.stringify({
      watched: watchedWorkflows(REPO_ROOT),
      triggers: parseEvents(readFileSync(REPO_ROOT + "/" + health, "utf8"), health),
    }));
    `,
  ],
  { cwd: REPO_ROOT, encoding: "utf8" },
);
const parsed = JSON.parse(probe);
const WATCHED_FILES = parsed.watched.map((workflow) => workflow.file);

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop(), { recursive: true, force: true });
});

/** The three facts of a fixture, behind the same interface the REST adapter has. */
function clientFromFixture(fixture) {
  const byFile = new Map(fixture.workflows.map((workflow) => [workflow.file, workflow]));
  const entry = (file) => {
    const workflow = byFile.get(file);
    if (!workflow) throw new Error(`fixture has no workflow ${file}`);
    return workflow;
  };
  return {
    async state(file) {
      return entry(file).state;
    },
    async latestRun(file) {
      return entry(file).latestRun;
    },
    async latestSuccess(file) {
      return entry(file).lastSuccess;
    },
  };
}

function judgeFixture(fixture) {
  return verify({
    watched: fixture.workflows.map(({ file, events }) => ({ file, events })),
    client: clientFromFixture(fixture),
    now: Date.parse(fixture.now),
    windows: new Map(
      fixture.workflows.map((workflow) => [
        workflow.file,
        workflow.staleAfterDays ?? fixture.staleAfterDays,
      ]),
    ),
  });
}

/** A temporary checkout whose workflows are JSON documents read by an injected parser. */
function workflowTree(files) {
  const root = mkdtempSync(join(tmpdir(), "workflow-health-"));
  tempDirs.push(root);
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(join(root, ".github", "workflows"), { recursive: true });
    writeFileSync(join(root, ".github", "workflows", name), body);
  }
  return root;
}

const jsonParser = (text) => JSON.parse(text);

/** One API response set built from a fixture, with its timestamps rebased onto the
 * current clock so a fixture written on one date keeps the same age on any date. The
 * workflow list comes from the watched set the tree derives, never from the fixture:
 * a watched workflow a fixture does not model is served as active and never-run, so
 * adding one does not fail these tests with a GitHub-blaming 404. */
function fixtureApi(
  fixture,
  { failRuns = false, rawBody = null, unlisted = false, malformedRuns = null } = {},
) {
  const byFile = new Map(fixture.workflows.map((workflow) => [workflow.file, workflow]));
  const workflowFor = (file) =>
    byFile.get(file) ?? { file, events: [], state: "active", latestRun: null, lastSuccess: null };
  const offset = Date.now() - Date.parse(fixture.now);
  const rebase = (run) => {
    if (!run || typeof run !== "object") return run;
    const at = Date.parse(run.created_at);
    return Number.isFinite(at) ? { ...run, created_at: new Date(at + offset).toISOString() } : run;
  };
  return (request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const parts = url.pathname.split("/").filter(Boolean);
    const send = (status, body) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const sendRaw = (status, body, contentType = "text/html") => {
      response.writeHead(status, { "content-type": contentType });
      response.end(body);
    };
    if (parts.length === 5 && parts[3] === "actions" && parts[4] === "workflows") {
      if (rawBody !== null) return sendRaw(200, rawBody);
      const files = unlisted
        ? WATCHED_FILES.filter((file) => file !== WATCHED_FILE)
        : WATCHED_FILES;
      return send(200, {
        total_count: files.length,
        workflows: files.map((file, index) => ({
          id: index + 1,
          path: file,
          state: workflowFor(file).state,
        })),
      });
    }
    if (parts.length === 7 && parts[6] === "runs") {
      if (failRuns) return send(500, { message: "injected failure" });
      if (rawBody !== null) return sendRaw(200, rawBody);
      if (malformedRuns === "null") return send(200, { workflow_runs: [null] });
      if (malformedRuns === "empty-object") return send(200, { workflow_runs: [{}] });
      const file = WATCHED_FILES.find((candidate) => candidate.split("/").pop() === parts[5]);
      if (!file) return send(404, { message: "Not Found" });
      const workflow = workflowFor(file);
      const successOnly = url.searchParams.get("status") === "success";
      const run = rebase(successOnly ? workflow.lastSuccess : workflow.latestRun);
      return send(200, { total_count: run ? 1 : 0, workflow_runs: run ? [run] : [] });
    }
    send(404, { message: `unexpected path ${url.pathname}` });
  };
}

/** The window declaration the CLI reads, built from the same derived watched set so
 * each fixture only models the state and cadence its test asserts. */
function windowsSpec(fixture) {
  return WATCHED_FILES.map((file) => {
    const workflow = fixture.workflows.find((candidate) => candidate.file === file);
    return `${file}=${workflow?.staleAfterDays ?? fixture.staleAfterDays}`;
  }).join("\n");
}

async function withApiServer(handler, run) {
  const server = createServer(handler);
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((closed) => server.close(closed));
  }
}

/** A port nothing is listening on, so the connection is refused rather than slow. */
async function closedPortUrl() {
  const server = createServer(() => {});
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address();
  await new Promise((closed) => server.close(closed));
  return `http://127.0.0.1:${port}`;
}

/** The real CLI in a child process: argument-free, driven by the environment the
 * workflow sets. `bun` is the runtime the script shebangs and CI installs. */
function runCli(fixture, apiUrl, env = {}) {
  return new Promise((done) => {
    const child = spawn("bun", [SCRIPT], {
      env: {
        ...process.env,
        GITHUB_REPOSITORY: "ahaqqu/KajianQ",
        GITHUB_API_URL: apiUrl,
        GH_TOKEN: "fixture-token",
        STALE_AFTER_DAYS: windowsSpec(fixture),
        ...env,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (status) => done({ status, stdout, stderr }));
  });
}

describe("every fixture produces its intended verdict", () => {
  const cases = [
    ["startup-failure", "startup-failure", false],
    ["healthy", "ok", true],
    ["never-run", "never-run", true],
    ["disabled", "disabled", true],
    ["disabled-inactivity", "disabled-inactivity", false],
    ["deleted", "deleted", false],
    ["stale", "stale", false],
    ["skipped-after-rejections", "ok", true],
  ];

  it.each(cases)("%s → %s", async (name, verdict, ok) => {
    const { outcomes, failures } = await judgeFixture(fixtures[name]);
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0].verdict).toBe(verdict);
    expect(outcomes[0].ok).toBe(ok);
    expect(failures).toHaveLength(ok ? 0 : 1);
  });

  it("keeps a never-run workflow and a deliberately disabled one out of the failure list", async () => {
    for (const name of ["never-run", "disabled"]) {
      const { outcomes, failures } = await judgeFixture(fixtures[name]);
      expect(failures, name).toEqual([]);
      expect(formatOutcome(outcomes[0]), name).toMatch(/^OK — /);
      expect(formatOutcome(outcomes[0]), name).not.toContain("next:");
    }
  });

  it("lets a deliberate state supersede a rejection", async () => {
    // The fixture's newest run IS a startup_failure; only the state differs from the
    // failing one, so an operator's own stop is what keeps it quiet.
    const { outcomes } = await judgeFixture(fixtures.disabled);
    expect(outcomes[0].verdict).toBe("disabled");
    expect(outcomes[0].headline).toContain("disabled_manually");
    expect(outcomes[0].headline).toContain("operator");
  });

  it.each([
    ["disabled-inactivity", "disabled_inactivity", /GitHub switches a workflow off/],
    ["deleted", "deleted", /no longer exists/],
  ])(
    "fails and names %s as a state GitHub applied, not a deliberate stop",
    async (name, state, meaning) => {
      const { outcomes, failures } = await judgeFixture(fixtures[name]);
      const text = formatOutcome(outcomes[0]);
      expect(outcomes[0].ok).toBe(false);
      expect(text).toMatch(/^FAIL — /);
      expect(text).toContain(state);
      expect(text).toMatch(meaning);
      expect(text).toContain("next:");
      expect(text).not.toContain("deliberate");
      expect(failures).toHaveLength(1);
    },
  );
});

describe("only the newest run decides, so resolved history stays quiet", () => {
  it("does not alert on a rejection a later run has superseded", async () => {
    const accepted = fixtures["skipped-after-rejections"];
    const rejected = fixtures["startup-failure"];
    // Same workflow, same successful run, same clock and window: the newest run is
    // the only difference between the two, so this pair pins what the verdict keys on.
    expect(accepted.workflows[0].lastSuccess).toEqual(rejected.workflows[0].lastSuccess);
    expect(accepted.now).toBe(rejected.now);
    expect(accepted.staleAfterDays).toBe(rejected.staleAfterDays);
    expect((await judgeFixture(accepted)).failures).toEqual([]);
    expect((await judgeFixture(rejected)).failures).toHaveLength(1);
  });
});

describe("the failure a maintainer reads", () => {
  it("names the workflow, the run id, its page and the next step on a rejection", async () => {
    const { outcomes } = await judgeFixture(fixtures["startup-failure"]);
    const text = formatOutcome(outcomes[0]);
    expect(text).toMatch(/^FAIL — \.github\/workflows\/dependabot-auto-merge\.yml: /);
    expect(text).toContain("run 48970662304");
    expect(text).toContain("startup_failure");
    expect(text).toContain("https://github.com/ahaqqu/KajianQ/actions/runs/48970662304");
    expect(text).toContain("no job, no log and no check run");
    expect(text).toContain("next: reconcile the event this workflow declares");
    expect(text).toContain("Settings -> Actions -> General");
  });

  it("names the last success, its age and the window on a stale workflow", async () => {
    const { outcomes } = await judgeFixture(fixtures.stale);
    const text = formatOutcome(outcomes[0]);
    expect(text).toMatch(/^FAIL — \.github\/workflows\/dependabot-auto-merge\.yml: /);
    expect(text).toContain("last succeeded in run 46264661017");
    expect(text).toContain("outside the 30-day window");
    expect(text).toContain("newest run: 48960000001 (skipped)");
    expect(text).toContain("next:");
  });

  it("reports the healthy case as the heartbeat that the observer ran", async () => {
    const { outcomes } = await judgeFixture(fixtures.healthy);
    const text = formatOutcome(outcomes[0]);
    expect(text).toMatch(/^OK — /);
    expect(text).toContain("last success 48970997367");
    expect(text).toContain("inside the 30-day window");
  });
});

describe("each watched workflow is judged by a window of its own", () => {
  const MONTHLY = ".github/workflows/monthly.yml";

  it("reads one <workflow path>=<days> entry per watched workflow", () => {
    const windows = readStaleWindows([`${WATCHED_FILE}=30`, `${MONTHLY}=60`].join("\n"));
    expect(windows.get(WATCHED_FILE)).toBe(30);
    expect(windows.get(MONTHLY)).toBe(60);
  });

  it("refuses a missing declaration", () => {
    expect(() => readStaleWindows(undefined)).toThrow(/STALE_AFTER_DAYS is not set/);
    expect(() => readStaleWindows("  ")).toThrow(/STALE_AFTER_DAYS is not set/);
  });

  it.each([
    "30",
    "=30",
    `${WATCHED_FILE}=`,
    `${WATCHED_FILE}=0`,
    `${WATCHED_FILE}=1.5`,
    `${WATCHED_FILE}=thirty`,
  ])("refuses the entry %j", (entry) => {
    expect(() => readStaleWindows(entry)).toThrow(/STALE_AFTER_DAYS/);
  });

  it("refuses two windows for one workflow", () => {
    expect(() => readStaleWindows(`${WATCHED_FILE}=30\n${WATCHED_FILE}=60`)).toThrow(
      /more than once/,
    );
  });

  it("refuses a watched workflow with no stated window, naming it", () => {
    const windows = readStaleWindows(".github/workflows/other.yml=30");
    expect(() => windowDaysFor(WATCHED_FILE, windows)).toThrow(
      `${WATCHED_FILE} has no staleness window`,
    );
  });

  it("judges a monthly workflow by its own window, not a weekly one's", async () => {
    const now = Date.parse("2026-12-12T00:00:00Z");
    const DAY = 24 * 60 * 60 * 1000;
    const lastSuccess = { id: 2, created_at: new Date(now - 45 * DAY).toISOString() };
    const client = {
      async state() {
        return "active";
      },
      async latestRun() {
        return { id: 1, conclusion: "skipped" };
      },
      async latestSuccess() {
        return lastSuccess;
      },
    };
    const { outcomes } = await verify({
      watched: [
        { file: WATCHED_FILE, events: ["pull_request_target"] },
        { file: MONTHLY, events: ["pull_request_target"] },
      ],
      client,
      now,
      windows: new Map([
        [WATCHED_FILE, 30],
        [MONTHLY, 60],
      ]),
    });
    expect(outcomes.map((result) => result.verdict)).toEqual(["stale", "ok"]);
  });

  it("counts a success exactly at the window edge as inside it", () => {
    const verdict = judgeWorkflow({
      path: WATCHED_FILE,
      state: "active",
      latestRun: { id: 1, conclusion: "skipped" },
      lastSuccess: { id: 2, created_at: "2026-11-12T00:00:00Z" },
      now: Date.parse("2026-12-12T00:00:00Z"),
      staleAfterDays: 30,
    });
    expect(verdict.verdict).toBe("ok");
  });
});

describe("an unreadable fact is a refusal, not a verdict", () => {
  it("refuses a last success whose timestamp cannot be read", () => {
    expect(() =>
      judgeWorkflow({
        path: WATCHED_FILE,
        state: "active",
        latestRun: { id: 1, conclusion: "skipped" },
        lastSuccess: { id: 2, created_at: "not a date" },
        now: Date.parse("2026-12-12T00:00:00Z"),
        staleAfterDays: 30,
      }),
    ).toThrow(/unreadable created_at/);
  });

  it("refuses a workflow whose state the API did not report", () => {
    expect(() =>
      judgeWorkflow({
        path: WATCHED_FILE,
        state: undefined,
        latestRun: null,
        lastSuccess: null,
        now: Date.parse("2026-12-12T00:00:00Z"),
        staleAfterDays: 30,
      }),
    ).toThrow(/no workflow state/);
  });

  it("refuses a workflow state it does not know instead of reading it as health", () => {
    expect(() =>
      judgeWorkflow({
        path: WATCHED_FILE,
        state: "paused",
        latestRun: null,
        lastSuccess: null,
        now: Date.parse("2026-12-12T00:00:00Z"),
        staleAfterDays: 30,
      }),
    ).toThrow(/workflow state "paused".*cannot classify/);
  });
});

describe("the watched set is derived from triggers, not a file list", () => {
  it("watches a workflow that declares a policy-blockable event, and only those", () => {
    const root = workflowTree({
      "ci.yml": JSON.stringify({ on: { pull_request: {}, push: { branches: ["main"] } } }),
      "reusable.yml": JSON.stringify({ on: "workflow_call" }),
      "auto.yml": JSON.stringify({ on: { pull_request_target: { branches: ["main"] } } }),
    });
    expect(watchedWorkflows(root, jsonParser)).toEqual([
      { file: ".github/workflows/auto.yml", events: ["pull_request_target"] },
    ]);
  });

  it("reads the scalar and list forms of `on:`", () => {
    const root = workflowTree({
      "scalar.yml": JSON.stringify({ on: "pull_request_target" }),
      "list.yml": JSON.stringify({ on: ["push", "pull_request_target"] }),
    });
    expect(watchedWorkflows(root, jsonParser).map((workflow) => workflow.file)).toEqual([
      ".github/workflows/list.yml",
      ".github/workflows/scalar.yml",
    ]);
  });

  it("accepts a document keyed by YAML 1.1's boolean `on`", () => {
    expect(
      parseEvents(JSON.stringify({ true: { pull_request_target: {} } }), "fixture", jsonParser),
    ).toEqual(["pull_request_target"]);
  });

  it("refuses an unparsable workflow instead of skipping it", () => {
    const boom = () => {
      throw new Error("bad yaml");
    };
    expect(() => parseEvents("on: [", "fixture.yml", boom)).toThrow(
      /cannot parse fixture\.yml: bad yaml/,
    );
    expect(() =>
      parseEvents(JSON.stringify({ on: {} }), "fixture.yml", () => {
        throw new Error("bad yaml");
      }),
    ).toThrow(HealthRefusal);
  });

  it("refuses a workflow with no readable trigger block", () => {
    expect(() => parseEvents(JSON.stringify({ jobs: {} }), "fixture.yml", jsonParser)).toThrow(
      /no readable `on:` block/,
    );
  });

  it("refuses a workflow document that is not a mapping", () => {
    expect(() => parseEvents("[]", "fixture.yml", jsonParser)).toThrow(/is not a mapping/);
  });

  it("refuses an event list entry that is not an event name", () => {
    expect(() =>
      parseEvents(JSON.stringify({ on: ["push", 3] }), "fixture.yml", jsonParser),
    ).toThrow(/on\[1\] is not an event name/);
  });

  it("refuses to watch nothing rather than report a vacuous OK", () => {
    const root = workflowTree({ "ci.yml": JSON.stringify({ on: { push: {} } }) });
    expect(() => watchedWorkflows(root, jsonParser)).toThrow(/vacuous OK/);
  });

  it("refuses a checkout with no workflow directory", () => {
    const root = mkdtempSync(join(tmpdir(), "workflow-health-"));
    tempDirs.push(root);
    expect(() => watchedWorkflows(root, jsonParser)).toThrow(/no \.github\/workflows directory/);
  });
});

describe("the repository's own tree", () => {
  it("watches the workflow that declares pull_request_target, and nothing else", () => {
    expect(parsed.watched.map((workflow) => workflow.file)).toContain(WATCHED_FILE);
    for (const workflow of parsed.watched) {
      expect(workflow.events.length).toBeGreaterThan(0);
      for (const event of workflow.events) expect(POLICY_BLOCKABLE_EVENTS).toContain(event);
    }
  });

  it("is a schedule and a dispatch, never a pull-request check", () => {
    expect([...parsed.triggers].sort()).toEqual(["schedule", "workflow_dispatch"]);
  });

  it("states a window for every watched workflow, and runs the observer", () => {
    const text = readFileSync(join(REPO_ROOT, HEALTH_WORKFLOW), "utf8");
    for (const file of WATCHED_FILES) {
      expect(text, `state a staleness window for ${file}`).toContain(`${file}=`);
    }
    expect(text).toContain("bun scripts/check-workflow-health.mjs");
    expect(text).not.toMatch(/^\s{2}pull_request(_target)?:/m);
  });
});

describe("the CLI end to end, over HTTP, against fixtures", () => {
  it("exits non-zero and names the run when the newest run was rejected", async () => {
    const fixture = fixtures["startup-failure"];
    const run = await withApiServer(fixtureApi(fixture), (apiUrl) => runCli(fixture, apiUrl));
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(WATCHED_FILE);
    expect(run.stderr).toContain("48970662304");
    expect(run.stderr).toContain("startup_failure");
    expect(run.stderr).toContain("next:");
    expect(run.stderr).toContain(`1 of ${WATCHED_FILES.length} watched workflow(s) is not healthy`);
  });

  it("exits zero and leaves the heartbeat when the workflows are healthy", async () => {
    const fixture = fixtures.healthy;
    const run = await withApiServer(fixtureApi(fixture), (apiUrl) => runCli(fixture, apiUrl));
    expect(run.status).toBe(0);
    expect(run.stdout).toContain(`OK — ${WATCHED_FILE}`);
    expect(run.stdout).toContain(
      `workflow-health: ${WATCHED_FILES.length} watched workflow(s) healthy`,
    );
    expect(run.stderr).toBe("");
  });

  it("stays quiet and green for a workflow an operator stopped", async () => {
    const fixture = fixtures.disabled;
    const run = await withApiServer(fixtureApi(fixture), (apiUrl) => runCli(fixture, apiUrl));
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("disabled_manually");
    expect(run.stderr).toBe("");
  });

  it("exits non-zero when GitHub switched the workflow off for inactivity", async () => {
    const fixture = fixtures["disabled-inactivity"];
    const run = await withApiServer(fixtureApi(fixture), (apiUrl) => runCli(fixture, apiUrl));
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("disabled_inactivity");
    expect(run.stderr).toContain("GitHub switches a workflow off");
    expect(run.stderr).toContain("next:");
  });

  it("exits non-zero when the watched workflow was deleted", async () => {
    const fixture = fixtures.deleted;
    const run = await withApiServer(fixtureApi(fixture), (apiUrl) => runCli(fixture, apiUrl));
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("deleted");
    expect(run.stderr).toContain("no longer exists");
  });

  it("refuses a watched workflow with no stated window", async () => {
    const fixture = fixtures.healthy;
    const run = await runCli(fixture, "http://127.0.0.1:9", {
      STALE_AFTER_DAYS: ".github/workflows/some-other.yml=30",
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(`${WATCHED_FILE} has no staleness window`);
    expect(run.stdout).not.toContain("healthy");
  });

  it("exits non-zero when the last success has aged past the window", async () => {
    const fixture = fixtures.stale;
    const run = await withApiServer(fixtureApi(fixture), (apiUrl) => runCli(fixture, apiUrl));
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("outside the 30-day window");
    expect(run.stderr).toContain("46264661017");
  });

  it("fails closed when the API answer is an error", async () => {
    const fixture = fixtures.healthy;
    const run = await withApiServer(fixtureApi(fixture, { failRuns: true }), (apiUrl) =>
      runCli(fixture, apiUrl),
    );
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("returned 500");
    expect(run.stdout).not.toContain("healthy");
  });

  it("fails closed when a 200 body is not JSON", async () => {
    const fixture = fixtures.healthy;
    const run = await withApiServer(
      fixtureApi(fixture, { rawBody: "<!doctype html><p>not a run list</p>" }),
      (apiUrl) => runCli(fixture, apiUrl),
    );
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("returned a body that is not JSON");
    expect(run.stdout).not.toContain("healthy");
  });

  it("fails closed when the API does not list the watched workflow", async () => {
    const fixture = fixtures.healthy;
    const run = await withApiServer(fixtureApi(fixture, { unlisted: true }), (apiUrl) =>
      runCli(fixture, apiUrl),
    );
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain(`GitHub does not list ${WATCHED_FILE}`);
    expect(run.stdout).not.toContain("healthy");
  });

  it("fails closed when the workflow list has no workflows array", async () => {
    const fixture = fixtures.healthy;
    const run = await withApiServer(
      fixtureApi(fixture, { rawBody: JSON.stringify({ message: "no workflows here" }) }),
      (apiUrl) => runCli(fixture, apiUrl),
    );
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("returned no workflows array");
    expect(run.stdout).not.toContain("healthy");
  });

  it("fails closed when the API cannot be reached", async () => {
    const fixture = fixtures.healthy;
    const run = await runCli(fixture, await closedPortUrl());
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("cannot reach");
    expect(run.stdout).not.toContain("healthy");
  });

  it("fails closed when a run element cannot be read", async () => {
    const fixture = fixtures.healthy;
    const run = await withApiServer(fixtureApi(fixture, { malformedRuns: "null" }), (apiUrl) =>
      runCli(fixture, apiUrl),
    );
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("workflow_runs[0] that is null");
    expect(run.stdout).not.toContain("healthy");
  });

  it("refuses to run without the inputs it needs to judge", async () => {
    const fixture = fixtures.healthy;
    const noToken = await runCli(fixture, "http://127.0.0.1:9", {
      GH_TOKEN: "",
      GITHUB_TOKEN: "",
    });
    expect(noToken.status).not.toBe(0);
    expect(noToken.stderr).toContain("no token in GH_TOKEN or GITHUB_TOKEN");

    const noWindow = await runCli(fixture, "http://127.0.0.1:9", { STALE_AFTER_DAYS: "" });
    expect(noWindow.status).not.toBe(0);
    expect(noWindow.stderr).toContain("STALE_AFTER_DAYS is not set");

    const noRepo = await runCli(fixture, "http://127.0.0.1:9", { GITHUB_REPOSITORY: "" });
    expect(noRepo.status).not.toBe(0);
    expect(noRepo.stderr).toContain("GITHUB_REPOSITORY is not set");
  });
});

describe("the actions adapter refuses a run element it cannot read", () => {
  const clientFor = (workflowRuns) =>
    createActionsClient({
      repository: "ahaqqu/KajianQ",
      token: "fixture-token",
      apiUrl: "https://api.example.test",
      fetchImpl: async (url) => ({
        ok: true,
        status: 200,
        json: async () =>
          String(url).includes("/workflows?")
            ? { workflows: [{ path: WATCHED_FILE, state: "active" }] }
            : { workflow_runs: workflowRuns },
      }),
    });

  it.each([
    ["a null element", [null], /workflow_runs\[0\] that is null/],
    ["an empty object", [{}], /workflow_runs\[0\] that has no positive integer id/],
    [
      "a run with neither status nor conclusion",
      [{ id: 7 }],
      /has neither a non-empty status nor a non-empty conclusion/,
    ],
  ])("refuses %s", async (_label, workflowRuns, message) => {
    await expect(clientFor(workflowRuns).latestRun(WATCHED_FILE)).rejects.toThrow(message);
  });

  it("keeps an empty run array meaning the workflow never ran", async () => {
    await expect(clientFor([]).latestRun(WATCHED_FILE)).resolves.toBeNull();
  });
});
