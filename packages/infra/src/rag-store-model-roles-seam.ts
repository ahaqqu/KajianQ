import type { StoreError } from "@app/rag-core";
import type { Effect } from "effect";

/**
 * Model-roles half of the `RagStore` seam (ADR-0070).
 *
 * The catalog (`models.json`) declares vendors, models, prices and each role's default
 * chain. The deployment's **serving assignment** — which candidate(s) each role
 * actually uses — is operational state, editable from the admin surface without a
 * deploy. This seam is its one persistence path: serving reads it on every request, so
 * a save in one instance is visible in every instance, and the value is the same
 * whichever instance answers.
 *
 * The pair's contract:
 *
 *  - `listModelRoleAssignments` returns every row ordered by `(role, position)` — a
 *    role's chain in the order its candidates are tried.
 *  - `replaceModelRoleAssignments` makes the assignment equal the given set in ONE
 *    store operation: a row the set does not name is removed, so an assignment can
 *    never keep a candidate the operator deleted. Re-running it with the same set
 *    leaves the same rows (idempotent), and an empty set resets the deployment to the
 *    catalog's default chains.
 *
 * The seam deliberately offers no single-row write: a caller that could patch one
 * position could leave a chain with a hole, which `applyRoleChains` would then refuse
 * at wiring time instead of at save time.
 */
export type ModelRoleAssignment = {
  role: string;
  /** Zero-based position in the role's ordered fallback chain. */
  position: number;
  provider: string;
  modelId: string;
  /** When the row was last written, in epoch milliseconds. */
  updatedAt: number;
};

/** What a caller writes: the store assigns `updatedAt`. */
export type ModelRoleAssignmentInput = Omit<ModelRoleAssignment, "updatedAt">;

export interface RagStoreModelRoles {
  listModelRoleAssignments(): Effect.Effect<readonly ModelRoleAssignment[], StoreError>;

  replaceModelRoleAssignments(
    assignments: readonly ModelRoleAssignmentInput[],
  ): Effect.Effect<void, StoreError>;
}
