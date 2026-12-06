import { createBdd } from "playwright-bdd";
import { expect, type Page } from "@playwright/test";

/**
 * Admin model-roles BDD.
 *
 * The sign-in is REAL (shared with the trace feature's steps): the page's probe, the
 * CSRF bootstrap, the credential check against `ADMIN_PASSWORD` and the cookie all run
 * against the serving API. Only the model-config document is stubbed, because the e2e
 * host has no database — the route's guard, its validation and its persistence are
 * covered by `admin-model-config.test.ts` and the real-Postgres suite.
 *
 * The stub keeps the one property the page depends on: a write's response is the new
 * effective config, so the page re-renders from the server's answer rather than its
 * draft. A refused write answers the same shape the real 400 does, message included.
 */

const { Given, When, Then } = createBdd();

type Candidate = { provider: string; modelId: string };
type Role = {
  role: string;
  capability: "chat" | "embed" | "decide";
  personalData: boolean;
  chain: Candidate[];
  defaultChain: Candidate[];
  missingKeys: string[];
};
type Config = {
  roles: Role[];
  catalog: {
    vendors: {
      provider: string;
      keyEnv: string;
      keyPresent: boolean;
      freeTier: boolean;
      personalDataAllowed: boolean;
    }[];
    models: {
      provider: string;
      modelId: string;
      capabilities: string[];
      dimensions?: number;
      priceMicroUsdPerMTok: { in: number; out: number };
    }[];
  };
};

const DEFAULTS: Config = {
  roles: [
    {
      role: "decision",
      capability: "decide",
      personalData: true,
      chain: [{ provider: "ollama-cloud-decisions", modelId: "clef:27b" }],
      defaultChain: [{ provider: "ollama-cloud-decisions", modelId: "clef:27b" }],
      missingKeys: [],
    },
    {
      role: "embedder",
      capability: "embed",
      personalData: true,
      chain: [{ provider: "google", modelId: "gemini-embedding-001" }],
      defaultChain: [{ provider: "google", modelId: "gemini-embedding-001" }],
      missingKeys: ["GOOGLE_EMBEDDING_API_KEY"],
    },
    {
      role: "generator",
      capability: "chat",
      personalData: true,
      chain: [{ provider: "ollama-cloud", modelId: "deepseek-v4.1-flash" }],
      defaultChain: [{ provider: "ollama-cloud", modelId: "deepseek-v4.1-flash" }],
      missingKeys: [],
    },
  ],
  catalog: {
    vendors: [
      {
        provider: "google",
        keyEnv: "GOOGLE_EMBEDDING_API_KEY",
        keyPresent: false,
        freeTier: false,
        personalDataAllowed: true,
      },
      {
        provider: "ollama-cloud",
        keyEnv: "OLLAMA_API_KEY",
        keyPresent: true,
        freeTier: false,
        personalDataAllowed: true,
      },
      {
        provider: "ollama-cloud-decisions",
        keyEnv: "OLLAMA_API_KEY",
        keyPresent: true,
        freeTier: false,
        personalDataAllowed: true,
      },
      {
        provider: "openrouter",
        keyEnv: "OPENROUTER_API_KEY",
        keyPresent: false,
        freeTier: false,
        personalDataAllowed: true,
      },
    ],
    models: [
      {
        provider: "google",
        modelId: "gemini-embedding-001",
        capabilities: ["embed"],
        dimensions: 1536,
        priceMicroUsdPerMTok: { in: 150_000, out: 0 },
      },
      {
        provider: "ollama-cloud",
        modelId: "deepseek-v4.1-flash",
        capabilities: ["generate", "stream"],
        priceMicroUsdPerMTok: { in: 300_000, out: 1_200_000 },
      },
      {
        provider: "ollama-cloud",
        modelId: "glm-5.3",
        capabilities: ["generate", "stream"],
        priceMicroUsdPerMTok: { in: 1_400_000, out: 4_400_000 },
      },
      {
        provider: "ollama-cloud-decisions",
        modelId: "clef:27b",
        capabilities: ["decide"],
        priceMicroUsdPerMTok: { in: 240_000, out: 0 },
      },
      {
        provider: "openrouter",
        modelId: "google/gemini-3.8-flash",
        capabilities: ["generate", "stream", "decide"],
        priceMicroUsdPerMTok: { in: 825_000, out: 4_125_000 },
      },
    ],
  },
};

/** Per-scenario stub state: reset by the Background step. */
let current: Config = structuredClone(DEFAULTS);
let refuseNext = false;

async function stubModelConfig(page: Page): Promise<void> {
  await page.route("**/v1/admin/model-config/test", async (route) => {
    const body = route.request().postDataJSON() as Candidate & { role: string };
    const vendor = current.catalog.vendors.find((entry) => entry.provider === body.provider);
    if (vendor !== undefined && !vendor.keyPresent) {
      await route.fulfill({
        json: {
          ok: false,
          provider: body.provider,
          modelId: body.modelId,
          latencyMs: 0,
          error: `The key ${vendor.keyEnv} is not set on this server.`,
        },
      });
      return;
    }
    await route.fulfill({
      json: {
        ok: true,
        provider: body.provider,
        modelId: body.modelId,
        latencyMs: 42,
        detail: body.role === "embedder" ? "1536 dimensions" : "OK",
        costMicroUsd: 3,
      },
    });
  });
  await page.route("**/v1/admin/model-config", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      await route.fulfill({ json: current });
      return;
    }
    if (request.method() === "DELETE") {
      current = structuredClone(DEFAULTS);
      await route.fulfill({ json: current });
      return;
    }
    // PUT: the real route replaces the whole assignment and answers with the new
    // effective config, so the stub applies the body to its default chains.
    if (refuseNext) {
      refuseNext = false;
      await route.fulfill({
        status: 400,
        json: {
          error: "invalid_request",
          message:
            'role "generator" needs a chat model, "google:gemini-embedding-001" does not declare it',
        },
      });
      return;
    }
    const body = request.postDataJSON() as {
      roles: Record<string, Candidate[]>;
    };
    current = {
      ...current,
      roles: current.roles.map((role) => ({
        ...role,
        chain: body.roles[role.role] ?? role.chain,
      })),
    };
    await route.fulfill({ json: current });
  });
}

Given("the admin model catalog is stubbed", async ({ page }) => {
  current = structuredClone(DEFAULTS);
  refuseNext = false;
  await stubModelConfig(page);
  // The sign-in step's proof is the trace list, which the page renders on its default
  // tab. One row is enough — the list's testid appears with it — and this feature never
  // opens it.
  await page.route("**/v1/admin/traces**", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            traceId: "11111111-1111-4111-8111-111111111111",
            messageId: "22222222-2222-4222-8222-222222222222",
            createdAt: 1_700_000_000_000,
            question: "Apa itu ayat kursi?",
            answer: "Ayat kursi adalah QS. 2:255.",
            intent: "ruling",
            models: [],
            refused: false,
            filterRelaxed: false,
            totals: { tokensIn: 0, tokensOut: 0, latencyMs: 0, costMicroUsd: 0, estimated: false },
          },
        ],
        page: 1,
        pageSize: 20,
        total: 1,
      },
    }),
  );
});

When("I open the Models tab", async ({ page }) => {
  await page.getByTestId("admin-tab-models").click();
  await expect(page.getByTestId("admin-model-config")).toBeVisible();
});

Then("I see the generator role on its current model", async ({ page }) => {
  await expect(page.getByTestId("admin-model-role-generator")).toContainText("deepseek-v4.1-flash");
});

Then("I see every serving role the catalog declares", async ({ page }) => {
  const roles = page.locator('[data-testid^="admin-model-role-"]');
  await expect(roles).toHaveCount(3);
  await expect(page.getByTestId("admin-model-role-embedder")).toContainText("embedding");
  await expect(page.getByTestId("admin-model-role-decision")).toContainText(/decision|keputusan/);
});

Then("I see the embedder's missing key warning", async ({ page }) => {
  await expect(page.getByTestId("admin-model-missing-embedder")).toContainText(
    "GOOGLE_EMBEDDING_API_KEY",
  );
});

When(
  "I choose provider {string} for the {word} role",
  async ({ page }, provider: string, role: string) => {
    await page.getByTestId(`admin-model-provider-${role}-0`).selectOption(provider);
  },
);

When("I choose {string} for the {word} role", async ({ page }, modelId: string, role: string) => {
  await page.getByTestId(`admin-model-model-${role}-0`).selectOption({ label: modelId });
});

When("I test the {word} role's current candidate", async ({ page }, role: string) => {
  await page.getByTestId(`admin-model-test-${role}-0`).click();
});

Then("the {word} role's test reports it works", async ({ page }, role: string) => {
  await expect(page.getByTestId(`admin-model-test-status-${role}-0`)).toContainText(
    /Works|Berfungsi/,
  );
});

Then(
  "the {word} role's test reports a failure naming {string}",
  async ({ page }, role: string, key: string) => {
    const status = page.getByTestId(`admin-model-test-status-${role}-0`);
    await expect(status).toContainText(/Failed|Gagal/);
    await expect(status).toContainText(key);
  },
);

When("I save the model roles", async ({ page }) => {
  await page.getByTestId("admin-model-save").click();
});

Then("I am told the model roles were saved", async ({ page }) => {
  await expect(page.getByTestId("admin-model-status")).toContainText(/Saved\.|Tersimpan\./);
});

Then("the {word} role's provider is {string}", async ({ page }, role: string, provider: string) => {
  await expect(page.getByTestId(`admin-model-provider-${role}-0`)).toHaveValue(provider);
});

Then(
  "the {word} role says the {string} key is missing",
  async ({ page }, role: string, key: string) => {
    await expect(page.getByTestId(`admin-model-key-missing-${role}-0`)).toContainText(key);
  },
);

Then("the {word} role serves {string}", async ({ page }, role: string, modelId: string) => {
  const select = page.getByTestId(`admin-model-model-${role}-0`);
  await expect(select).toHaveValue(
    new RegExp(`:${modelId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
  );
});

When("the next save is refused", async () => {
  refuseNext = true;
});

Then("I am told the change was refused", async ({ page }) => {
  await expect(page.getByTestId("admin-model-status")).toHaveAttribute("role", "alert");
  await expect(page.getByTestId("admin-model-status")).toContainText("needs a chat model");
});

When("I reset the model roles", async ({ page }) => {
  await page.getByTestId("admin-model-reset").click();
});

Then("I am asked to confirm the reset", async ({ page }) => {
  await expect(page.getByTestId("admin-model-reset")).toHaveText(
    /Confirm reset|Konfirmasi pengembalian/,
  );
});

When("I confirm the reset", async ({ page }) => {
  await page.getByTestId("admin-model-reset").click();
});

Then("I am told the model roles were reset", async ({ page }) => {
  await expect(page.getByTestId("admin-model-status")).toContainText(
    /Reset to the catalog defaults\.|Dikembalikan ke bawaan katalog\./,
  );
});
