import { createLogger } from "@app/infra";
import type { Hono } from "hono";
import type { ApiEnv, AppBindings } from "../env";
import { createDiskAssetFetcher } from "./assets";
import { postureProviders, reportProviderPosture } from "./provider-posture";
export { reportProviderPosture };

/**
 * The Bun serving entry: bind the Hono app to a TCP socket behind the reverse
 * proxy. Configuration is read ONCE here at the composition root; business logic
 * never touches `env.*`.
 */

/** Copy every present (non-empty) key onto the bindings. Keys are copied rather
 * than listed so a new provider key needs no edit here; an absent key stays
 * absent — the wiring's "feature disabled" posture. */
function present(env: Record<string, string | undefined>, keys: readonly string[]) {
  const out: Record<string, string> = {};
  for (const key of keys) {
    const value = env[key];
    if (value !== undefined && value !== "") out[key] = value;
  }
  return out;
}

const PASSTHROUGH_KEYS = [
  "APP_ENV",
  "DATABASE_URL",
  "ALLOWED_ORIGINS",
  "SENTRY_DSN",
  // The chat and decision vendors' key: every Ollama Cloud role resolves through it,
  // on both the chat wire and the typed System One wire. Dropped here, those roles
  // report it missing at boot and fail with a typed error — never a silent fallback.
  "OLLAMA_API_KEY",
  // The embedder's key, for the direct Google row that serves the corpus's own model.
  // Dropped here, retrieval cannot embed a sub-query and every answer fails; the
  // posture report names the variable at boot, never silence.
  "GOOGLE_EMBEDDING_API_KEY",
  // The aggregator's key, for the OpenRouter rows an operator may switch a role to.
  // Optional by design: absent, those rows report the key missing and are not usable,
  // while the catalog defaults keep serving on the two rows above.
  "OPENROUTER_API_KEY",
  // Optional config (absent = the domain default) that must ride this filtered
  // view or the knob is dead in serving.
  "SCOPE_EXPANSION_CAP",
  // Same contract as the scope cap, for the two neighbourhood knobs, the
  // citation-label lookup's budget, the caller-priority bound, and the per-chain
  // evidence read's child/row budgets. A dropped chain budget silently runs the
  // defaults: the read still happens, but not for the children or rows the
  // operator configured.
  "NEIGHBOUR_EXPANSION_RADIUS",
  "NEIGHBOUR_EXPANSION_CAP",
  "LABEL_LOOKUP_CAP",
  "CALLER_PRIORITY_K",
  "CHAIN_EVIDENCE_CHILD_CAP",
  "CHAIN_EVIDENCE_CHAIN_CAP",
] as const;

/** The filtered env view requests receive: every present (non-empty) `PASSTHROUGH_KEYS`
 * entry, nothing else. Built ONCE per boot and shared by the request bindings and the
 * posture report, so the report cannot drift from what serving wires. */
function chatEnvFrom(env: Record<string, string | undefined>): Record<string, string> {
  return present(env, PASSTHROUGH_KEYS);
}

/** The admin surface's own keys, kept OUT of the chat env view above: the admin
 * credential is not a chat binding, and the provider wiring must never see it. An
 * absent credential keeps the admin surface disabled, never a boot failure. */
const ADMIN_KEYS = ["ADMIN_PASSWORD"] as const;

function adminEnvFrom(env: Record<string, string | undefined>): Record<string, string> {
  return present(env, ADMIN_KEYS);
}

/** Build the bindings from that one filtered view; `KAJIANQ_WEB_ROOT` is read
 * from the raw env, since it configures the asset handler and is not a chat key. */
function bindingsFrom(
  env: Record<string, string | undefined>,
  chatEnv: Record<string, string>,
): AppBindings {
  return {
    ASSETS: createDiskAssetFetcher(env.KAJIANQ_WEB_ROOT ?? "./apps/web/dist"),
    ...chatEnv,
    ...adminEnvFrom(env),
  };
}

export function bindingsFromEnv(env: Record<string, string | undefined>): AppBindings {
  return bindingsFrom(env, chatEnvFrom(env));
}

export type ServeOptions = {
  api: Hono<ApiEnv>;
  hostname?: string;
  port?: number;
  env?: Record<string, string | undefined>;
  /** The effective config resolver. Defaults to the store-backed assignment over the
   * catalog; a test injects one to drive a config fault through the boot ordering. */
  resolveConfig?: () => Promise<import("@app/infra").ProviderConfig>;
};

/**
 * The SIGTERM drain window, in milliseconds: the bound a restart waits for
 * in-flight answers before closing them anyway. It must match the proxy's read
 * timeout and systemd's `TimeoutStopSec` (both 300 s), since agreeing numbers are
 * what make the drain deterministic. Hitting the deadline closes in-flight
 * streams deliberately: a cut-off answer beats a wedged restart.
 */
export const DRAIN_TIMEOUT_MS = 300_000;

/**
 * Start the Bun server. The bind address defaults to loopback: a reverse proxy is
 * the only public ingress, so the API must not be reachable directly.
 *
 * Anonymous-session reclamation is NOT run in-process: a systemd timer runs a
 * dedicated entry (`src/cleanup.ts`), so reclaiming stays observable
 * independently of the serving process's health.
 */
export async function serveApi(opts: ServeOptions): Promise<{ stop: () => Promise<void> }> {
  const env = opts.env ?? process.env;
  // The one filtered view this boot builds, shared by the bindings and the report.
  const chatEnv = chatEnvFrom(env);
  const bindings = bindingsFrom(env, chatEnv);
  const hostname = opts.hostname ?? env.KAJIANQ_API_HOST ?? "127.0.0.1";
  const port = opts.port ?? Number(env.PORT ?? "8787");

  const logger = createLogger({ service: "api", route: "bootstrap" });
  // Resolve the provider posture BEFORE binding. A config fault (a malformed catalog
  // or assignment) then exits the boot with a typed error instead of opening a socket
  // that immediately closes and restart-looping.
  const providers = await postureProviders(chatEnv, env, logger, opts.resolveConfig);

  const server = Bun.serve({
    hostname,
    port,
    fetch: (request) => opts.api.fetch(request, bindings, undefined as never),
  });

  // Runs outside the request path's `wiringOr503`: a config fault fails the boot
  // before the socket binds, never a silent per-request default.
  reportProviderPosture(providers, logger);
  // The admin surface's posture, names only. A box that meant to have a Trace
  // browser and lost its credential otherwise looks identical from outside — every
  // admin route answers the same 401 — so the one place the difference is visible is
  // here, at boot.
  logger.info("admin.posture", {
    surface: adminEnvFrom(env).ADMIN_PASSWORD === undefined ? "disabled" : "enabled",
  });
  logger.info("server.listening", { hostname, port });

  const stop = async (): Promise<void> => {
    // `server.stop()` waits for in-flight requests but has no ceiling of its own
    // — this deadline is the bound. A stream past it is closed deliberately: the
    // alternative is a restart hanging until the unit's TimeoutStopSec SIGKILLs us.
    let fire: (() => void) | undefined;
    const deadline = new Promise<void>((resolve) => {
      fire = resolve;
    });
    const timer = setTimeout(fire ?? (() => {}), DRAIN_TIMEOUT_MS);
    timer.unref();
    try {
      await Promise.race([server.stop(), deadline]);
    } finally {
      clearTimeout(timer);
    }
  };
  return { stop };
}
