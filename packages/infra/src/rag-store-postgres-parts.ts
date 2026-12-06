import { postgresCorpusMethods } from "./rag-store-postgres-corpus";
import { postgresEvalMethods } from "./rag-store-postgres-eval";
import { postgresFeedbackReviewMethods } from "./rag-store-postgres-feedback-review";
import { postgresSessionMethods } from "./rag-store-postgres-session";
import { postgresTraceMethods } from "./rag-store-postgres-trace";

/**
 * The driver type every method module takes. It is derived from the first composed
 * module's parameter instead of importing the named `SqlRunner`: this barrel already
 * imports the five method modules, and `bun run agentic-limits`
 * (`scripts/check-agentic-limits.mjs`, `MAX_DEPS = 5`) refuses a sixth import, so the
 * named type cannot live here without splitting the composition. The derivation is
 * the cap's price: a change to the corpus module's parameter is a change to this
 * barrel's.
 */
type SqlRunner = Parameters<typeof postgresCorpusMethods>[0];

/**
 * Barrel over the Postgres adapter's split method modules, so the composition
 * root (`rag-store-postgres.ts`) stays within the agentic import cap. This is a
 * pure re-grouping — each module keeps its own concern (corpus / eval /
 * traces+feedback / sessions), and no logic lives here.
 */
export function postgresStoreMethods(sql: SqlRunner) {
  return {
    ...postgresCorpusMethods(sql),
    ...postgresEvalMethods(sql),
    ...postgresTraceMethods(sql),
    ...postgresFeedbackReviewMethods(sql),
    ...postgresSessionMethods(sql),
  };
}
