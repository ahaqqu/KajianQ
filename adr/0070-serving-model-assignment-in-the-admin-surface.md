# ADR-0070: Which provider and model serves each LLM call is deployment state the operator switches in the admin surface

## Decision

Every serving role — the router, the generator, the reviewer and its live twin, the
summarizer, the embedder, and the decision model — takes its provider and ordered
candidate chain from a per-role assignment stored in the deployment's database and
edited from the admin surface. The checked-in catalog remains the reviewed allowlist of
vendors, models, capabilities, prices and terms, and supplies each role's default chain;
the store holds only the operator's choice. No rows means the catalog defaults.

Only catalog entries are selectable. The surface cannot point a role at a vendor,
endpoint, model or price that has not been reviewed, and it cannot bypass the
personal-data rule: a role whose calls carry personal data may use only a vendor the
catalog marks as permitting it, refused when the assignment is saved and enforced again
at the call.

Ollama Cloud carries the default chat roles and the decision model; direct Google
carries the default embedder on the corpus's own model and dimensions. OpenRouter stays
in the catalog, paid and DPA-covered, assignable to any role but in no default chain:
its prepaid credits are the constraint this switch answers, not a ban. The direct Qwen
row retires. Serving reads no named profile; a leftover value has no effect, and
profiles remain a benchmark and CLI mechanism.

Personal data may route through Ollama Cloud on its zero-retention, no-training terms,
with no signed processing agreement on file — an owner-accepted basis stated in the
register and the privacy notice. Embedding calls ride Google's paid API terms.

## Why

A single account's exhausted credits took every role down at once, and the switch that
restored service was a deploy-time edit. The operator must move one call to another
reviewed model — or back — from the browser, with no restart, and with every instance
reading the same choice. The store is the one place every instance already reads per
request, so the choice belongs there.

Ollama Cloud is capacity already paid for, and its typed-question interface answers the
decision seam natively, so the chat path does not depend on structured output the cloud
models do not enforce. It does not embed, and the corpus lives in Google's embedding
space: changing the embedder is a new embedding decision plus a full re-embed.

Rejected: a named profile as the switch (whole chain sets, still a redeploy); the
aggregator as the rollback (its billing is the constraint); a per-process assignment
cache (two instances would answer with different models).

## Consequences

- The admin credential can change which vendor receives user data. The catalog bounds
  what it may choose; every write is origin- and CSRF-checked and lands in the
  append-only admin log.
- Every provider call keeps its model identity on the trace, so a switched deployment
  stays distinguishable in stored data. The register and the privacy notice carry
  Ollama Cloud, direct Google and OpenRouter rows; the missing Ollama Cloud processing
  agreement is stated plainly.
- The trace browser's price consistency derives from the effective assignment, so it
  follows a switch rather than pinning the old chains.
- Serving reads the assignment per request. A store that cannot answer fails the request
  closed rather than answering on a default chain; the boot's posture report degrades to
  the catalog defaults. A malformed assignment is a typed configuration fault; a reset
  restores the defaults with no revert.
