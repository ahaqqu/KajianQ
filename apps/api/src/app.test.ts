import { describe, expect, it, vi } from "vite-plus/test";
import { createApi } from "./app";
import {
  CHAT_MESSAGE_MAX_LENGTH,
  FEEDBACK_ANCHOR_STRING_MAX_LENGTH,
  FEEDBACK_CARRIER_MAX_LENGTH,
  FEEDBACK_FREE_TEXT_MAX_LENGTH,
  STORABLE_TEXT_PATTERN,
} from "@app/contracts";
import type { AssetFetcher } from "@app/hardening";
import { isAdminApiPath } from "./lib/admin-paths";
import { toOpenApiPath } from "./lib/openapi-path";
import { BODY_MAX_BYTES } from "./lib/body";
import {
  stringLeaves,
  unboundedStringLeaves,
  worstCaseBodyBytes,
  type OpenApiSchema,
} from "./test-utils/openapi-schema";

const { captureException } = vi.hoisted(() => ({
  captureException: vi.fn(),
}));

vi.mock("@sentry/bun", () => ({ captureException }));

const spaHtml = "<!doctype html><html><body>SPA</body></html>";

function mockAssets(): AssetFetcher {
  return {
    fetch: async (_request: Request) =>
      new Response(spaHtml, {
        status: 200,
        headers: { "content-type": "text/html" },
      }),
  };
}

const env = { ASSETS: mockAssets() };

const cspDefaults = [
  "default-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];

function assertSecurityHeaders(res: Response) {
  const csp = res.headers.get("Content-Security-Policy");
  expect(csp).toBeTruthy();
  for (const directive of cspDefaults) {
    expect(csp).toContain(directive);
  }
  expect(res.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(res.headers.get("X-Frame-Options")).toBe("SAMEORIGIN");
  expect(res.headers.get("Cross-Origin-Opener-Policy")).toBe("same-origin");
  expect(res.headers.get("Cross-Origin-Resource-Policy")).toBe("same-origin");
  expect(res.headers.get("Permissions-Policy")).toBe("camera=(), microphone=(), geolocation=()");
  expect(res.headers.get("Strict-Transport-Security")).toContain("max-age=");
}

type Doc = {
  openapi: string;
  info: { title: string };
  paths: Record<string, Record<string, Record<string, unknown>>>;
};

describe("createApi routes", () => {
  it("serves health with a correlation id", async () => {
    const res = await createApi().request("/v1/health", {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("X-Correlation-Id")).toBeTruthy();
    const body = (await res.json()) as { status: string; schemaVersion: number };
    expect(body.status).toBe("ok");
    expect(body.schemaVersion).toBe(1);
  });

  it("normalizes trailing slashes on /v1/health", async () => {
    const res = await createApi().request("/v1/health/", {}, env);
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toMatch(/\/v1\/health$/);
  });

  it("returns JSON 404 for unknown /v1/* paths", async () => {
    const res = await createApi().request("/v1/foo", {}, env);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("reflects the allowlisted request origin and rejects others", async () => {
    const corsEnv = { ...env, ALLOWED_ORIGINS: "http://localhost:8787" };
    const api = createApi();
    const ok = await api.request(
      "/v1/health",
      { headers: { Origin: "http://localhost:8787" } },
      corsEnv,
    );
    expect(ok.headers.get("Access-Control-Allow-Origin")).toBe("http://localhost:8787");
    const bad = await api.request(
      "/v1/health",
      { headers: { Origin: "https://evil.example" } },
      corsEnv,
    );
    expect(bad.headers.get("Access-Control-Allow-Origin")).not.toBe("https://evil.example");
  });

  it("blocks cross-origin requests when ALLOWED_ORIGINS is empty", async () => {
    const api = createApi();
    const res = await api.request(
      "/v1/health",
      { headers: { Origin: "https://evil.example" } },
      { ...env, ALLOWED_ORIGINS: "" },
    );
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("emits the shared security headers on API routes", async () => {
    const res = await createApi().request("/v1/health", {}, env);
    assertSecurityHeaders(res);
  });

  it("emits the shared security headers on the SPA root", async () => {
    const res = await createApi().request("/", {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    assertSecurityHeaders(res);
  });

  it("emits the shared security headers on a client-side route", async () => {
    const res = await createApi().request("/chat", {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
    assertSecurityHeaders(res);
  });

  it("serves content-hashed assets with immutable caching", async () => {
    const res = await createApi().request("/assets/index-CTkTHNJp.js", {}, env);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    assertSecurityHeaders(res);
  });
});

describe("generated OpenAPI doc", () => {
  async function getDoc(): Promise<{ api: ReturnType<typeof createApi>; doc: Doc }> {
    const api = createApi();
    const res = await api.request("/openapi.json", {}, env);
    expect(res.status).toBe(200);
    return { api, doc: (await res.json()) as Doc };
  }

  it("serves /openapi.json and /docs", async () => {
    const { doc } = await getDoc();
    expect(doc.openapi).toBe("3.1.0");
    expect(doc.info.title).toBe("KajianQ API");
    const docs = await createApi().request("/docs", {}, env);
    expect(docs.status).toBe(200);
    expect(docs.headers.get("content-type")).toContain("text/html");
  });

  it("covers every registered /v1 route exactly (no doc drift)", async () => {
    const { api, doc } = await getDoc();
    // Hono's route table uses `:param`; hono-openapi documents `{param}`, so
    // both sides normalize through the shared owner that
    // scripts/openapi-check.mjs also imports — the two checks agree.
    // The admin namespace lives under `/v1` but is excluded from the public
    // document (ADR-0064), so the registered set is filtered through the path
    // owner. The equality below is the real gate: the admin routes carry no
    // OpenAPI metadata, so a doc-side exclusion drift cannot hide there either.
    const registered = [
      ...new Set(
        api.routes
          .filter((r) => r.path.startsWith("/v1/") && !isAdminApiPath(r.path) && r.method !== "ALL")
          .map((r) => `${r.method} ${toOpenApiPath(r.path)}`),
      ),
    ].sort();
    expect(registered.length).toBeGreaterThan(0);
    const documented = Object.entries(doc.paths)
      .flatMap(([path, methods]) => Object.keys(methods).map((m) => `${m.toUpperCase()} ${path}`))
      .sort();
    expect(documented).toEqual(registered);
  });

  it("documents the chat message ceiling on the request body (#256)", async () => {
    const { doc } = await getDoc();
    // The limit lives on the API's documented surface, not only in the code:
    // a client reading /openapi.json sees the same ceiling the route enforces,
    // and the description says what an over-length message answers.
    const body = doc.paths["/v1/chat"]?.["post"]?.["requestBody"] as
      | {
          content: {
            "application/json": {
              schema: { properties: { message: { maxLength?: number; description?: string } } };
            };
          };
        }
      | undefined;
    const message = body?.content["application/json"].schema.properties.message;
    // The served bound and its unit, pinned as the document publishes them:
    // JSON Schema maxLength counts code points, so the parse must count the
    // same unit or a client trusts a body the route refuses.
    expect(message?.maxLength).toBe(2000);
    expect(message?.maxLength).toBe(CHAT_MESSAGE_MAX_LENGTH);
    expect(message?.description).toContain(`${CHAT_MESSAGE_MAX_LENGTH} code points`);
    expect(message?.description).toContain("invalid_request");
    // The trim/length rule is part of the documented surface too: a client must
    // not assume a body that trims to the ceiling is accepted.
    expect(message?.description).toContain("no trim");
  });

  it("documents the message storability rule as the pattern the route enforces (#535)", async () => {
    const { doc } = await getDoc();
    // JSON Schema has no form for the custom storage predicate the route runs,
    // so the rule reaches the document as a `pattern` — the form a schema-driven
    // client can read. Without it the body schema says a message the store
    // cannot hold is valid, and a client generated from /openapi.json sends one.
    const body = doc.paths["/v1/chat"]?.["post"]?.["requestBody"] as
      | {
          content: {
            "application/json": {
              schema: {
                properties: { message: { pattern?: string; description?: string } };
              };
            };
          };
        }
      | undefined;
    const message = body?.content["application/json"].schema.properties.message;
    // The published pattern is the contract's own source, not a copy of it.
    expect(message?.pattern).toBe(STORABLE_TEXT_PATTERN);

    const published = new RegExp(message?.pattern ?? "(?!)");
    // The body the fuzz generated as schema-compliant — unpaired surrogates and
    // U+0000 — is now excluded by the emitted document itself.
    expect(published.test("\ud95c\udce9\u00cc\u0000")).toBe(false);
    expect(published.test("\ud800")).toBe(false);
    expect(published.test("\u0000riba")).toBe(false);
    // The classes the contract still admits are still matched by the published
    // rule: control characters the store can hold, whitespace, astral text.
    for (const accepted of ["riba", "😀", "\u0001\u0007", " ", "؟!؟", "\u200b"]) {
      expect(published.test(accepted), JSON.stringify(accepted)).toBe(true);
    }
    // The description names the same two rejections the pattern expresses.
    expect(message?.description).toContain("U+0000");
    expect(message?.description).toContain("unpaired surrogate");
  });

  it("documents the sessionId's UUID format on the request body (#271)", async () => {
    const { doc } = await getDoc();
    // The format lives on the API's documented surface, not only in the code:
    // a client reading /openapi.json can see that a non-UUID sessionId is a
    // client error, not a server fault.
    const body = doc.paths["/v1/chat"]?.["post"]?.["requestBody"] as
      | {
          content: {
            "application/json": {
              schema: {
                properties: { sessionId: { format?: string; description?: string } };
              };
            };
          };
        }
      | undefined;
    const sessionId = body?.content["application/json"].schema.properties.sessionId;
    expect(sessionId?.format).toBe("uuid");
    expect(sessionId?.description).toContain("invalid_request");
    // The no-oracle half is published too: a well-formed unknown/foreign id
    // still answers the documented 404.
    expect(sessionId?.description).toContain("404");
  });

  it("bounds every string leaf in the feedback request and derives the budget from the walk", async () => {
    const { doc } = await getDoc();
    // The feedback request is a union of a thumb shape and a flag shape whose
    // anchor is itself a variant. The walk below is the audit: every string
    // leaf must publish a length bound or a named bounded format, so a new
    // field cannot reopen the 413 class by being absent from a hand-written
    // list.
    const body = doc.paths["/v1/feedback"]?.["post"]?.["requestBody"] as
      | { content: { "application/json": { schema: OpenApiSchema } } }
      | undefined;
    const schema = body?.content["application/json"].schema;
    expect(schema).toBeDefined();
    if (schema === undefined) return;

    const unbounded = unboundedStringLeaves(schema, ["uuid"]);
    expect(unbounded.map((leaf) => `${leaf.path} (${leaf.format ?? "no bound"})`)).toEqual([]);

    // The published caps reach every request role; the walk above is what makes
    // a future field redden, these pins keep today's fields on their values.
    const leaves = stringLeaves(schema);
    const anchorIds = leaves.filter((leaf) =>
      /\.anchor\.oneOf\[\d+\]\.properties\.id$/.test(leaf.path),
    );
    expect(anchorIds).toHaveLength(5);
    for (const leaf of anchorIds) {
      expect(leaf.maxLength, leaf.path).toBe(FEEDBACK_ANCHOR_STRING_MAX_LENGTH);
      expect(leaf.schema.description, leaf.path).toContain("code points");
    }
    const chainFields = leaves.filter((leaf) => /\.properties\.(grade|grader)$/.test(leaf.path));
    expect(chainFields).toHaveLength(2);
    for (const leaf of chainFields) {
      expect(leaf.maxLength, leaf.path).toBe(FEEDBACK_ANCHOR_STRING_MAX_LENGTH);
    }
    const carriers = leaves.filter((leaf) => leaf.path.endsWith(".properties.carrier"));
    expect(carriers).toHaveLength(4);
    for (const leaf of carriers) {
      expect(leaf.maxLength, leaf.path).toBe(FEEDBACK_CARRIER_MAX_LENGTH);
      expect(leaf.schema.description, leaf.path).toContain("code points");
    }
    const freeText = leaves.filter((leaf) => leaf.path.endsWith(".properties.freeText"));
    expect(freeText).toHaveLength(2);
    for (const leaf of freeText) {
      expect(leaf.maxLength, leaf.path).toBe(FEEDBACK_FREE_TEXT_MAX_LENGTH);
      expect(leaf.schema.description, leaf.path).toContain("code points");
    }
    // The request-only rejection sentence belongs to the request anchor, not to
    // the shared field description the response echo also publishes.
    const flag = (schema.anyOf ?? []).find(
      (shape) => shape.properties?.anchor?.oneOf !== undefined,
    );
    expect(flag?.properties?.anchor?.description).toContain("invalid_request");

    // The same walk derives the byte budget: every code point at its published
    // maxLength costs at most 12 escaped bytes, plus the key envelope. A new
    // unbounded field would make this throw before the ceiling could be lied
    // about.
    const worstCase = worstCaseBodyBytes(schema, ["uuid"]);
    expect(worstCase).toBeLessThan(BODY_MAX_BYTES);
    expect(BODY_MAX_BYTES).toBeGreaterThanOrEqual(2 * worstCase);
  });

  it("pins the response echo to the same published caps without the request-only sentence", async () => {
    const { doc } = await getDoc();
    const responses = doc.paths["/v1/feedback"]?.["post"]?.["responses"] as
      | Record<string, { content: { "application/json": { schema: OpenApiSchema } } }>
      | undefined;
    const schema = responses?.["200"]?.content["application/json"].schema;
    expect(schema).toBeDefined();
    if (schema === undefined) return;
    // The echo reuses the same pipes, so it must carry the same maxLength and
    // the role-neutral description — never the request's 400 sentence.
    const echoed = stringLeaves(schema).filter((leaf) =>
      /\.anchor\.anyOf\[0\]\.properties\.(id|carrier|grade|grader)$/.test(leaf.path),
    );
    expect(echoed.map((leaf) => leaf.path.split(".").pop())).toEqual([
      "id",
      "carrier",
      "grade",
      "grader",
    ]);
    for (const leaf of echoed) {
      const expected = leaf.path.endsWith(".carrier")
        ? FEEDBACK_CARRIER_MAX_LENGTH
        : FEEDBACK_ANCHOR_STRING_MAX_LENGTH;
      expect(leaf.maxLength, leaf.path).toBe(expected);
      expect(leaf.schema.description, leaf.path).toContain("code points");
      expect(leaf.schema.description, leaf.path).not.toContain("invalid_request");
    }
  });

  it("documents every body rejection the write routes can answer", async () => {
    const { doc } = await getDoc();
    // A status the route can return but the document omits is the drift the
    // staging fuzz reports as ST103. The body boundary answers 400 invalid_json/
    // invalid_encoding, 413 payload_too_large and 415 unsupported_media_type, so
    // both public write routes must publish all of them.
    for (const path of ["/v1/chat", "/v1/feedback"]) {
      const responses = doc.paths[path]?.["post"]?.["responses"] as
        | Record<string, { description?: string }>
        | undefined;
      expect(Object.keys(responses ?? {}), path).toEqual(
        expect.arrayContaining(["400", "413", "415"]),
      );
      expect(responses?.["400"]?.description, path).toContain("invalid_encoding");
      expect(responses?.["400"]?.description, path).toContain("invalid_json");
      expect(responses?.["400"]?.description, path).toContain("invalid_request");
      expect(responses?.["413"]?.description, path).toContain(`${BODY_MAX_BYTES}-byte`);
      expect(responses?.["413"]?.description, path).toContain("payload_too_large");
      expect(responses?.["415"]?.description, path).toContain("unsupported_media_type");
    }
  });

  it("publishes one body-rejection contract on both write routes", async () => {
    const { doc } = await getDoc();
    // One factory feeds both operations: the prose is byte-identical there, so
    // a hand-copied edit on either route — the drift the per-key rows above
    // cannot see — reddens this row. The error payload is the same `{ error }`
    // shape on both, published from each route's own contract schema.
    const responses = (path: string) =>
      (doc.paths[path]?.["post"]?.["responses"] ?? {}) as Record<
        string,
        { description?: string; content?: { "application/json"?: { schema?: unknown } } }
      >;
    const chat = responses("/v1/chat");
    const feedback = responses("/v1/feedback");
    for (const status of ["400", "413", "415"]) {
      expect(chat[status]?.description, status).toBe(feedback[status]?.description);
      expect(chat[status]?.content?.["application/json"]?.schema, status).toEqual(
        feedback[status]?.content?.["application/json"]?.schema,
      );
    }
  });
});
