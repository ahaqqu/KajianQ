import {
  AdminModelConfigSchema,
  AdminModelTestResultSchema,
  AdminSessionSchema,
  AdminTraceListSchema,
  AdminTraceDetailSchema,
  type AdminModelConfig,
  type AdminModelConfigUpdate,
  type AdminModelTestRequest,
  type AdminModelTestResult,
  type AdminSession,
  type AdminTraceDetail,
  type AdminTraceList,
} from "@app/contracts";
import * as v from "valibot";

/**
 * The admin surface's client: `/v1/admin`, same-origin cookies, and the CSRF
 * header on the one write. The session is a cookie the browser holds (httpOnly),
 * so nothing here stores a token — and `credentials: "same-origin"` is what
 * carries it.
 *
 * Responses are parsed against the shared contracts before the UI sees them: an
 * admin screen that renders half a payload is a trap for the operator reading it,
 * so a shape mismatch is an error state, not a partially filled table.
 */
const ADMIN_BASE = "/v1/admin";

export class AdminClientError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The server's operator-readable refusal, when it sent one. Never content. */
    readonly detail?: string,
  ) {
    super(message);
    this.name = "AdminClientError";
  }
}

/** Read the refusal body a failed admin write may carry: a code plus an
 * operator-readable message naming roles and catalog keys, never content. */
async function refusalMessage(response: Response): Promise<string | undefined> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "message" in body) {
      const message = (body as { message?: unknown }).message;
      if (typeof message === "string" && message !== "") return message;
    }
  } catch {
    // A body that is not JSON is no message; the caller's generic copy covers it.
  }
  return undefined;
}

type RequestOptions = {
  method?: "GET" | "POST" | "PUT" | "DELETE";
  body?: unknown;
  csrf?: string;
  signal?: AbortSignal | undefined;
};

async function adminRequest(path: `/${string}`, options: RequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.csrf !== undefined) headers["X-CSRF-Token"] = options.csrf;
  const init: RequestInit = {
    method: options.method ?? "GET",
    credentials: "same-origin",
    headers,
    ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  };
  const response = await fetch(`${ADMIN_BASE}${path}`, init);
  if (!response.ok) {
    // The server answers every auth miss with the same 401 body; the status is all the
    // UI needs to show "signed out" rather than a reason that would narrow a guess. A
    // refused write may carry a message, which is the operator's only explanation.
    throw new AdminClientError(
      response.status,
      `admin request failed: ${response.status}`,
      await refusalMessage(response),
    );
  }
  return response;
}

async function parseBody<T>(response: Response, schema: v.GenericSchema<unknown, T>): Promise<T> {
  const body: unknown = await response.json();
  return v.parse(schema, body);
}

/** The session probe: also the CSRF bootstrap (the cookie and the token arrive here). */
/** The session probe's answer: whether a session cookie is live, plus the CSRF
 * token that must ride the next write. */
export type AdminSessionResponse = AdminSession;

export async function fetchAdminSession(signal?: AbortSignal): Promise<AdminSession> {
  const response = await adminRequest("/session", { signal });
  return parseBody(response, AdminSessionSchema);
}

export async function logIn(password: string, csrfToken: string): Promise<AdminSession> {
  const response = await adminRequest("/session", {
    method: "POST",
    body: { password },
    csrf: csrfToken,
  });
  return parseBody(response, AdminSessionSchema);
}

export async function logOut(csrfToken: string): Promise<void> {
  await adminRequest("/session", { method: "DELETE", csrf: csrfToken });
}

/** A filtered, server-paginated page. Every dimension is a URL parameter so a page
 * of results can be shared verbatim. */
export type AdminTraceQuery = {
  q?: string;
  from?: string;
  to?: string;
  intent?: string;
  model?: string;
  refused?: string;
  filterRelaxed?: string;
  minLatencyMs?: string;
  minCostMicroUsd?: string;
  page?: string;
  pageSize?: string;
};

export async function fetchAdminTraces(
  query: AdminTraceQuery,
  signal?: AbortSignal,
): Promise<AdminTraceList> {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, value);
  }
  const suffix = params.size === 0 ? "" : `?${params.toString()}`;
  const response = await adminRequest(`/traces${suffix}`, { signal });
  return parseBody(response, AdminTraceListSchema);
}

export async function fetchAdminTrace(id: string, signal?: AbortSignal): Promise<AdminTraceDetail> {
  const response = await adminRequest(`/traces/${encodeURIComponent(id)}`, { signal });
  return parseBody(response, AdminTraceDetailSchema);
}

/** The stable download URL: a plain GET, the session cookie is the whole credential,
 * and the response is the persisted artifact. Returned rather than fetched so the
 * caller can hand it to an anchor (the browser owns the download). */
export function adminRawTraceUrl(id: string): string {
  return `${ADMIN_BASE}/traces/${encodeURIComponent(id)}/raw`;
}

/** Every serving role's effective chain, each role's catalog default, and the catalog
 * the pickers choose from. A read; nothing here writes. */
export async function fetchAdminModelConfig(signal?: AbortSignal): Promise<AdminModelConfig> {
  const response = await adminRequest("/model-config", { signal });
  return parseBody(response, AdminModelConfigSchema);
}

/** Replace the deployment's serving assignment. The response is the new effective
 * config, so the caller re-renders from the server's answer rather than its draft. */
export async function saveAdminModelConfig(
  csrfToken: string,
  update: AdminModelConfigUpdate,
): Promise<AdminModelConfig> {
  const response = await adminRequest("/model-config", {
    method: "PUT",
    body: update,
    csrf: csrfToken,
  });
  return parseBody(response, AdminModelConfigSchema);
}

/** Reset every role to the catalog default. The DELETE still carries an empty JSON
 * object, which is the admin write boundary's one media type. */
export async function resetAdminModelConfig(csrfToken: string): Promise<AdminModelConfig> {
  const response = await adminRequest("/model-config", {
    method: "DELETE",
    body: {},
    csrf: csrfToken,
  });
  return parseBody(response, AdminModelConfigSchema);
}

/** Probe one candidate with one small synthetic call. A provider-side failure comes
 * back as a result, not a thrown error: the caller renders the reason in place. */
export async function testAdminModelCandidate(
  csrfToken: string,
  request: AdminModelTestRequest,
): Promise<AdminModelTestResult> {
  const response = await adminRequest("/model-config/test", {
    method: "POST",
    body: request,
    csrf: csrfToken,
  });
  return parseBody(response, AdminModelTestResultSchema);
}
