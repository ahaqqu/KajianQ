import { newRouter } from "../lib/guard";
import {
  answerFramesFor,
  authGuard,
  buildChatWiringForStore,
  buildStoreWiring,
  chunkFetcher,
  narratorFetcher,
  sseFrame,
  traceRefused,
  wiringOr503,
  wiringOr503Async,
  type ChatWiring,
} from "../lib/chat-wiring";
import { CHAT_OPENAPI_DESCRIPTION, parseChatRequest } from "../lib/chat-openapi";
import { createLogger, type ChatMessage } from "@app/infra";
import { runChatPipelinePromise, type ChatPipelineDeps } from "@app/kajianq-domain";

/** The route's env, widened with the provider-key bindings the wiring reads. */
type ChatEnv = import("../env").ApiEnv["Bindings"] & Record<string, string | undefined>;

/** How many prior turns of a session ride the prompt (follow-up context). */
const HISTORY_LIMIT = 10;
/**
 * POST /v1/chat: the guarded, SSE-streamed chat surface. Validates the
 * body, resolves auth, creates the session, persists the user message, loads
 * the session's prior turns for follow-up context, runs the KajianQ pipeline
 * through the engine runner, persists the answer trace + assistant message,
 * and streams the answer to the client. Every LLM call's cost lands on the
 * persisted trace (traceability rule 4) — the route never hand-assembles one
 * (ADR-0021). Effect bridging goes through the domain's promise runner and
 * the wiring's store bridge — no direct effect runtime import here (ADR-0027
 * decision 3).
 *
 * Streaming and the citation gate (the ordering that matters): generation
 * streams from the vendor through `Provider.stream`, so the answer is never
 * buffered inside a single vendor round-trip, and the route re-emits the
 * vendor's own delta sequence on the wire. The reviewer still sees the
 * *complete* answer before any of it is delivered — the citation invariant is
 * checked on the whole text — and a refused answer discards the vendor deltas
 * entirely: the wire carries the plain refusal as ordinary `delta` frames
 * (there is no separate `refusal` event type — the refusal signal lives on the
 * trace's `refusal` event, which the eval harness reads). A fabricated citation
 * therefore never reaches the user as an answer, only as a refusal.
 *
 * The trade-off, stated plainly: this gives up time-to-first-token (deltas
 * are replayed after validation rather than as they arrive) in exchange for
 * never putting an unvalidated citation on the wire — the correct side of the
 * trade for a product whose primary stated risk is hallucinated religious
 * content. It is recorded in SPECS §3.3.
 */
export const chatRoutes = newRouter().post("/v1/chat", CHAT_OPENAPI_DESCRIPTION, async (c) => {
  const env = c.env as ChatEnv;
  const logger = createLogger({
    service: "api",
    route: "chat",
    correlationId: c.get("correlationId"),
  });
  // The store-only wiring first: it is what authentication reads, and it touches no
  // provider. The provider roles are resolved only AFTER the request authenticates, so
  // an anonymous request never reaches the model assignment.
  const storeWiring = wiringOr503(() => buildStoreWiring(env), logger, "chat_not_configured");
  if ("response" in storeWiring) return storeWiring.response;

  const bodyParse = await parseChatRequest(c.req.raw, logger);
  // The rejection carries its own status (400 invalid_json/invalid_encoding/
  // invalid_request, 413 payload_too_large, 415 unsupported_media_type), so
  // the route cannot map the same code differently.
  if (!bodyParse.success) return c.json({ error: bodyParse.error }, bodyParse.status);
  const req = bodyParse.output;

  const store = storeWiring.wiring.fullStore;
  const unauthorized = await authGuard(c, store);
  if (unauthorized !== undefined) return unauthorized;
  const { userId } = c.get("authed");

  // Now resolve the provider roles: the shared wiring→503 posture, and the async form
  // reads the deployment's model assignment from the store, so an admin save applies to
  // the very next request without a restart.
  let wiring: ChatWiring;
  {
    const resolved = await wiringOr503Async(
      () => buildChatWiringForStore(env, store, logger),
      logger,
      "chat_not_configured",
    );
    if ("response" in resolved) return resolved.response;
    wiring = resolved.wiring;
  }

  // Session + user message, via the store seam (promise-shaped bridge).
  // An explicitly supplied sessionId appends to that session (validated to
  // belong to the authenticated user); absent = a new session. The body
  // contract has already rejected a non-UUID id (400 invalid_request above,
  // before auth or the store), so the seam is never handed a value its `uuid`
  // column cannot cast; a well-formed unknown or foreign UUID stays the
  // documented 404, indistinguishable from one that does not exist.
  const runStore = wiring.runStore;
  let sessionId = req.sessionId ?? null;
  if (sessionId !== null) {
    const owner = (await runStore(store.getChatSessionUser(sessionId))) as string | null;
    if (owner !== userId) {
      return c.json({ error: "invalid_request" }, 404);
    }
  } else {
    sessionId = (await runStore(store.createChatSession({ userId }))) as string;
  }

  // Follow-up context: the session's prior turns, loaded BEFORE this question
  // is persisted so the current message is not duplicated into its own
  // history. A history-read failure is not fatal — the question is still
  // answerable single-turn — but it is logged, never silently swallowed.
  const history = await loadHistory(store, runStore, sessionId, logger);

  await runStore(store.insertChatMessage({ sessionId, role: "user", content: req.message }));

  // The answer's message id is minted ONCE and written to both rows: the
  // assistant message's `chat_messages.id` and its trace's `message_id`. That
  // is what makes the stream's `meta.messageId`, the structured frames and the
  // rehydrated transcript's message `id` one joinable value (ADR-0056); a
  // second mint here would silently split that identity again. The store
  // returns the id's canonical form, and THAT is what the stream carries: a
  // caller-supplied spelling (a re-cased uuid) must not put one spelling on
  // the wire and another in the row it names.
  const answerMessageId = crypto.randomUUID();
  const traceId = crypto.randomUUID();

  // Vendor deltas as they are produced. They are replayed only after the
  // reviewer validated the complete answer (see the module comment).
  const deltas: string[] = [];

  const answer = await runChatPipelinePromise(
    // Typed as the domain's own deps shape so the literal is compile-checked —
    // no `as Parameters<…>` cast to hide a rename.
    {
      ...wiring.pipeline,
      language: req.language ?? "id",
      ...(history.length > 0 ? { history } : {}),
      onDelta: (delta: string) => deltas.push(delta),
    } satisfies ChatPipelineDeps,
    { text: req.message },
    {},
    {
      traceId,
      onFailedTrace: (trace) => {
        // A failed run's trace still persists (traceability guardrail);
        // persistence failure here must not mask the pipeline error — it is
        // logged (structured, with the correlation id) so a lost trace is never
        // silent.
        void runStore(store.insertAnswerTrace({ messageId: answerMessageId, userId, trace })).catch(
          (err: unknown) => {
            logger.warn("answer_trace.persist_failed", {
              messageId: answerMessageId,
              traceId: trace.id,
              error: err instanceof Error ? err.message : String(err),
            });
          },
        );
      },
    },
  );

  // Persist the settled answer trace + assistant message, then stream.
  //
  // The stored row id comes from the store, never from `answer.trace.id`: the
  // column is `uuid` while the contract's id is any non-empty string, and the
  // STORED id is what `chat_messages.answer_trace_id`, the eval ledger's
  // `eval_results.answer_trace_id` and the SSE `meta` frame all read.
  const storedTraceId = (await runStore(
    store.insertAnswerTrace({ messageId: answerMessageId, userId, trace: answer.trace }),
  )) as string;
  // The store canonicalises the caller's id; adopt its return value for the
  // stream and the structured frames, so all of them name the row as it is.
  const storedMessageId = (await runStore(
    store.insertChatMessage({
      id: answerMessageId,
      sessionId,
      role: "assistant",
      content: answer.text,
      answerTraceId: storedTraceId,
    }),
  )) as string;

  // The SSE wire contract (meta → deltas → citations → trace → done,
  // ADR-0034 + ADR-0040 for the `trace` frame). This branch's real question is
  // "was the settled text replaced?", asked through the trace's own refusal
  // decision, which has ONE owner (`traceRefused`, chat-trace.ts) so the flag
  // below and this branch cannot drift apart; the trigger→delivery map is stated
  // there, not re-enumerated here. A `generator_refusal` — the pure refusal, or
  // a HYBRID (refusal sentence inside a partial answer) once the paid reviewer
  // passed it — returns the draft, with the `Always` rules applied for the
  // hybrid, so this path chunks the very text shown, chips and all; every other
  // trigger replaces the text, so the vendor's delta sequence is not replayed
  // and the settled text is chunked instead. Which citations that text earns is
  // the frame derivation's decision, never this flag's. Otherwise the vendor's
  // own delta sequence is replayed when it reproduces the delivered text;
  // post-processing may have appended deterministic rules (the dhaif warning)
  // after the model's stream, which ride one trailing delta so that stream stays
  // byte-identical on the wire. A text that is not the stream plus an appended
  // tail — the closing disclaimer is normalised, and a replaced draft is the
  // refusal path above — is chunked whole instead. When generation did not
  // stream at all, the text is chunked.
  const refused = traceRefused(answer.trace);
  const streamed = deltas.join("");
  const frames = refused
    ? chunkText(answer.text)
    : streamed !== "" && answer.text.startsWith(streamed)
      ? [...deltas, ...chunkText(answer.text.slice(streamed.length))]
      : chunkText(answer.text);

  // Both structured wire frames — the citation frame (ADR-0040) and the
  // user-facing Trace panel frame (ADR-0007) — derive from the trace that was
  // JUST persisted above, with ONE shared store read for the display rows. The
  // trace is the source of truth for which citations may exist, and the client
  // renders the frames as-is — it never re-implements the citation grammar nor
  // reconstructs pipeline machinery from raw events.
  const { citations, trace: traceFrame } = await answerFramesFor({
    trace: answer.trace,
    messageId: storedMessageId,
    answerText: answer.text,
    fetchChunks: chunkFetcher(store, runStore),
    fetchNarrators: narratorFetcher(store, runStore),
    warn: (msg, fields) => logger.warn(msg, fields),
  });

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      controller.enqueue(
        enc.encode(
          sseFrame(
            "meta",
            JSON.stringify({ sessionId, messageId: storedMessageId, traceId: storedTraceId }),
          ),
        ),
      );
      for (const delta of frames) {
        controller.enqueue(enc.encode(sseFrame("delta", delta)));
      }
      controller.enqueue(enc.encode(sseFrame("citations", JSON.stringify(citations))));
      controller.enqueue(enc.encode(sseFrame("trace", JSON.stringify(traceFrame))));
      controller.enqueue(enc.encode(sseFrame("done", "{}")));
      controller.close();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      "content-type": "text/event-stream; charset=UTF-8",
      "cache-control": "no-cache",
      connection: "keep-alive",
    },
  });
});

/**
 * Chunk text into SSE-sized deltas (non-streaming providers, refusals).
 * A slice loop, not a built regex: the chunk size is a compile-time constant,
 * and constructing a regex from a variable is the ReDoS pattern the security
 * scan blocks (and needs no regex here).
 */
const CHUNK_SIZE = 512;
function chunkText(text: string): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += CHUNK_SIZE) {
    chunks.push(text.slice(i, i + CHUNK_SIZE));
  }
  return chunks;
}

/**
 * Load the session's prior turns for follow-up context. Returns `[]` on a
 * store failure (the question remains answerable) with a structured warning —
 * a missing history must be visible in ops, never a silent quality drop.
 *
 * The bridge's result is cast to the store contract's declared return type
 * (`getChatMessages` → `readonly ChatMessage[]`), not to an anonymous shape
 * re-checked with `Array.isArray` — the contract is the boundary, and guessing
 * past it hides a contract violation instead of surfacing one.
 */
async function loadHistory(
  store: ChatWiring["fullStore"],
  runStore: ChatWiring["runStore"],
  sessionId: string,
  logger: ReturnType<typeof createLogger>,
): Promise<{ role: string; content: string }[]> {
  try {
    const rows = (await runStore(
      store.getChatMessages(sessionId, { limit: HISTORY_LIMIT }),
    )) as readonly ChatMessage[];
    return rows.map((m) => ({ role: m.role, content: m.content }));
  } catch (err) {
    logger.warn("chat.history_unavailable", {
      sessionId,
      error: err instanceof Error ? err.message : String(err),
    });
    return [];
  }
}
