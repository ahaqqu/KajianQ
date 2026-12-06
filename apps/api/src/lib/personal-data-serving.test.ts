/// <reference types="node" />
// Node types, file-scoped: the drift guard below reads the checked-in provider
// config from the repo, which the API bundle cannot do.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { loadProviderConfig } from "@app/infra";
import { CHAT_SERVING_ROLES } from "./chat-wiring";

/**
 * The free-tier trust invariant: **no chat question can ride a free-tier vendor.**
 * `FallbackProvider` filters free-tier candidates only when a call sets `personalData`,
 * so a call site that forgets the flag keeps working and quietly leaks personal data
 * (Art. 9) to a free-tier vendor that may train on the input.
 *
 * Two layers pin it, and this file asserts both:
 *
 *   1. **Type layer.** The serving stage seams (`RouterProvider`, `GeneratorProvider`,
 *      `ReviewerProvider`, `RetrieverEmbedder`) declare `personalData: true` as a
 *      REQUIRED, non-optional field, so dropping it is a compile error (never `false`).
 *
 *   2. **Config layer (below).** A role whose ONLY keyed candidates are free-tier vendors
 *      (`personalDataAllowed: false`) fails every call with a typed `ProviderError`,
 *      never a silent route to the free tier; the test walks the real `models.json`, so
 *      such an edit fails HERE. The `decision` role is in scope (it sends personal data).
 *
 * The catalog is the baseline an empty assignment serves, so every walk below judges
 * the roles' declared chains. An operator's assignment can only pick catalog entries,
 * and the save path re-checks this rule for the chain it is asked to store — that half
 * is pinned by the admin route suite, which knows a request's shape.
 *
 * The walk judges every chain position: a free-tier candidate must not appear even as a
 * fallback, and every serving role needs a deployment-keyed, personal-data-allowed
 * candidate at some position.
 */

type VendorRow = { freeTier: boolean; personalDataAllowed: boolean };

const MODELS = JSON.parse(
  readFileSync(
    new URL("../../../../packages/infra/src/providers/models.json", import.meta.url).pathname,
    "utf8",
  ),
) as {
  vendors: Record<string, VendorRow & { apiKeyEnv: string }>;
  roles: Record<string, { chain: string[] }>;
};

const SERVING_ROLES = CHAT_SERVING_ROLES;

/**
 * The env-name set every serving role is keyed with in a fully-configured deployment:
 * `OLLAMA_API_KEY` carries the chat roles and the decision seam, and
 * `GOOGLE_EMBEDDING_API_KEY` carries the embedder. Both are owner-provisioned
 * preconditions without which the role fails with a typed error.
 */
const DEPLOYED_KEYS = new Set(["OLLAMA_API_KEY", "GOOGLE_EMBEDDING_API_KEY"]);

const config = loadProviderConfig();

/** The vendor key of a candidate key (`vendor:model`). */
function vendorOf(candidate: string): string {
  return candidate.slice(0, candidate.indexOf(":"));
}

/** The keyed, personal-data-allowed candidates in a chain. */
function allowedCandidates(chain: readonly string[]): string[] {
  return chain.filter((key) => {
    const row = MODELS.vendors[vendorOf(key)];
    return row !== undefined && DEPLOYED_KEYS.has(row.apiKeyEnv) && row.personalDataAllowed;
  });
}

describe("serving personal-data precondition (ADR-0043 gap, #181)", () => {
  it("every chat serving role has at least one keyed candidate that allows personal data", () => {
    // A role whose keyed candidates are all `personalDataAllowed: false` cannot answer
    // ANY chat call with `personalData: true` set — designed behavior, but the chat path
    // is down, so it must fail in CI at the config edit, not at runtime.
    const failures: string[] = [];
    for (const role of SERVING_ROLES) {
      if (allowedCandidates(MODELS.roles[role]?.chain ?? []).length === 0) failures.push(role);
    }
    expect(failures).toEqual([]);
  });

  it("the checked-in config the wiring parses agrees with the models.json file", () => {
    // `createProvidersFromEnv` resolves roles through `loadProviderConfig()` while the
    // test above reads the file directly; both must describe the same roles.
    for (const role of SERVING_ROLES) {
      expect(config.roles[role], role).toBeDefined();
      expect(config.roles[role]?.chain, role).toEqual(MODELS.roles[role]?.chain);
    }
  });

  it("no free-tier candidate is wired anywhere in a serving role's chain (defense in depth)", () => {
    // At every chain position: a serving chain may not hold a free-tier candidate at
    // all — head or tail — so the walk judges the whole chain, not only the head the
    // personal-data filter would try first.
    for (const role of SERVING_ROLES) {
      for (const candidate of MODELS.roles[role]?.chain ?? []) {
        const row = MODELS.vendors[vendorOf(candidate)];
        expect(
          { role, candidate, freeTier: row?.freeTier ?? false },
          `${role} chain candidate ${candidate}`,
        ).not.toEqual({ role, candidate, freeTier: true });
      }
    }
  });

  it("every vendor a serving chain names is paid, personal-data-allowed and deployment-keyed", () => {
    // A row the guard cannot judge (an unkeyed vendor is skipped by the walk above)
    // must not slip into a serving chain: the walk would then pass by filtering the
    // candidate out, not by clearing it.
    const failures: string[] = [];
    for (const role of SERVING_ROLES) {
      for (const candidate of MODELS.roles[role]?.chain ?? []) {
        const vendor = vendorOf(candidate);
        const row = MODELS.vendors[vendor];
        if (row === undefined) {
          failures.push(`${role}: unknown vendor ${vendor}`);
          continue;
        }
        if (row.freeTier) failures.push(`${role}: ${vendor} is free-tier`);
        if (!row.personalDataAllowed) failures.push(`${role}: ${vendor} disallows personal data`);
        if (!DEPLOYED_KEYS.has(row.apiKeyEnv)) {
          failures.push(`${role}: ${vendor} is keyed by ${row.apiKeyEnv}, not a deployment key`);
        }
      }
    }
    expect(failures).toEqual([]);
  });
});
