# ADR-0077: Similarity search returns the exact nearest rows at the caller's limit

## Decision

The store's similarity search returns the exact nearest rows at the caller's
limit. The serving path ranks every row matching the filters by exact distance
and takes the limit from that ranking; it does not return the top-k of an
approximate index's candidate window. The retrieval latency cost this adds is
accepted. The HNSW indexes are off the serving path.

## Why

The store's contract promises nearest-neighbour search. An approximate
candidate window returns its own top-k, not the true nearest rows, so filters
and filter-relaxation probes can only remove evidence from a window that may
already have missed the best matches. The owner accepted the retrieval latency
cost in exchange for returning the true nearest rows.

## Consequences

- Every similarity search reads and ranks the rows its filters admit, so
  retrieval cost scales with the matched corpus; filter relaxation repeats
  that work for each zero-hit probe. The answer latency this adds is part of
  the accepted trade.
- The HNSW indexes remain materialized as the rollback path if the exact
  search's cost at full corpus scale is rejected; the full-corpus dual-track
  storage and host sizing continue to pay for them.
- Revisit this decision when corpus scale or answer latency makes the exact
  search unacceptable; a bounded or approximate serving path, or dropping the
  retained indexes, returns with that decision.
