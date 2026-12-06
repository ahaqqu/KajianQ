import { describe, expect, it } from "vite-plus/test";
import {
  applyRoleChains,
  defaultRoleChains,
  loadProviderConfig,
  ProviderConfigError,
  resolveChain,
  resolveDecider,
  resolveRole,
  type ProviderConfig,
} from "@app/infra";
import { runFail } from "@app/rag-core/testing";
import { createProvidersFromEnv } from "./chat-wiring";

/**
 * The serving chains the checked-in catalog ships, and the boundary between what an
 * operator may switch and what a benchmark profile may still select.
 *
 * Two properties, both load-bearing:
 *
 *   1. The catalog's default chains are pinned exactly. They are the reviewed fallback
 *      a deployment serves with when the store holds no assignment, and a reset returns
 *      to — so an edit here is a deliberate catalog change, not a slip.
 *   2. Serving never reads `PROVIDER_PROFILE`. The switch is the store's per-role
 *      assignment; a leftover profile value in a host's environment must neither change
 *      which vendor answers nor fail the boot. Profiles remain a benchmark/CLI
 *      mechanism, and `applyProfile` still composes them.
 *
 * Vendor identity is named here because this is the product composition root's test,
 * the same place `personal-data-serving.test.ts` inspects the register's machine-
 * checkable shadow; the engine's own suites use synthetic vendors.
 */

/** The chains the checked-in config ships with no assignment and no profile selected. */
const DEFAULT_CHAINS = {
  generator: ["ollama-cloud:deepseek-v4.1-flash", "ollama-cloud:glm-5.3-flash"],
  reviewer: ["ollama-cloud:glm-5.3-flash"],
  "reviewer-live": ["ollama-cloud:glm-5.3-flash"],
  cheap: ["ollama-cloud:glm-5.3-flash", "ollama-cloud:deepseek-v4.1-flash"],
  summarizer: ["ollama-cloud:glm-5.3-flash"],
  embedder: ["google:gemini-embedding-001"],
  decision: ["ollama-cloud-decisions:clef:27b"],
  "embedder-candidates": ["google:gemini-embedding-001"],
  "cheap-candidates": [
    "ollama-cloud:glm-5.3-flash",
    "ollama-cloud:deepseek-v4.1-flash",
    "ollama-cloud:gpt-oss:120b",
    "ollama-cloud:gpt-oss:20b",
    "ollama-cloud:gemma4:31b",
  ],
  "decision-candidates": ["ollama-cloud-decisions:clef:27b"],
  "generator-candidates": [
    "ollama-cloud:deepseek-v4.1-flash",
    "ollama-cloud:glm-5.3-flash",
    "ollama-cloud:glm-5.3",
    "ollama-cloud:kimi-k2.6",
    "ollama-cloud:gpt-oss:120b",
  ],
} as const;

const PROMPT = { turns: [{ role: "user", content: "hi" }] };

/** The chains a config exposes, as the exact data the assertion compares. */
function chains(config: ProviderConfig): Record<string, readonly string[]> {
  return Object.fromEntries(Object.entries(config.roles).map(([role, { chain }]) => [role, chain]));
}

describe("the catalog's default serving chains", () => {
  it("resolves the checked-in chains exactly when nothing overrides them", () => {
    expect(chains(loadProviderConfig())).toEqual(DEFAULT_CHAINS);
  });

  it("treats the explicit `default` profile as the same chain set", () => {
    expect(chains(loadProviderConfig("default"))).toEqual(DEFAULT_CHAINS);
  });
});

describe("serving does not read PROVIDER_PROFILE", () => {
  it("ignores a bench profile's generator override when building the serving providers", () => {
    // If serving still consulted the profile, the generator would resolve to glm-5.3.
    const wiring = createProvidersFromEnv({
      PROVIDER_PROFILE: "bench-generator-glm-5-3",
      OLLAMA_API_KEY: "sk-ollama",
      GOOGLE_EMBEDDING_API_KEY: "sk-google",
    });
    expect(wiring.generator.modelId).toBe("deepseek-v4.1-flash");
    expect(wiring.router.modelId).toBe("glm-5.3-flash");
  });

  it("neither changes nor fails the boot on a leftover profile name", () => {
    // The pre-migration host may still carry `PROVIDER_PROFILE=ollama`; that value is
    // now meaningless to serving, and an unknown-name failure there would be a crash
    // loop on deploy rather than a no-op.
    expect(() =>
      createProvidersFromEnv({
        PROVIDER_PROFILE: "ollama",
        OLLAMA_API_KEY: "sk-ollama",
        GOOGLE_EMBEDDING_API_KEY: "sk-google",
      }),
    ).not.toThrow();
  });
});

describe("benchmark profiles remain a distinct mechanism", () => {
  it("composes a declared bench profile onto the catalog chains", () => {
    const switched = loadProviderConfig("bench-generator-glm-5-3");
    expect(switched.roles.generator?.chain).toEqual(["ollama-cloud:glm-5.3"]);
    // A profile re-heads only the roles it names.
    expect(switched.roles.reviewer?.chain).toEqual(DEFAULT_CHAINS.reviewer);
  });

  it("rejects an undeclared profile instead of falling back to the default chains", () => {
    let thrown: unknown;
    try {
      loadProviderConfig("bench-does-not-exist");
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(ProviderConfigError);
    expect((thrown as ProviderConfigError).message).toContain("unknown PROVIDER_PROFILE");
  });
});

describe("the default chains resolve against the deployment's keys", () => {
  const config = loadProviderConfig();

  it("wires the Ollama candidates in chain order when their one key is bound", () => {
    const { provider, missingKeys } = resolveRole(config, "generator", {
      env: { OLLAMA_API_KEY: "sk-ollama" },
    });
    expect(missingKeys).toEqual([]);
    expect(provider.modelId).toBe("deepseek-v4.1-flash");
    expect(resolveChain(config, "generator").map((c) => `${c.vendor}:${c.modelId}`)).toEqual([
      "ollama-cloud:deepseek-v4.1-flash",
      "ollama-cloud:glm-5.3-flash",
    ]);
  });

  it("with the key absent, fails typed naming OLLAMA_API_KEY and no other vendor", async () => {
    const { provider, missingKeys } = resolveRole(config, "generator", {
      env: { GOOGLE_EMBEDDING_API_KEY: "sk-google" },
    });
    expect(missingKeys).toEqual(["OLLAMA_API_KEY"]);
    // No wired candidate — the provider's modelId falls back to the role name rather
    // than pretending a vendor is wired.
    expect(provider.modelId).toBe("generator");

    const err = await runFail(provider.generate(PROMPT));
    expect(err.kind).toBe("bad_request");
    expect(err.message).toContain("OLLAMA_API_KEY");
    expect(err.message).not.toContain("GOOGLE_EMBEDDING_API_KEY");
  });

  it("resolves the decision role on the typed-question wire with the same key", () => {
    const resolved = resolveDecider(config, "decision", { env: { OLLAMA_API_KEY: "sk-ollama" } });
    expect(resolved.missingKeys).toEqual([]);
    expect(resolved.deciders.map((entry) => entry.modelId)).toEqual(["clef:27b"]);
  });
});

describe("the aggregator stays a selectable catalog vendor", () => {
  it("keeps it out of every default chain", () => {
    for (const [role, chain] of Object.entries(defaultRoleChains(loadProviderConfig()))) {
      expect(
        chain.some((key) => key.startsWith("openrouter")),
        `${role} defaults must not spend on the aggregator`,
      ).toBe(false);
    }
  });

  it("lets an assignment move the chat, embedding and decision roles to it", () => {
    const config = loadProviderConfig();
    const moved = applyRoleChains(config, {
      ...defaultRoleChains(config),
      generator: ["openrouter:google/gemini-3.8-flash"],
      embedder: ["openrouter:google/gemini-embedding-001"],
      decision: ["openrouter-decisions:perplexity/pplx-decider-v1.2-20261016"],
    });

    expect(resolveChain(moved, "generator")[0]?.vendorConfig.protocol).toBe("chat-completions");
    // The aggregator's embedding row names the corpus's own model at the corpus's width.
    expect(resolveChain(moved, "embedder")[0]?.modelConfig.dimensions).toBe(1536);
    const decision = resolveDecider(moved, "decision", {
      env: { OPENROUTER_API_KEY: "aggregator-key" },
    });
    expect(decision.deciders[0]?.modelId).toBe("perplexity/pplx-decider-v1.2-20261016");

    // The switch is data: the catalog's own chains still point at the defaults.
    expect(resolveChain(config, "generator")[0]?.vendor).toBe("ollama-cloud");
  });
});
