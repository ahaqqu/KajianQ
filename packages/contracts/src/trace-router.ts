import * as v from "valibot";
import { CostRecordSchema } from "./trace-primitives";
import { sourceRoutingEventSchema } from "./trace-source-routing";

/**
 * The router stage's trace variants: what the system understood from the question
 * (`intent`), the sub-queries it produced (`subquery`), and the route it chose
 * (`source_routing`, whose detail `./trace-source-routing` owns because the chat
 * trace frame publishes it inline).
 *
 * `routerEventSchemas` is the tuple `./trace-events` composes into the closed
 * union: `kind` stays the only discriminator, and no reader branches on a module.
 */
export const intentEventSchema = v.object({
  stage: v.literal("router"),
  kind: v.literal("intent"),
  detail: v.object({
    intent: v.pipe(v.string(), v.minLength(1)),
    confidence: v.optional(v.number()),
    reasoning: v.optional(v.string()),
    attributes: v.optional(v.record(v.string(), v.unknown())),
  }),
  cost: v.optional(CostRecordSchema),
  /** The stage's wall-clock duration in milliseconds, measured by the runner;
   * a stage with no boundary event carries it in `cost.latencyMs`. */
  durationMs: v.optional(v.pipe(v.number(), v.minValue(0))),
  at: v.pipe(v.number(), v.integer()),
});

export const subqueryEventSchema = v.object({
  stage: v.literal("router"),
  kind: v.literal("subquery"),
  detail: v.object({
    text: v.pipe(v.string(), v.minLength(1)),
    /** Caller-chosen opaque labels for why this sub-query exists and what
     * produced it; the engine interprets neither. */
    role: v.optional(v.pipe(v.string(), v.minLength(1))),
    origin: v.optional(v.pipe(v.string(), v.minLength(1))),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});

export const routerEventSchemas = [
  intentEventSchema,
  sourceRoutingEventSchema,
  subqueryEventSchema,
] as const;
