/**
 * The canonical text form of an answer's message id — what `chat_messages.id`
 * (a `uuid` column) stores and returns for any admitted spelling.
 *
 * `answer_traces.message_id` is TEXT and keeps the spelling it is given, so a
 * caller-supplied id reaches the two columns differently unless the seam
 * normalises it: the uuid column would store lowercase while the trace keeps a
 * re-cased spelling, and the transcript's `id` would no longer equal the id the
 * stream and the trace carry. Both inserts canonicalise through this one
 * function, so the caller's spelling cannot re-split the answer's identity.
 *
 * Only case needs normalising: `crypto.randomUUID()` already mints this form,
 * and every request-side message id passes `v.uuid()`, whose grammar is the
 * canonical hyphenated shape in either case — the uuid cast's wider forms
 * (braces, a hyphen-less 32-hex string) never reach the seam.
 */
export function canonicalMessageId(id: string): string {
  return id.toLowerCase();
}
