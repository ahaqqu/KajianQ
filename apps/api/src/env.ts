import type { AssetFetcher } from "@app/hardening";
import type { Logger, RagStore } from "@app/infra";

export type AppEnvName = "development" | "staging" | "production";

/** Per-request context built once in middleware and threaded through `c.var`. */
export type RequestContext = {
  logger: Logger;
  envName: AppEnvName;
  correlationId: string;
};

/**
 * The environment the Hono app is handed once per request: plain configuration built
 * at the composition root (`lib/server.ts`). Nothing host-specific remains — the rate
 * limiter is the package's process-global in-memory backend, and raw-corpus archival
 * is a CLI concern, never a serving path.
 */
export type AppBindings = {
  ASSETS: AssetFetcher;
  APP_ENV?: string;
  /** Postgres connection string — the RagStore adapter's backing store. */
  DATABASE_URL?: string;
  ALLOWED_ORIGINS?: string;
  SENTRY_DSN?: string;
  /** Provider API keys, bound by name from `models.json`'s `apiKeyEnv` entries. The
   * wiring reads keys only through `resolveRole`'s env record — never vendor names.
   *
   * Every chat and decision role resolves through this one key: the Ollama Cloud row
   * and its System One row share the account. Absent, those roles report it missing
   * and the reviewer path refuses with a typed config error — never a silent route to
   * another vendor. */
  OLLAMA_API_KEY?: string;
  /** The embedder's key: the direct Google row serves the corpus's own model. Absent,
   * retrieval cannot embed a sub-query; the boot posture names the variable. */
  GOOGLE_EMBEDDING_API_KEY?: string;
  /** The aggregator's key for the OpenRouter rows — an optional vendor an operator may
   * switch a role to from the admin surface. Absent, those rows are not selectable in
   * practice: the Models tab marks the key missing and a role pointed there fails with
   * a typed error, never a silent route to another vendor. */
  OPENROUTER_API_KEY?: string;
  /** The scope-expansion budget both triggers share — the surah the question names
   * and the short surah a retrieved verse completes — as a non-negative integer
   * string. Absent = the domain default; `0` disables both. Config, never a secret,
   * but it rides the same filtered env view so the knob reaches the pipeline's wiring. */
  SCOPE_EXPANSION_CAP?: string;
  /** The retrieved-verse neighbourhood expansion, as non-negative integer strings: how
   * many ordinals on each side of a retrieved verse join the context, and how many chunks
   * the expansion may add to one query. Absent = the domain defaults; `0` disables the
   * expansion and a negative value is a typed config failure when the chat wiring builds
   * — every `/v1/chat` request answers 503 while the process itself still boots — not a
   * second spelling of "off". They ride the same filtered env view as the scope cap. */
  NEIGHBOUR_EXPANSION_RADIUS?: string;
  NEIGHBOUR_EXPANSION_CAP?: string;
  /** The citation-label lookup's budget, as a non-negative integer string: how many
   * chunks a question's own `HR. … no. N` / `QS. n:m` labels may add. Absent = the
   * domain default; `0` disables the lookup, and a negative value is a typed config
   * failure when the chat wiring builds. Same filtered-env view as the caps above. */
  LABEL_LOOKUP_CAP?: string;
  /** ADR-0062's caller-priority bound, as a non-negative integer string: how many of
   * the caller sub-query's leading hits the guarantee promotes. Absent = the contract's
   * default; `0` disables the guarantee. The contract's `caller_priority` record
   * refuses more ids than its ceiling, so a value above it is a typed config failure
   * when the chat wiring builds — never a trace that fails to parse. */
  CALLER_PRIORITY_K?: string;
  /** The per-chain evidence read's budgets, as non-negative integer strings: how many
   * retrieved children are read for one answer (`0` reads none and records every
   * chain-bearing child as unread) and how many transmission rows are carried per
   * child (at least 1 and at most the trace contract's bound; `0` and above-bound are
   * typed config failures when the chat wiring builds). Absent = the domain default
   * for the child budget and the contract's bound for the row budget. Both ride the
   * same filtered env view as the caps above. */
  CHAIN_EVIDENCE_CHILD_CAP?: string;
  CHAIN_EVIDENCE_CHAIN_CAP?: string;
  /** The single admin credential (ADR-0064). Optional: unset means the admin surface
   * is disabled — every admin route answers the uniform 401 — and the public
   * product is untouched, so this variable can never be a boot precondition. */
  ADMIN_PASSWORD?: string;
};

/** Resolved per-request identity, set by `authGuard` before guarded routes run; session
 * persistence lives behind the RagStore seam. */
export type Authed = { store: RagStore; userId: string };

export type ApiEnv = {
  Bindings: AppBindings;
  Variables: { correlationId: string; ctx: RequestContext; authed: Authed };
};

export type { RateLimiter } from "@app/rate";

export function resolveEnvName(raw: string | undefined): AppEnvName {
  if (raw === "staging" || raw === "production" || raw === "development") {
    return raw;
  }
  return "development";
}

export function allowedOrigins(raw: string | undefined): string[] {
  if (!raw || raw.trim() === "") {
    return [];
  }
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}
