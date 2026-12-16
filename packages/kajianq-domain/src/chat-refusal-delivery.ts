import type { RefusalTrigger } from "./chat-refusal";

/**
 * The refusal-trigger vocabulary's delivery split: which triggers record a
 * delivered Refusal, and which do not. The record is exhaustive over
 * {@link RefusalTrigger} on purpose — a trigger added to the union fails the
 * typecheck here until someone decides which side of the line it falls on, so
 * the derived list cannot silently fall behind the vocabulary.
 *
 * `content_free_decline` is the one that is not a Refusal: it records the
 * Content-free decline, the product's canned copy for a route that carries no
 * question, and it says nothing about the refusal path. A run whose only
 * `refusal` events are declines has exercised no refusal, which is why a gate
 * that requires a delivered refusal reads the value rather than the event kind.
 */
const REFUSAL_DELIVERY: Record<RefusalTrigger, boolean> = {
  generator_refusal: true,
  ungrounded_citation: true,
  reviewer_fail: true,
  asserting_refusal_draft: true,
  prompt_echo: true,
  content_free_decline: false,
};

/**
 * The triggers whose delivery is a Refusal, derived from the exhaustive record
 * above rather than written as a second hand-maintained list. The eval gate that
 * requires a refusal delivery receives this as its opaque vocabulary.
 */
export const DELIVERED_REFUSAL_TRIGGERS: readonly RefusalTrigger[] = Object.entries(
  REFUSAL_DELIVERY,
)
  .filter(([, isRefusal]) => isRefusal)
  .map(([trigger]) => trigger as RefusalTrigger);
