import * as v from "valibot";
import { CostRecordSchema } from "./trace-primitives";

/**
 * The `product_rules` trace event variant (ADR-0007 typed detail).
 *
 * It is composed into the union through `./trace-answer`, which owns the answer
 * path's variants, so `kind` remains the union's one discriminator. The cost shape
 * it carries is `./trace-primitives`'s `CostRecordSchema` — the contract's one
 * owner of that shape; a variant imports it from there and never restates it.
 *
 * **What the event means.** The deterministic product rules ran: the rules a
 * domain pack applies to a passed draft after the reviewer gate. This contract
 * stays domain-agnostic, so the rule ids are opaque strings the domain pack
 * owns. The delivered answer text alone cannot separate "the rule ran and found
 * the copy already present" from "the rule never ran", which is why the event
 * exists.
 *
 * **Why a dedicated kind rather than a field on `review`.** The rules apply on
 * the reviewer stage's delivery path — a draft the paid reviewer affirmatively
 * passed, ordinary or hybrid — and this event carries what they changed. A
 * separate kind keeps the rule record readable on its own, beside the review
 * event, rather than folded into the reviewer's verdict.
 *
 * **Reading it.** `applied` names the rule ids whose application changed the
 * delivered text, in application order. An EMPTY array is a meaningful value,
 * not a missing one: the rules ran and left the draft's text as it was. It does
 * NOT separate "no rule had a trigger" from "a trigger matched and the rule was
 * already satisfied" — a draft that already carries every rule's copy records
 * the same `[]` a run with no trigger does. PRESENCE is the signal (the rules
 * ran); absence is authoritative only for traces written after the event shipped
 * (ADR-0007). The delivered text remains the single source of truth for what the
 * answer says; this event records only which rules changed it, never whether
 * their text survived.
 */
export const productRulesEventSchema = v.object({
  /**
   * Pinned to `reviewer`: the rules are that stage's post-processing, so an
   * event recorded elsewhere is a wiring defect rather than a new adopter.
   */
  stage: v.literal("reviewer"),
  kind: v.literal("product_rules"),
  detail: v.object({
    /** The rule ids that changed the delivered text, in order; `[]` = ran, changed nothing. */
    applied: v.array(v.pipe(v.string(), v.minLength(1))),
  }),
  cost: v.optional(CostRecordSchema),
  at: v.pipe(v.number(), v.integer()),
});
