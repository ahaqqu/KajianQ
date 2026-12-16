import type { Chunk, RunContextService } from "@app/rag-core";
import { citationResolutionsIn } from "./chat-citation-grounding";
import { knownCitationLabels } from "./chat-citation-labels";

/**
 * The reviewer stage's citation-resolution trace write: the named-surah mapping
 * the deterministic gate applied, recorded as the typed `citation_resolution`
 * event. The record reads `citationResolutionsIn` with the same retrieved label
 * set `knownCitationLabels` builds for the gate, so the trace lists only a
 * comparison the gate made — a span grounded as written has no mapping and
 * records none, while a mapping the gate refused on is recorded before the
 * refusal so the reader sees what the gate resolved and what it did not.
 */
export function recordCitationResolutions(
  draft: string,
  chunks: readonly Chunk[],
  run: Pick<RunContextService, "now" | "record">,
): void {
  const resolutions = citationResolutionsIn(draft, knownCitationLabels(chunks));
  if (resolutions.length === 0) return;
  run.record({
    stage: "reviewer",
    kind: "citation_resolution",
    detail: {
      resolutions: resolutions.map((resolution) => ({
        written: resolution.written,
        labels: [...resolution.labels],
      })),
    },
    at: run.now(),
  });
}
