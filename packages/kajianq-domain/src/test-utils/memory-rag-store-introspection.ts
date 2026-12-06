import type {
  AlignedPairInsert,
  DocChildInsert,
  DocParentInsert,
  FeedbackInsert,
  ModelConfigRecord,
  ModelRoleAssignment,
  NarratorRecord,
  SimilarChild,
} from "@app/infra";
import type { MemoryAdminAccessRecord, SeededChain } from "./memory-rag-store-parts";

/** What the in-memory store adds to the seam for tests: seeding and introspection.
 * Kept beside the store, not in it, so the factory reads as the assembly it is. */
export type MemoryStoreIntrospection = {
  allChildren: () => DocChildInsert[];
  allParents: () => DocParentInsert[];
  allPairs: () => AlignedPairInsert[];
  /** Answer traces keyed by message id (test introspection). */
  allTraces: () => Map<string, unknown>;
  allChatMessages: () => readonly {
    id: string;
    sessionId: string;
    role: string;
    content: string;
    answerTraceId: string | null;
  }[];
  allChatSessions: () => readonly { id: string; userId: string }[];
  allEvalResults: () => readonly {
    id: string;
    questionId: string;
    answerTraceId: string | null;
    outcome: unknown;
  }[];
  allFeedback: () => readonly (FeedbackInsert & { id: string })[];
  allAdminAccess: () => readonly MemoryAdminAccessRecord[];
  allModelConfigs: () => readonly ModelConfigRecord[];
  allModelRoleAssignments: () => readonly ModelRoleAssignment[];
  /** Seed one narrator row directly, as a corpus fixture would. */
  seedNarrator: (narrator: NarratorRecord) => void;
  /** Seed one chain row; `seq` is its store-assigned insertion order. */
  seedChain: (chain: SeededChain) => void;
  allNarrators: () => readonly NarratorRecord[];
  allChains: () => readonly SeededChain[];
  cosineSearch: (
    track: "primary" | "fallback",
    query: readonly number[],
    limit: number,
  ) => Promise<readonly SimilarChild[]>;
};
