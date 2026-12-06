import { describe, expect, it } from "vite-plus/test";
import { runStoreEffect } from "../index";
import { createMemoryRagStore } from "./memory-rag-store";
import { StoreError } from "@app/infra";

/**
 * The in-memory serving assignment, held to the Postgres adapter's contract (ADR-0070):
 * a replace is a replacement (unnamed rows are gone), the list is ordered by
 * `(role, position)`, an empty replace is the reset, and a duplicate position is a
 * constraint failure rather than a last-wins collapse.
 */
describe("the memory store's serving assignment", () => {
  it("starts empty and stays empty after a reset", async () => {
    const store = createMemoryRagStore();
    expect(await runStoreEffect(store.listModelRoleAssignments())).toEqual([]);
    await runStoreEffect(store.replaceModelRoleAssignments([]));
    expect(await runStoreEffect(store.listModelRoleAssignments())).toEqual([]);
  });

  it("returns rows ordered by role, then position", async () => {
    const store = createMemoryRagStore();
    await runStoreEffect(
      store.replaceModelRoleAssignments([
        { role: "reviewer", position: 0, provider: "p", modelId: "m1" },
        { role: "generator", position: 1, provider: "p", modelId: "m2" },
        { role: "generator", position: 0, provider: "p", modelId: "m3" },
      ]),
    );
    expect(
      (await runStoreEffect(store.listModelRoleAssignments())).map(
        (row) => `${row.role}/${row.position}/${row.modelId}`,
      ),
    ).toEqual(["generator/0/m3", "generator/1/m2", "reviewer/0/m1"]);
  });

  it("replaces rather than merges: an unnamed row is gone", async () => {
    const store = createMemoryRagStore();
    await runStoreEffect(
      store.replaceModelRoleAssignments([
        { role: "generator", position: 0, provider: "p", modelId: "m1" },
        { role: "reviewer", position: 0, provider: "p", modelId: "m2" },
      ]),
    );
    await runStoreEffect(
      store.replaceModelRoleAssignments([
        { role: "generator", position: 0, provider: "p", modelId: "m3" },
      ]),
    );
    expect(await runStoreEffect(store.listModelRoleAssignments())).toEqual([
      {
        role: "generator",
        position: 0,
        provider: "p",
        modelId: "m3",
        updatedAt: expect.any(Number),
      },
    ]);
  });

  it("refuses two rows at the same (role, position), writing nothing", async () => {
    const store = createMemoryRagStore();
    await runStoreEffect(
      store.replaceModelRoleAssignments([
        { role: "generator", position: 0, provider: "p", modelId: "kept" },
      ]),
    );
    let failure: unknown;
    try {
      await runStoreEffect(
        store.replaceModelRoleAssignments([
          { role: "generator", position: 0, provider: "p", modelId: "a" },
          { role: "generator", position: 0, provider: "p", modelId: "b" },
        ]),
      );
    } catch (err) {
      failure = err;
    }
    expect(failure).toBeInstanceOf(StoreError);
    expect((failure as StoreError).kind).toBe("constraint");
    // The rejected write left the previous row untouched.
    expect((await runStoreEffect(store.listModelRoleAssignments()))[0]?.modelId).toBe("kept");
  });
});
