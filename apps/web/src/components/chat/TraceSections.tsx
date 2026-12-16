import type { ReactNode } from "react";
import {
  DECISION_SCREEN_REASONS,
  type ChatTraceChunk,
  type ChatTraceCitationResolution,
  type ChatTraceReviewer,
} from "@app/contracts";
import { t, type Locale, type MessageKey } from "../../lib/i18n";
import { MonoLabel } from "../ui";
import { FlagButton } from "./FeedbackControls";

/**
 * The Trace panel's rows and blocks, kept beside `TraceBody` so the panel's
 * layout stays one readable file under the agentic line cap: one source on
 * record, one technical-layer passage, the timeline step that carries them, and
 * the reviewer pre-gate's verdict.
 */

/**
 * One cited source: its ordinal, the citation label the answer wrote (the exact
 * reference a reader checks), and the passage's display title beside it. The
 * number is the citation order the frame preserved. No flag: the answer's
 * citations are the sheet's to flag as wrong; the irrelevant-passage report
 * belongs to the consulted passages in the technical layer.
 */
export function SourceRow({ chunk, index }: { chunk: ChatTraceChunk; index: number }) {
  return (
    <li
      data-testid="trace-source"
      className="flex flex-col items-start gap-1 border-t border-rule py-2 first:border-t-0 sm:flex-row sm:items-center sm:justify-between sm:gap-3"
    >
      <span className="min-w-0 max-w-full truncate text-sm text-card-foreground sm:flex-1">
        <span className="mr-2 font-mono text-[11px] text-muted-foreground">
          {String(index + 1).padStart(2, "0")}
        </span>
        {chunk.label ?? chunk.source ?? <span className="font-mono text-xs">{chunk.id}</span>}
        {chunk.label !== undefined && chunk.source !== undefined && (
          <span className="ml-2 text-xs text-muted-foreground">{chunk.source}</span>
        )}
      </span>
    </li>
  );
}

/**
 * The rows that render a parent's section summary: the first summary-bearing row
 * of each parent (keyed by the frame's `parentId`), plus every summary-bearing
 * row whose parent identity is absent, so a section's summary appears once per
 * parent rather than repeating on every sibling passage. Returns the chunk ids
 * of those rows.
 */
export function summaryBearingRows(chunks: readonly ChatTraceChunk[]): ReadonlySet<string> {
  const shownParents = new Set<string>();
  const rows = new Set<string>();
  for (const chunk of chunks) {
    if (chunk.sectionSummary === undefined) continue;
    if (chunk.parentId === undefined) {
      rows.add(chunk.id);
    } else if (!shownParents.has(chunk.parentId)) {
      shownParents.add(chunk.parentId);
      rows.add(chunk.id);
    }
  }
  return rows;
}

/**
 * One technical-layer passage: display title (or id), its scores, its parent's
 * AI-written section summary labelled as orientation when the frame carries one,
 * and the anchor for an "irrelevant passage" report — the consulted set is what
 * retrieval tuning reads, so the report lives here, on the chunk the answer did
 * not use.
 */
export function ChunkRow({
  chunk,
  locale,
  score,
  messageId,
  persisted,
  feedback = true,
  showSummary = true,
}: {
  chunk: ChatTraceChunk;
  locale: Locale;
  score: Intl.NumberFormat;
  messageId: string;
  persisted: boolean;
  feedback?: boolean;
  /** Whether this row renders the parent's section summary; the panel shows the
   * summary once per parent, on the first of its rows. */
  showSummary?: boolean;
}) {
  return (
    <li className="text-sm text-card-foreground">
      <div>
        {chunk.source ?? <span className="font-mono text-xs">{chunk.id}</span>}
        {chunk.score !== undefined && (
          <span
            data-testid="trace-score"
            className="ml-2 font-mono text-[11px] text-muted-foreground"
          >
            {t(locale, "traceScoreLabel")} {score.format(chunk.score)}
          </span>
        )}
        {chunk.rerankScore !== undefined && (
          <span
            data-testid="trace-rerank-score"
            className="ml-2 font-mono text-[11px] text-muted-foreground"
          >
            {t(locale, "traceRerankScoreLabel")} {score.format(chunk.rerankScore)}
          </span>
        )}
        {feedback && (
          <FlagButton
            messageId={messageId}
            persisted={persisted}
            anchor={{ type: "chunk", category: "irrelevant_chunk", id: chunk.id }}
            labelKey="flagIrrelevantChunk"
            testId={`trace-chunk-flag-${chunk.id}`}
          />
        )}
      </div>
      {showSummary && chunk.sectionSummary !== undefined && (
        <div data-testid="trace-section-summary" className="mt-1 border-l-2 border-rule pl-2">
          <span
            data-testid="trace-section-summary-label"
            className="block font-mono text-[11px] uppercase tracking-wide text-muted-foreground"
          >
            {t(locale, "traceSectionSummaryLabel")}
          </span>
          <span
            data-testid="trace-section-summary-text"
            className="block text-sm italic text-muted-foreground"
          >
            {chunk.sectionSummary}
          </span>
        </div>
      )}
    </li>
  );
}

/** A timeline step: the accent dot sits on the section's left rule. */
export function Step({ children }: { children: ReactNode }) {
  return (
    <div className="relative">
      <span
        aria-hidden="true"
        className="absolute top-1.5 -left-[22px] size-2 rounded-full bg-accent"
      />
      {children}
    </div>
  );
}

/**
 * The citation resolutions the deterministic gate applied, rendered from the
 * frame the server derived: the label the answer wrote beside the corpus labels
 * the gate compared it as, so a named-surah substitution is visible rather than
 * silent. A range shows every label it compared as.
 */
export function CitationResolutionSection({
  resolutions,
  locale,
}: {
  resolutions: readonly ChatTraceCitationResolution[];
  locale: Locale;
}) {
  return (
    <div data-testid="trace-citation-resolutions">
      <MonoLabel>{t(locale, "traceCitationResolutionsLabel")}</MonoLabel>
      <ul className="mt-1 space-y-0.5">
        {resolutions.map((resolution) => (
          <li
            key={resolution.written}
            data-testid="trace-citation-resolution"
            className="text-sm text-card-foreground"
          >
            <span data-testid="trace-citation-resolution-written">{resolution.written}</span>
            <span className="mx-1 text-muted-foreground">→</span>
            <span data-testid="trace-citation-resolution-labels">
              {resolution.labels.join(" · ")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The reviewer pre-gate's verdict (ADR-0042), rendered from the frame the server
 * derived: whether the citation screen cleared, why it recorded unclear, the
 * threshold the outcome was computed against when the frame carries one, and how
 * every citation scored. An unscored citation reads as "not judged" — the screen
 * could not judge it, and a zero would be a number it never produced. One the
 * frame marks unattested reads as "no passage": the screen could not attest it
 * and recorded unclear, and the paid reviewer still decides the draft.
 */
export function ReviewerSection({
  reviewer,
  locale,
  score,
}: {
  reviewer: ChatTraceReviewer;
  locale: Locale;
  score: Intl.NumberFormat;
}) {
  return (
    <div data-testid="trace-reviewer">
      <MonoLabel>{t(locale, "traceReviewerLabel")}</MonoLabel>
      <p data-testid="trace-reviewer-outcome" className="mt-1 text-sm text-card-foreground">
        {t(
          locale,
          reviewer.outcome === "cleared"
            ? "traceReviewerOutcomeCleared"
            : "traceReviewerOutcomeUnclear",
        )}
      </p>
      {reviewer.reason !== undefined && (
        <p data-testid="trace-reviewer-reason" className="mt-1 text-sm text-card-foreground">
          {reasonLabel(locale, reviewer.reason)}
        </p>
      )}
      {reviewer.threshold !== undefined && (
        <p className="mt-1 text-sm text-card-foreground">
          <span className="mr-2 text-muted-foreground">
            {t(locale, "traceReviewerThresholdLabel")}
          </span>
          <span
            data-testid="trace-reviewer-threshold"
            className="font-mono text-[11px] text-muted-foreground"
          >
            {score.format(reviewer.threshold)}
          </span>
        </p>
      )}
      {reviewer.items.length > 0 && (
        <ul data-testid="trace-reviewer-items" className="mt-1 space-y-0.5">
          {reviewer.items.map((item) => (
            <li
              key={`${item.key}-${item.index}`}
              data-testid="trace-reviewer-item"
              className="text-sm text-card-foreground"
            >
              <span className="mr-2 font-mono text-[11px] text-muted-foreground">
                {String(item.index + 1).padStart(2, "0")}
              </span>
              {item.key}
              {item.score !== undefined ? (
                <span
                  data-testid="trace-reviewer-score"
                  className="ml-2 font-mono text-[11px] text-muted-foreground"
                >
                  {t(locale, "traceReviewerScoreLabel")} {score.format(item.score)}
                </span>
              ) : (
                <span
                  data-testid="trace-reviewer-unscored"
                  className="ml-2 font-mono text-[11px] text-muted-foreground"
                >
                  {t(
                    locale,
                    reviewer.unattested?.includes(item.key) === true
                      ? "traceReviewerUnattested"
                      : "traceReviewerUnscored",
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * The event's escalation reason in the reader's language. The key set is the
 * contract's own closed vocabulary, so a reason added there fails the typecheck
 * here until its copy exists. The lookup is an own-property test, not a
 * truthiness read: the reason is an opaque string, and `__proto__`/`constructor`
 * must reach the verbatim fallback rather than an inherited member.
 */
const REVIEWER_REASON_KEYS: Record<(typeof DECISION_SCREEN_REASONS)[number], MessageKey> = {
  below_threshold: "traceReviewerReasonBelowThreshold",
  no_items: "traceReviewerReasonNoItems",
  no_passage: "traceReviewerReasonNoPassage",
  malformed_answer: "traceReviewerReasonMalformedAnswer",
  vendor_failure: "traceReviewerReasonVendorFailure",
};

function reasonLabel(locale: Locale, reason: string): string {
  if (!Object.hasOwn(REVIEWER_REASON_KEYS, reason)) return reason;
  return t(locale, REVIEWER_REASON_KEYS[reason as keyof typeof REVIEWER_REASON_KEYS]);
}
