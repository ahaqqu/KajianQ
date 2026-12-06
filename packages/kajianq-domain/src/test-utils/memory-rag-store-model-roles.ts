import { Effect } from "effect";
import { StoreError, type ModelRoleAssignment, type RagStore } from "@app/infra";

/**
 * The in-memory serving assignment — the test seam's twin of the Postgres adapter
 * (ADR-0070).
 *
 * The semantics that must match production are the ones the wiring depends on: the
 * replace REPLACES the assignment with the given set (a row the set does not name is
 * gone), so running it twice leaves the same rows and an empty set is the reset; the
 * list comes back ordered the way the adapter's `ORDER BY (role, position)` does. A
 * duplicate `(role, position)` is refused with a `constraint` StoreError rather than
 * last-wins collapsed, because the adapter's primary key would refuse it too — the
 * double must not accept input the deployment cannot.
 */
export type MemoryModelRoleState = {
  rows: Map<string, ModelRoleAssignment>;
  /** The seam has no clock; a test may pin this to keep timestamps deterministic. */
  now: () => number;
};

type MemoryModelRoleMethods = Pick<
  RagStore,
  "listModelRoleAssignments" | "replaceModelRoleAssignments"
> & {
  allModelRoleAssignments: () => readonly ModelRoleAssignment[];
};

/** The table's primary key, spelled once so the list and the duplicate check agree. */
function keyOf(role: string, position: number): string {
  return `${role}\u0000${position}`;
}

function compare(a: ModelRoleAssignment, b: ModelRoleAssignment): number {
  if (a.role !== b.role) return a.role < b.role ? -1 : 1;
  return a.position - b.position;
}

export function memoryModelRoleMethods(state: MemoryModelRoleState): MemoryModelRoleMethods {
  return {
    allModelRoleAssignments: () => [...state.rows.values()].sort(compare),

    replaceModelRoleAssignments(assignments) {
      return Effect.suspend(() => {
        const seen = new Set<string>();
        for (const assignment of assignments) {
          const key = keyOf(assignment.role, assignment.position);
          if (seen.has(key)) {
            return Effect.fail(
              new StoreError({
                kind: "constraint",
                cause: new Error(
                  `model_role_assignments: duplicate key ${key}: ` +
                    "ON CONFLICT DO UPDATE command cannot affect row a second time",
                ),
              }),
            );
          }
          seen.add(key);
        }
        const updatedAt = state.now();
        return Effect.sync(() => {
          state.rows.clear();
          for (const assignment of assignments) {
            state.rows.set(keyOf(assignment.role, assignment.position), {
              ...assignment,
              updatedAt,
            });
          }
        });
      });
    },

    listModelRoleAssignments() {
      return Effect.sync(() =>
        [...state.rows.values()].sort(compare).map((assignment) => ({ ...assignment })),
      );
    },
  };
}
