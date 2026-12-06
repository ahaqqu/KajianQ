import { Effect } from "effect";
import type {
  ModelRoleAssignment,
  ModelRoleAssignmentInput,
  RagStoreModelRoles,
} from "./rag-store-model-roles-seam";
import { sqlEffect, type SqlRunner } from "./rag-store-postgres-errors";

/**
 * The serving assignment's Postgres methods (ADR-0070).
 *
 * `replaceModelRoleAssignments` is ONE transaction of two statements: an upsert keyed
 * by `(role, position)`, then a delete of every row the incoming set does not name.
 * The upsert makes two concurrent writers converge on the same table instead of
 * colliding, and the delete is what makes the write a replacement rather than a merge —
 * a candidate the operator removed has no row left claiming a position. An empty set
 * therefore clears the assignment, which is the "reset to the catalog defaults" write.
 *
 * The payload is bound as one JSONB parameter and expanded by `jsonb_to_recordset`,
 * never spliced into the SQL text.
 */

type Row = {
  role: string;
  position: unknown;
  provider: string;
  model_id: string;
  updated_at_ms: unknown;
};

function payloadOf(assignments: readonly ModelRoleAssignmentInput[]): string {
  return JSON.stringify(
    assignments.map((assignment) => ({
      role: assignment.role,
      position: assignment.position,
      provider: assignment.provider,
      model_id: assignment.modelId,
    })),
  );
}

function recordOf(row: Row): ModelRoleAssignment {
  return {
    role: row.role,
    position: Number(row.position),
    provider: row.provider,
    modelId: row.model_id,
    updatedAt: Number(row.updated_at_ms),
  };
}

export function postgresModelRoleMethods(
  sql: SqlRunner,
): Pick<RagStoreModelRoles, "listModelRoleAssignments" | "replaceModelRoleAssignments"> {
  return {
    replaceModelRoleAssignments(assignments) {
      const payload = payloadOf(assignments);
      return Effect.asVoid(
        sqlEffect(sql, () =>
          sql.transaction([
            sql`
              INSERT INTO model_role_assignments (role, position, provider, model_id, updated_at)
              SELECT x.role, x.position, x.provider, x.model_id, now()
              FROM jsonb_to_recordset(${payload}::jsonb)
                AS x(role text, position integer, provider text, model_id text)
              ON CONFLICT (role, position)
              DO UPDATE SET provider = EXCLUDED.provider,
                            model_id = EXCLUDED.model_id,
                            updated_at = now()
            `,
            sql`
              DELETE FROM model_role_assignments a
              WHERE NOT EXISTS (
                SELECT 1
                FROM jsonb_to_recordset(${payload}::jsonb)
                  AS x(role text, position integer, provider text, model_id text)
                WHERE x.role = a.role AND x.position = a.position
              )
            `,
          ]),
        ),
      );
    },

    listModelRoleAssignments() {
      return sqlEffect(sql, async () => {
        const rows = (await sql.query(`
          SELECT role, position, provider, model_id,
                 (extract(epoch FROM updated_at) * 1000)::double precision AS updated_at_ms
          FROM model_role_assignments
          ORDER BY role, position
        `)) as Row[];
        return rows.map(recordOf);
      });
    },
  };
}
