import {
  AdminFeedbackExportSchema,
  AdminFeedbackItemSchema,
  AdminFeedbackListSchema,
  AdminFeedbackSummarySchema,
  AdminModelConfigSchema,
  AdminModelTestResultSchema,
  AdminSessionSchema,
  AdminTraceListSchema,
  AdminTraceDetailSchema,
  type AdminFeedbackItem,
  type AdminFeedbackList,
  type AdminFeedbackSummary,
  type AdminFeedbackReview,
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

/** The queue's filter and page, as URL values: the server parses and validates
 * them. An empty value means "not filtered", so it is never sent. */
export type AdminFeedbackQuery = {
  status?: string;
  category?: string;
  rating?: string;
  page?: string;
  pageSize?: string;
};

/** Every set dimension as a URL parameter, absent or empty ones omitted: the server
 * reads an absent parameter as its default, which "" is not. */
function querySuffix(query: Record<string, string | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined && value !== "") params.set(key, value);
  }
  return params.size === 0 ? "" : `?${params.toString()}`;
}

export async function fetchAdminTraces(
  query: AdminTraceQuery,
  signal?: AbortSignal,
): Promise<AdminTraceList> {
  const response = await adminRequest(`/traces${querySuffix(query)}`, { signal });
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

/** One page of the review queue, filtered and paged by the server. */
export async function fetchAdminFeedback(
  query: AdminFeedbackQuery,
  signal?: AbortSignal,
): Promise<AdminFeedbackList> {
  const response = await adminRequest(`/feedback${querySuffix(query)}`, { signal });
  return parseBody(response, AdminFeedbackListSchema);
}

/** The queue's aggregate: what is waiting, by state and by reason, over the whole
 * queue rather than the page on screen. */
export async function fetchAdminFeedbackSummary(
  signal?: AbortSignal,
): Promise<AdminFeedbackSummary> {
  const response = await adminRequest("/feedback/summary", { signal });
  return parseBody(response, AdminFeedbackSummarySchema);
}

/** Record the operator's decision. The answer is the updated row, so the caller
 * re-renders from the server's state rather than from its draft. */
export async function reviewAdminFeedback(
  csrfToken: string,
  id: string,
  review: AdminFeedbackReview,
): Promise<AdminFeedbackItem> {
  const response = await adminRequest(`/feedback/${encodeURIComponent(id)}/review`, {
    method: "POST",
    body: review,
    csrf: csrfToken,
  });
  return parseBody(response, AdminFeedbackItemSchema);
}

/** The name the queue's own download falls back to when the server sends no name. */
export const FEEDBACK_EXPORT_FALLBACK_NAME = "kajianq-feedback-export.json";

/** The suggested filename in a `Content-Disposition` header, or the queue's own.
 * Only the plain `filename` parameter is read: the route sends an ASCII name, so
 * the RFC 5987 `filename*` form is not interpreted here. The result is a name,
 * never a path. */
export function exportFilenameOf(header: string | null): string {
  const match = header === null ? null : /(?:^|;)\s*filename=(?:"([^"]*)"|([^;]*))/i.exec(header);
  const name = (match?.[1] ?? match?.[2] ?? "").trim();
  return name === "" ? FEEDBACK_EXPORT_FALLBACK_NAME : name.replace(/[\\/]/g, "_");
}

/**
 * The export as the file the browser saves: the response's bytes, named by its
 * `Content-Disposition`, plus the counts the document itself carries — the reports it
 * holds and whether it is a partial view of the filtered set.
 *
 * The bytes are parsed against the shared contract before they become a file: a
 * malformed export is an error the operator sees, never a document a reviewer
 * would trust. The original text ships unmodified — the export is the artifact,
 * so it is validated, not re-serialised.
 */
export async function fetchAdminFeedbackExport(
  query: AdminFeedbackQuery,
  signal?: AbortSignal,
): Promise<{ filename: string; count: number; total: number; truncated: boolean; json: string }> {
  const response = await adminRequest(`/feedback/export${querySuffix(query)}`, { signal });
  const json = await response.text();
  const parsed = v.parse(AdminFeedbackExportSchema, JSON.parse(json));
  return {
    filename: exportFilenameOf(response.headers.get("Content-Disposition")),
    count: parsed.count,
    total: parsed.total,
    truncated: parsed.truncated,
    json,
  };
}
