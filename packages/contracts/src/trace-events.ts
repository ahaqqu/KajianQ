import * as v from "valibot";
import { answerEventSchemas } from "./trace-answer";
import { retrieverEventSchemas } from "./trace-retriever";
import { routerEventSchemas } from "./trace-router";

/**
 * Every recordable pipeline occurrence, keyed on `kind` with `detail` typed per
 * variant: an unknown `kind` or a malformed `detail` fails `v.parse` instead of
 * persisting an untyped record. The runner emits the stage-boundary events; stages
 * that call an LLM append their own through the run's trace sink. `kind` is the only
 * discriminator, so no reader branches on a module.
 *
 * The union composes one tuple per stage family: the router's decisions
 * (`./trace-router`), the retriever's records (composed in `./trace-retriever` from
 * the per-search records, the retrieved set in `./trace-retrieval`, and the
 * citation-evidence reads in `./trace-evidence`), and the answer path
 * (`./trace-answer`), which reaches the reviewer gate and its product rules.
 */
export const TraceEventSchema = v.variant("kind", [
  ...routerEventSchemas,
  ...retrieverEventSchemas,
  ...answerEventSchemas,
]);

export type TraceEvent = v.InferOutput<typeof TraceEventSchema>;

/** The enumerated event kinds; the discriminator of {@link TraceEventSchema}. */
export type TraceEventKind = TraceEvent["kind"];
