import { createKajianQAssembler } from "./chat-assembler";
import {
  createKajianQGenerator,
  type ChatLanguage,
  type GeneratorProvider,
} from "./chat-generator";
import { createKajianQReviewer, refusalTextFor, type ReviewerProvider } from "./chat-reviewer";
export type { GeneratorProvider, ReviewerProvider };
import type { Decider, Decliner } from "@app/rag-core";
import { createContentFreeDecliner } from "./chat-content-free-decline";

/**
 * Grouped factory for the chat pipeline's local stages (assembler, generator,
 * reviewer) and the decline seam — a pure convenience barrel so the pipeline
 * composition module stays under the agentic import cap while each stage keeps
 * its own file and seam.
 */
export function createChatTailStages(deps: {
  generatorProvider: GeneratorProvider;
  reviewerProvider: ReviewerProvider | null;
  /** The reviewer's decision-model pre-gate; null = the key is not bound. */
  reviewerDecider: Decider | null;
  language: ChatLanguage;
  /** The decline seam. Absent = the domain's own content-free decline. */
  decliner?: Decliner<import("./filters").KajianQFilters>;
  /** Skip the paid reviewer; every draft that would be reviewed is then refused with product copy. */
  skipReviewer?: boolean;
  /** Streamed-delta observation hook (the HTTP edge forwards to SSE). */
  onDelta?: (delta: string) => void;
}): {
  assembler: ReturnType<typeof createKajianQAssembler>;
  generator: ReturnType<typeof createKajianQGenerator>;
  reviewer: ReturnType<typeof createKajianQReviewer>;
  decliner: ReturnType<typeof createContentFreeDecliner>;
} {
  return {
    assembler: createKajianQAssembler(),
    generator: createKajianQGenerator({
      provider: deps.generatorProvider,
      language: deps.language,
      ...(deps.onDelta !== undefined ? { onDelta: deps.onDelta } : {}),
    }),
    reviewer: createKajianQReviewer({
      provider: deps.reviewerProvider,
      decider: deps.reviewerDecider,
      ...(deps.skipReviewer !== undefined ? { skipLlm: deps.skipReviewer } : {}),
      language: deps.language,
      // The refusal the user sees is in their language (acceptance criterion:
      // answer language matches question language).
      refusalText: (reason) => refusalTextFor(deps.language, reason),
    }),
    decliner: deps.decliner ?? createContentFreeDecliner({ language: deps.language }),
  };
}
