export { createLogger, type Logger, type LogFields, type LogLevel, type LogSink } from "./logger";
export {
  createMemoryObjectStore,
  createR2ObjectStore,
  createS3ObjectStore,
  type ObjectStore,
  type R2Like,
} from "./object-store";
export { createMemoryConfigStore, type ConfigStore } from "./config-store";
export { createPostgresRagStore } from "./rag-store-postgres";
export { type PostgresRagStoreOptions } from "./rag-store-postgres-logging";
export {
  disposePostgresPools,
  postgresPool,
  postgresSqlRunner,
  resolvePostgresStore,
} from "./rag-store-postgres-driver";
export { createRagStore, type RagStoreProvider } from "./rag-store-factory";
// The engine's closed store-failure taxonomy (ADR-0027 decision 7) —
// defined in @app/rag-core, re-exported here so seam consumers need only
// the @app/infra import surface. Consumers switch on `kind`, never on
// adapter or vendor classes.
export { StoreError, type StoreErrorKind } from "@app/rag-core";
export {
  DEFAULT_PROFILE,
  loadProviderConfig,
  parseCandidateKey,
  parseProviderConfig,
  resolveChain,
  ProviderConfigError,
  ProviderConfigSchema,
  type Candidate,
  type ModelConfig,
  type ProviderConfig,
  type VendorConfig,
} from "./providers/provider-config";
export { applyRoleChains, defaultRoleChains, type RoleChains } from "./providers/role-assignment";
export {
  createChatCompletionsProvider,
  errorKindForStatus,
  isRetryable,
  type FetchLike,
  type ChatCompletionsOptions,
} from "./providers/chat-completions-adapter";
export { resolveRole, type ResolvedRole, type ResolveOptions } from "./providers/provider-factory";
// One cost arithmetic for the adapter's recorded figure and the admin's
// config-vs-recorded consistency check: the same ceiling, never a second formula.
export { computeCost } from "./providers/chat-wire";
export {
  createChatCompletionsDecider,
  type ChatCompletionsDeciderOptions,
} from "./providers/chat-completions-decider";
export { resolveDecider } from "./providers/decider-resolve";
export {
  createDecisionsDecider,
  type DecisionsDeciderOptions,
} from "./providers/decisions-decider";
export {
  createSystemOneDecider,
  type SystemOneDeciderOptions,
} from "./providers/systemone-decider";
// The typed-questions wire's system prompt, exported for the decision bench's
// wording pin: both transports send it, so a change to it must move the pin.
export { DECISION_SYSTEM_PROMPT } from "./providers/decision-schema";
// Retry policies for the two call-site shapes: interactive (default) and
// offline batch jobs, which must ride out a vendor's per-minute window
// instead of giving up after ≈1.5 s (see retry-schedule.ts).
export {
  batchRetrySchedule,
  defaultRetrySchedule,
  perKindRetrySchedule,
  type RetryBudgets,
} from "./providers/retry-schedule";
export {
  canonicalMessageId,
  filterMatchOf,
  isRelationFilter,
  type AdminFeedbackFilter,
  type AdminFeedbackPage,
  type AdminFeedbackRow,
  type AdminFeedbackSummaryRow,
  type AlignedPairInsert,
  type AnswerFeedbackTarget,
  type ChatMessage,
  type DocChild,
  type DocChildById,
  type DocChildInsert,
  type DocParent,
  type DocParentInsert,
  type FeedbackInsert,
  type FeedbackReviewInput,
  type MetadataFilterMatch,
  type MetadataFilterValue,
  type RagStore,
  type RelationFilterMatch,
  type RetrievalTrack,
  type SimilarChild,
} from "./rag-store";
export { type RagStoreCorpus } from "./rag-store-corpus-seam";
export {
  canonicalNarratorId,
  chainWriteProblem,
  narratorWriteProblem,
  type ChainPage,
  type NarratorChainInsert,
  type NarratorChainRecord,
  type NarratorIdsLookup,
  type NarratorRecord,
  type NarratorUpsert,
  type RagStoreNarrators,
} from "./rag-store-narrator-seam";
export {
  type ModelConfigEntry,
  type ModelConfigRecord,
  type RagStoreModelConfig,
} from "./rag-store-model-config-seam";
export {
  type ModelRoleAssignment,
  type ModelRoleAssignmentInput,
  type RagStoreModelRoles,
} from "./rag-store-model-roles-seam";
export {
  modelConfigDrift,
  modelConfigDriftEmpty,
  modelConfigEntries,
  modelConfigKey,
  type ModelConfigDrift,
} from "./providers/model-config-mirror";
export { roleChainsFromAssignments } from "./providers/role-assignment";
export {
  ADMIN_ACCESS_LOG_RETENTION_DAYS,
  type AdminAccessEntry,
  type AdminAccessRoute,
  type AdminAccessSummary,
  type AdminSessionRevocation,
  type AdminTraceFilter,
  type AdminTracePage,
  type AdminTraceRecord,
  type AdminTraceRow,
  type RagStoreAdmin,
} from "./rag-store-admin-seam";
