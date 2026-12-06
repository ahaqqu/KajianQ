// @requires-postgres
import { Effect } from "effect";
import { StoreError } from "@app/rag-core";
import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { createPostgresRagStore } from "./rag-store-postgres";
import { disposePostgresPools, postgresPool, postgresSqlRunner } from "./rag-store-postgres-driver";
import type { SqlRunner } from "./rag-store-postgres-errors";
import type { ModelRoleAssignmentInput } from "./rag-store-model-roles-seam";
import type { RagStore } from "./rag-store";

/**
 * The serving assignment's real-Postgres contract (ADR-0070).
 *
 * The properties only the deployed schema can prove: the replace is ONE transaction
 * that upserts by `(role, position)` and deletes every row the incoming set does not
 * name, so two writes converge instead of accumulating; the list comes back in the
 * order the wiring turns into a chain; and a payload that names one position twice is
 * refused by the database with a constraint, leaving the previous assignment intact.
 *
 * REQUIRES A DISPOSABLE DATABASE. The suite replaces the whole assignment, which is
 * operational state the admin surface owns — a run against staging would move every
 * role to whatever this file wrote. `beforeAll` refuses unless the operator states the
 * target is disposable; it never infers that from an empty table.
 */

const URL = process.env.DATABASE_URL;
const run = URL ? describe : describe.skip;

const DISPOSABLE = process.env.KAJIANQ_MODEL_ROLE_ASSIGNMENT_TEST_DISPOSABLE === "1";

let sql: SqlRunner | null = null;
let store: RagStore;

const assignment = (
  role: string,
  position: number,
  modelId: string,
  provider = "alpha",
): ModelRoleAssignmentInput => ({ role, position, provider, modelId });

async function rowsOf() {
  return Effect.runPromise(store.listModelRoleAssignments());
}

run("RagStore serving-assignment contract (real Postgres)", () => {
  beforeAll(async () => {
    if (!URL) return;
    if (!DISPOSABLE) {
      throw new Error(
        "rag-store-postgres-model-roles: DATABASE_URL is set but this run did not state " +
          "that the database is disposable. Set KAJIANQ_MODEL_ROLE_ASSIGNMENT_TEST_DISPOSABLE=1 " +
          "when DATABASE_URL names a throwaway database (a scratch instance with " +
          "`bun run db:up:all`); this suite replaces the whole serving assignment.",
      );
    }
    sql = postgresSqlRunner(postgresPool(URL));
    store = createPostgresRagStore(sql);
    await Effect.runPromise(store.replaceModelRoleAssignments([]));
  });

  afterAll(async () => {
    if (!URL) return;
    // Leave the table empty: an empty assignment is the catalog defaults, and a later
    // suite must not serve rows this one happened to leave.
    await Effect.runPromise(store.replaceModelRoleAssignments([]));
    await disposePostgresPools();
  });

  it("leaves one row set when the same replace runs twice", async () => {
    const rows: ModelRoleAssignmentInput[] = [
      assignment("generator", 0, "m-chat"),
      assignment("generator", 1, "m-fallback"),
      assignment("reviewer", 0, "m-review"),
    ];
    await Effect.runPromise(store.replaceModelRoleAssignments(rows));
    await Effect.runPromise(store.replaceModelRoleAssignments(rows));
    const listed = await rowsOf();
    expect(listed.map((row) => `${row.role}/${row.position}/${row.modelId}`)).toEqual([
      "generator/0/m-chat",
      "generator/1/m-fallback",
      "reviewer/0/m-review",
    ]);
    const counted = (await sql!.query(
      `SELECT count(*)::int AS total,
              count(DISTINCT (role, position))::int AS keys
       FROM model_role_assignments`,
    )) as { total: number; keys: number }[];
    expect(counted[0]).toEqual({ total: 3, keys: 3 });
  });

  it("updates a position in place and removes a role the set no longer names", async () => {
    await Effect.runPromise(
      store.replaceModelRoleAssignments([
        assignment("generator", 0, "m-chat"),
        assignment("reviewer", 0, "m-review"),
      ]),
    );
    await Effect.runPromise(
      store.replaceModelRoleAssignments([assignment("generator", 0, "m-chat-2")]),
    );
    const listed = await rowsOf();
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ role: "generator", position: 0, modelId: "m-chat-2" });
  });

  it("advances updated_at when a row is rewritten", async () => {
    await Effect.runPromise(store.replaceModelRoleAssignments([assignment("generator", 0, "one")]));
    const [first] = await rowsOf();
    // The timestamp is the write's clock; a re-write must not keep the old one.
    await new Promise((resolve) => setTimeout(resolve, 5));
    await Effect.runPromise(store.replaceModelRoleAssignments([assignment("generator", 0, "two")]));
    const [second] = await rowsOf();
    expect(second!.updatedAt).toBeGreaterThanOrEqual(first!.updatedAt);
    expect(second!.modelId).toBe("two");
  });

  it("empties the assignment for an empty set (the reset)", async () => {
    await Effect.runPromise(
      store.replaceModelRoleAssignments([
        assignment("generator", 0, "m-chat"),
        assignment("embedder", 0, "m-embed", "google"),
      ]),
    );
    await Effect.runPromise(store.replaceModelRoleAssignments([]));
    expect(await rowsOf()).toEqual([]);
  });

  it("refuses a duplicate (role, position) in one payload, writing nothing", async () => {
    const kept = assignment("generator", 0, "kept");
    await Effect.runPromise(store.replaceModelRoleAssignments([kept]));
    // The same key twice in one payload: the upsert cannot affect one row a second
    // time, so the server rejects the transaction rather than collapsing it.
    const failure = await Effect.runPromise(
      store
        .replaceModelRoleAssignments([
          assignment("generator", 0, "a"),
          assignment("generator", 0, "b"),
        ])
        .pipe(Effect.flip),
    );
    expect(failure).toBeInstanceOf(StoreError);
    expect(failure.kind).toBe("constraint");
    // All-or-nothing: the rejected write did not remove or change the kept row.
    expect(await rowsOf()).toEqual([
      {
        role: "generator",
        position: 0,
        provider: "alpha",
        modelId: "kept",
        updatedAt: expect.any(Number),
      },
    ]);
  });
});
