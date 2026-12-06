import { describe, expect, it } from "vite-plus/test";
import { ProviderConfigError, type ProviderConfig } from "./provider-config";
import { applyRoleChains, defaultRoleChains, roleChainsFromAssignments } from "./role-assignment";

/**
 * The serving assignment's two pure halves (ADR-0070).
 *
 * `roleChainsFromAssignments` turns `(role, position)` rows into ordered chains and
 * refuses a gap: a chain with a missing position has no defined fallback order, and
 * silently closing the gap would serve a candidate the operator did not put there.
 *
 * `applyRoleChains` composes those chains over the catalog and is the one gate both
 * the serving path and the admin save use: an unknown role, an unknown candidate or a
 * model that cannot do what the role buys is a typed configuration fault, never a
 * partial application.
 */

/** A synthetic catalog: the engine's tests name no real vendor (the boundary gate). */
const CATALOG: ProviderConfig = {
  vendors: {
    alpha: {
      baseUrl: "https://alpha.invalid/v1",
      apiKeyEnv: "ALPHA_KEY",
      protocol: "chat-completions",
      freeTier: false,
      personalDataAllowed: true,
      models: {
        "m-chat": {
          capabilities: ["generate", "stream"],
          priceMicroUsdPerMTok: { in: 1, out: 2 },
        },
        "m-chat-2": {
          capabilities: ["generate", "stream"],
          priceMicroUsdPerMTok: { in: 3, out: 4 },
        },
        "m-embed": {
          capabilities: ["embed"],
          dimensions: 1536,
          priceMicroUsdPerMTok: { in: 5, out: 0 },
        },
      },
    },
    beta: {
      baseUrl: "https://beta.invalid",
      apiKeyEnv: "BETA_KEY",
      protocol: "systemone",
      freeTier: false,
      personalDataAllowed: true,
      models: {
        "m-decide": {
          capabilities: ["decide"],
          priceMicroUsdPerMTok: { in: 6, out: 0 },
        },
      },
    },
  },
  roles: {
    generator: { chain: ["alpha:m-chat"], capability: "chat", kind: "serving" },
    embedder: { chain: ["alpha:m-embed"], capability: "embed", kind: "serving" },
    decision: { chain: ["beta:m-decide"], capability: "decide", kind: "serving" },
    "generator-candidates": {
      chain: ["alpha:m-chat", "alpha:m-chat-2"],
      capability: "chat",
      kind: "bench",
    },
  },
};

const row = (role: string, position: number, provider: string, modelId: string) => ({
  role,
  position,
  provider,
  modelId,
  updatedAt: 1,
});

describe("roleChainsFromAssignments", () => {
  it("orders each role's rows by position", () => {
    const chains = roleChainsFromAssignments([
      row("generator", 1, "alpha", "m-chat-2"),
      row("generator", 0, "alpha", "m-chat"),
      row("reviewer", 0, "alpha", "m-chat-2"),
    ]);
    expect(chains).toEqual({
      generator: ["alpha:m-chat", "alpha:m-chat-2"],
      reviewer: ["alpha:m-chat-2"],
    });
  });

  it("refuses a position gap instead of closing it", () => {
    expect(() =>
      roleChainsFromAssignments([
        row("generator", 0, "alpha", "m-chat"),
        row("generator", 2, "alpha", "m-chat-2"),
      ]),
    ).toThrow(ProviderConfigError);
  });

  it("refuses a position below zero", () => {
    expect(() => roleChainsFromAssignments([row("generator", -1, "x", "y")])).toThrow(
      ProviderConfigError,
    );
  });

  it("is empty for an empty assignment", () => {
    expect(roleChainsFromAssignments([])).toEqual({});
  });
});

describe("applyRoleChains", () => {
  it("replaces only the roles the assignment names", () => {
    const applied = applyRoleChains(CATALOG, {
      generator: ["alpha:m-chat-2"],
    });
    expect(applied.roles.generator?.chain).toEqual(["alpha:m-chat-2"]);
    expect(applied.roles.reviewer?.chain).toEqual(CATALOG.roles.reviewer?.chain);
    // The other facts of the role are the catalog's, not the chain's.
    expect(applied.roles.generator?.capability).toBe("chat");
    expect(applied.roles.generator?.kind ?? "serving").toBe("serving");
  });

  it("refuses an unknown role, an empty chain and an unknown candidate", () => {
    expect(() => applyRoleChains(CATALOG, { nope: ["alpha:m-chat-2"] })).toThrow(
      /unknown role "nope"/,
    );
    expect(() => applyRoleChains(CATALOG, { generator: [] })).toThrow(/empty chain/);
    expect(() => applyRoleChains(CATALOG, { generator: ["alpha:not-a-model"] })).toThrow(
      /unknown candidate/,
    );
  });

  it("refuses a candidate that cannot do what the role buys", () => {
    expect(() => applyRoleChains(CATALOG, { embedder: ["alpha:m-chat"] })).toThrow(
      /needs a embed model/,
    );
    expect(() => applyRoleChains(CATALOG, { generator: ["alpha:m-embed"] })).toThrow(
      /needs a chat model/,
    );
  });

  it("does not mutate the catalog it was given", () => {
    const before = [...(CATALOG.roles.generator?.chain ?? [])];
    applyRoleChains(CATALOG, { generator: ["alpha:m-chat-2"] });
    expect(CATALOG.roles.generator?.chain).toEqual(before);
  });
});

describe("defaultRoleChains", () => {
  it("returns the catalog's declared chains, one entry per role", () => {
    const chains = defaultRoleChains(CATALOG);
    expect(Object.keys(chains).sort()).toEqual(Object.keys(CATALOG.roles).sort());
    for (const [role, chain] of Object.entries(chains)) {
      expect(chain).toEqual(CATALOG.roles[role]?.chain);
    }
  });
});
