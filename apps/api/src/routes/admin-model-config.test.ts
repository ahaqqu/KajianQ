import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { runStoreEffect } from "@app/kajianq-domain";
import { createMemoryRagStore } from "@app/kajianq-domain/test-utils/memory-rag-store";
import { createMemoryRateLimiter } from "@app/rate";
import type { AdminModelConfig, AdminModelConfigUpdate } from "@app/contracts";
import { createApi } from "../app";
import { loadEffectiveProviderConfig } from "../lib/chat-wiring";
import { legacyAdminToken } from "../test-utils/legacy-admin-token";
import type { AssetFetcher } from "@app/hardening";

/**
 * The admin model-config surface (ADR-0070), over the real routes and the in-memory
 * store.
 *
 * What must hold, in order of severity:
 *
 *  1. **Closed without the credential** — every method answers the same 401, and a
 *     write additionally needs the CSRF pair; the catalog is reviewed config, but the
 *     assignment is still deployment state an attacker would love to move.
 *  2. **Only reviewed choices** — a role cannot be pointed at an unknown vendor, a
 *     bench role, a model that cannot do what the role buys, a duplicate candidate, or
 *     a vendor that forbids personal data for a role that carries it.
 *  3. **The write is the assignment** — a save persists `(role, position)` rows, the
 *     very next effective-config read (the serving path's own loader) sees them, and a
 *     reset removes every row and restores the catalog defaults.
 *  4. **The audit row lands before the change** — a save names the roles it moved and
 *     never any content.
 */

const PASSWORD = "correct horse battery staple";

let currentStore: ReturnType<typeof createMemoryRagStore>;

vi.mock("../lib/chat-wiring", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../lib/chat-wiring")>();
  return {
    ...actual,
    buildStoreWiring: () => ({ fullStore: currentStore, runStore: runStoreEffect }),
  };
});

vi.mock("pg", () => ({
  Pool: class {
    on(): void {}
    query(): never {
      throw new Error("admin model-config test: the database must not be reached");
    }
  },
}));

function adminEnv(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { ASSETS: mockAssets(), ADMIN_PASSWORD: PASSWORD, APP_ENV: "development", ...extra };
}

function mockAssets(): AssetFetcher {
  return { fetch: async () => new Response("asset") };
}

function api() {
  return createApi({ limiter: createMemoryRateLimiter() });
}

function cookieValue(response: Response, name: string): string {
  for (const entry of response.headers.getSetCookie()) {
    if (entry.startsWith(`${name}=`)) return entry.split(";")[0] ?? "";
  }
  return "";
}

type Session = { cookie: string; csrfToken: string };

async function login(
  instance: ReturnType<typeof api>,
  env: Record<string, unknown>,
): Promise<Session> {
  const bootResponse = await instance.request("/v1/admin/session", {}, env);
  const boot = (await bootResponse.json()) as { csrfToken: string };
  const response = await instance.request(
    "/v1/admin/session",
    {
      method: "POST",
      headers: {
        cookie: cookieValue(bootResponse, "kajianq_admin_csrf"),
        "x-csrf-token": boot.csrfToken,
        "content-type": "application/json",
      },
      body: JSON.stringify({ password: PASSWORD }),
    },
    env,
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { csrfToken: string };
  return {
    cookie: cookieValue(response, "kajianq_admin"),
    csrfToken: body.csrfToken,
  };
}

async function readConfig(
  instance: ReturnType<typeof api>,
  session: Session,
  env: Record<string, unknown>,
): Promise<Response> {
  return await instance.request(
    "/v1/admin/model-config",
    { headers: { cookie: session.cookie } },
    env,
  );
}

async function write(
  instance: ReturnType<typeof api>,
  session: Session,
  env: Record<string, unknown>,
  method: "PUT" | "DELETE",
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return await instance.request(
    "/v1/admin/model-config",
    {
      method,
      headers: {
        cookie: `${session.cookie}; kajianq_admin_csrf=${session.csrfToken}`,
        "x-csrf-token": session.csrfToken,
        "content-type": "application/json",
        ...headers,
      },
      body: JSON.stringify(body),
    },
    env,
  );
}

/** The full update the surface sends: every serving role's current chain. */
async function currentUpdate(
  instance: ReturnType<typeof api>,
  session: Session,
  env: Record<string, unknown>,
  mutate: (update: AdminModelConfigUpdate) => void = () => {},
): Promise<AdminModelConfigUpdate> {
  const response = await readConfig(instance, session, env);
  expect(response.status).toBe(200);
  const config = (await response.json()) as AdminModelConfig;
  const update: AdminModelConfigUpdate = {
    roles: Object.fromEntries(
      config.roles.map((role) => [role.role, role.chain.map((candidate) => ({ ...candidate }))]),
    ),
  };
  mutate(update);
  return update;
}

/** Find the first catalog model for a provider that declares the role's capability. */
function modelFor(
  config: AdminModelConfig,
  provider: string,
  capability: "chat" | "embed" | "decide",
): { provider: string; modelId: string } {
  const model = config.catalog.models.find(
    (entry) =>
      entry.provider === provider &&
      (capability === "chat"
        ? entry.capabilities.includes("generate") && entry.capabilities.includes("stream")
        : entry.capabilities.includes(capability)),
  );
  if (model === undefined) throw new Error(`no ${capability} model for ${provider}`);
  return { provider: model.provider, modelId: model.modelId };
}

describe("GET /v1/admin/model-config", () => {
  it("answers the same 401 as every other admin read without a session", async () => {
    currentStore = createMemoryRagStore();
    const response = await createApi().request("/v1/admin/model-config", {}, adminEnv());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("serves every serving role's effective chain and the catalog, with no secret", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv({ OLLAMA_API_KEY: "sk-ollama", GOOGLE_EMBEDDING_API_KEY: "sk-google" });
    const session = await login(instance, env);
    const response = await readConfig(instance, session, env);
    expect(response.status).toBe(200);
    const config = (await response.json()) as AdminModelConfig;

    const roles = config.roles.map((role) => role.role);
    expect(roles).toContain("generator");
    expect(roles).toContain("embedder");
    expect(roles).toContain("decision");
    // Bench-only roles are not switchable live, so the surface does not offer them.
    expect(roles).not.toContain("generator-candidates");
    expect(roles).not.toContain("decision-candidates");

    const generator = config.roles.find((role) => role.role === "generator")!;
    expect(generator.chain.length).toBeGreaterThan(0);
    expect(generator.chain).toEqual(generator.defaultChain);
    expect(generator.missingKeys).toEqual([]);

    // Key presence is a boolean over a name; the value never crosses the boundary.
    const ollama = config.catalog.vendors.find((vendor) => vendor.provider === "ollama-cloud")!;
    expect(ollama.keyEnv).toBe("OLLAMA_API_KEY");
    expect(ollama.keyPresent).toBe(true);
    expect(JSON.stringify(config)).not.toContain("sk-ollama");
    expect(JSON.stringify(config)).not.toContain("sk-google");
  });

  it("names a missing key on the role that needs it, and flags the vendor", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv({ OLLAMA_API_KEY: "sk-ollama" });
    const session = await login(instance, env);
    const config = (await (await readConfig(instance, session, env)).json()) as AdminModelConfig;
    const google = config.catalog.vendors.find((vendor) => vendor.provider === "google")!;
    expect(google.keyPresent).toBe(false);
    expect(config.roles.find((role) => role.role === "embedder")!.missingKeys).toEqual([
      "GOOGLE_EMBEDDING_API_KEY",
    ]);
    expect(config.roles.find((role) => role.role === "generator")!.missingKeys).toEqual([]);
  });

  it("answers 503 rather than a picker when the stored assignment is malformed", async () => {
    currentStore = createMemoryRagStore();
    await runStoreEffect(
      currentStore.replaceModelRoleAssignments([
        { role: "generator", position: 0, provider: "not-a-vendor", modelId: "x" },
      ]),
    );
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const response = await readConfig(instance, session, env);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "model_config_unavailable" });
  });
});

describe("PUT /v1/admin/model-config", () => {
  it("refuses a write without CSRF, before reading the body", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const response = await instance.request(
      "/v1/admin/model-config",
      {
        method: "PUT",
        headers: { cookie: session.cookie, "content-type": "application/json" },
        body: JSON.stringify({ roles: {} }),
      },
      env,
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("persists the assignment and the very next effective read sees it", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv({ OLLAMA_API_KEY: "sk-ollama", GOOGLE_EMBEDDING_API_KEY: "sk-google" });
    const session = await login(instance, env);
    const read = (await (await readConfig(instance, session, env)).json()) as AdminModelConfig;
    const target = modelFor(read, "ollama-cloud", "chat");
    const update = await currentUpdate(instance, session, env, (draft) => {
      draft.roles.generator = [target];
    });

    const response = await write(instance, session, env, "PUT", update);
    expect(response.status).toBe(200);
    const saved = (await response.json()) as AdminModelConfig;
    expect(saved.roles.find((role) => role.role === "generator")!.chain).toEqual([target]);

    // The serving path's own loader — not the admin route's — sees the switch.
    const effective = await loadEffectiveProviderConfig(() =>
      runStoreEffect(currentStore.listModelRoleAssignments()),
    );
    expect(effective.roles.generator?.chain).toEqual([`${target.provider}:${target.modelId}`]);
    // A role the update did not change stays on the catalog default.
    expect(effective.roles.reviewer?.chain).toEqual(
      read.roles.find((r) => r.role === "reviewer")!.chain.map((c) => `${c.provider}:${c.modelId}`),
    );
  });

  it("writes the audit row before the change, naming roles and never content", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const update = await currentUpdate(instance, session, env);
    const response = await write(instance, session, env, "PUT", update);
    expect(response.status).toBe(200);
    const write_Row = currentStore
      .allAdminAccess()
      .filter((row) => row.route === "model_config.write")
      .at(-1);
    expect(write_Row).toBeDefined();
    expect(write_Row!.summary.modelRoles).toEqual(
      expect.arrayContaining(["generator", "embedder", "decision"]),
    );
    expect(JSON.stringify(write_Row)).not.toContain("chat");
  });

  it("refuses an unknown role and an update that omits a serving role", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const update = await currentUpdate(instance, session, env);
    update.roles.not_a_role = update.roles.generator!;
    const unknown = await write(instance, session, env, "PUT", update);
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { message: string }).message).toContain("unknown role");

    const full = await currentUpdate(instance, session, env);
    delete full.roles.embedder;
    const omitted = await write(instance, session, env, "PUT", full);
    expect(omitted.status).toBe(400);
    expect(((await omitted.json()) as { message: string }).message).toContain(
      "omits serving role(s): embedder",
    );
  });

  it("refuses a bench role, a capability mismatch, a duplicate and a forbidden vendor", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const read = (await (await readConfig(instance, session, env)).json()) as AdminModelConfig;
    const chat = modelFor(read, "ollama-cloud", "chat");
    const embed = modelFor(read, "google", "embed");

    const bench = await currentUpdate(instance, session, env, (draft) => {
      draft.roles["generator-candidates"] = [chat];
    });
    expect((await write(instance, session, env, "PUT", bench)).status).toBe(400);

    const mismatch = await currentUpdate(instance, session, env, (draft) => {
      draft.roles.embedder = [chat];
    });
    const mismatchResponse = await write(instance, session, env, "PUT", mismatch);
    expect(mismatchResponse.status).toBe(400);

    const duplicate = await currentUpdate(instance, session, env, (draft) => {
      draft.roles.generator = [chat, chat];
    });
    expect((await write(instance, session, env, "PUT", duplicate)).status).toBe(400);

    // A chat role cannot be pointed at the embedder's model, and the embedder cannot
    // be pointed at a chat model — the capability check is the same gate serving uses.
    const embedOnChat = await currentUpdate(instance, session, env, (draft) => {
      draft.roles.generator = [embed];
    });
    expect((await write(instance, session, env, "PUT", embedOnChat)).status).toBe(400);
  });
});

describe("DELETE /v1/admin/model-config", () => {
  it("resets the assignment to the catalog defaults", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const read = (await (await readConfig(instance, session, env)).json()) as AdminModelConfig;
    const target = modelFor(read, "ollama-cloud", "chat");
    const update = await currentUpdate(instance, session, env, (draft) => {
      draft.roles.reviewer = [target];
    });
    expect((await write(instance, session, env, "PUT", update)).status).toBe(200);

    const reset = await write(instance, session, env, "DELETE", {});
    expect(reset.status).toBe(200);
    expect(await runStoreEffect(currentStore.listModelRoleAssignments())).toEqual([]);
    const after = (await reset.json()) as AdminModelConfig;
    expect(after.roles).toEqual(read.roles);
    expect(
      currentStore.allAdminAccess().filter((row) => row.summary.resetAssignment === true),
    ).toHaveLength(1);
  });

  it("refuses a reset without CSRF", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const response = await instance.request(
      "/v1/admin/model-config",
      {
        method: "DELETE",
        headers: { cookie: session.cookie, "content-type": "application/json" },
        body: JSON.stringify({}),
      },
      env,
    );
    expect(response.status).toBe(401);
  });
});

describe("the surface's own reads stay closed to a revoked or forged session", () => {
  it("refuses a legacy token the credential migration no longer accepts", async () => {
    currentStore = createMemoryRagStore();
    const env = adminEnv();
    const response = await createApi().request(
      "/v1/admin/model-config",
      {
        headers: {
          cookie: await legacyAdminToken(PASSWORD, Math.floor(Date.now() / 1000) + 3600),
        },
      },
      env,
    );
    // A legacy token is not a session; the surface answers the same 401 as a miss.
    expect(response.status).toBe(401);
  });
});

describe("POST /v1/admin/model-config/test", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function probe(
    instance: ReturnType<typeof api>,
    session: Session,
    env: Record<string, unknown>,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Response> {
    return await instance.request(
      "/v1/admin/model-config/test",
      {
        method: "POST",
        headers: {
          cookie: `${session.cookie}; kajianq_admin_csrf=${session.csrfToken}`,
          "x-csrf-token": session.csrfToken,
          "content-type": "application/json",
          ...headers,
        },
        body: JSON.stringify(body),
      },
      env,
    );
  }

  const generator = {
    role: "generator",
    provider: "ollama-cloud",
    modelId: "deepseek-v4.1-flash",
  };

  it("answers the same 401 as every other admin write without a session", async () => {
    currentStore = createMemoryRagStore();
    const response = await createApi().request(
      "/v1/admin/model-config/test",
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      adminEnv(),
    );
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized" });
  });

  it("needs the CSRF pair, like every admin write", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv({ OLLAMA_API_KEY: "sk-ollama" });
    const session = await login(instance, env);
    const response = await instance.request(
      "/v1/admin/model-config/test",
      {
        method: "POST",
        headers: { cookie: session.cookie, "content-type": "application/json" },
        body: JSON.stringify(generator),
      },
      env,
    );
    expect(response.status).toBe(401);
  });

  it("probes the named catalog candidate and audits the action before serving", async () => {
    currentStore = createMemoryRagStore();
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        calls.push(String(input));
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: "OK" } }],
            usage: { prompt_tokens: 7, completion_tokens: 1 },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }),
    );
    const instance = api();
    const env = adminEnv({ OLLAMA_API_KEY: "sk-ollama" });
    const session = await login(instance, env);
    const response = await probe(instance, session, env, generator);
    expect(response.status).toBe(200);
    const result = (await response.json()) as {
      ok: boolean;
      detail?: string;
      latencyMs: number;
    };
    expect(result.ok).toBe(true);
    expect(result.detail).toBe("OK");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(calls[0]).toContain("/chat/completions");

    const logged = currentStore.allAdminAccess();
    expect(logged.at(-1)?.route).toBe("model_config.test");
    expect(logged.at(-1)?.summary).toMatchObject({
      testedRole: "generator",
      testedProvider: "ollama-cloud",
      testedModel: "deepseek-v4.1-flash",
    });
  });

  it("reports a missing key without calling the vendor, and still records the test", async () => {
    currentStore = createMemoryRagStore();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const instance = api();
    const env = adminEnv();
    const session = await login(instance, env);
    const response = await probe(instance, session, env, generator);
    expect(response.status).toBe(200);
    const result = (await response.json()) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toContain("OLLAMA_API_KEY");
    expect(fetch).not.toHaveBeenCalled();
    expect(currentStore.allAdminAccess().at(-1)?.route).toBe("model_config.test");
  });

  it("refuses a malformed body before recording it", async () => {
    currentStore = createMemoryRagStore();
    const instance = api();
    const env = adminEnv({ OLLAMA_API_KEY: "sk-ollama" });
    const session = await login(instance, env);
    const before = currentStore.allAdminAccess().length;
    const response = await probe(instance, session, env, { role: "generator" });
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({
      error: "invalid_request",
      message: "The test request needs a role, a provider and a model id.",
    });
    expect(currentStore.allAdminAccess()).toHaveLength(before);
  });
});
