import { useState } from "react";
import type { ChatTraceFrame } from "@app/contracts";
import { formatMessage, t, useLocale, type Locale, type MessageKey } from "../../lib/i18n";
import { MonoLabel } from "../ui";
import {
  ChunkRow,
  CitationResolutionSection,
  ReviewerSection,
  SourceRow,
  Step,
  summaryBearingRows,
} from "./TraceSections";

/** The role labels the panel localizes; an unknown role (a stage this map does
 * not name yet) renders verbatim rather than disappearing. */
const ROLE_KEYS: Readonly<Record<string, MessageKey>> = {
  router: "traceRoleRouter",
  generator: "traceRoleGenerator",
  embedding: "traceRoleEmbedding",
  reranker: "traceRoleReranker",
  citation_check: "traceRoleCitationCheck",
  reviewer: "traceRoleReviewer",
};

function roleLabel(locale: Locale, role: string): string {
  const key = ROLE_KEYS[role];
  return key === undefined ? role : t(locale, key);
}

/** The refusal triggers the panel localizes. An unknown or absent trigger keeps
 * the generic line — a refusal is never rendered as silence, and the panel never
 * prints the trace's operator-facing `reason` at a reader. */
const REFUSAL_KEYS: Readonly<Record<string, MessageKey>> = {
  generator_refusal: "traceRefusalGeneratorRefusal",
  ungrounded_citation: "traceRefusalUngroundedCitation",
  reviewer_fail: "traceRefusalReviewerFail",
  asserting_refusal_draft: "traceRefusalAssertingRefusalDraft",
  prompt_echo: "traceRefusalPromptEcho",
  content_free_decline: "traceRefusalContentFreeDecline",
};

function refusalReasonKey(trigger: string | undefined): MessageKey {
  const key = trigger === undefined ? undefined : REFUSAL_KEYS[trigger];
  return key ?? "traceRefusalUnknown";
}

/**
 * The user-facing Trace panel (ADR-0007): every answer expands to show how it
 * was built, in two layers. The default view lists the sources the answer cited
 * (its final references) in plain language — readable by a non-technical user —
 * and, when the run refused, why it stopped before any of that mattered: the
 * refusal's own reason, localized from the trigger its trace recorded.
 * One tap deeper, the technical layer shows the router intent, sub-queries, the
 * retrieved passages
 * with their scores, the models and the roles they served, and the reviewer pre-gate's verdict
 * when the trace recorded one — all server-derived from the persisted answer
 * trace and rendered as-is; the client never reconstructs pipeline machinery. ADR-0007's warning stands: this panel is the feedback
 * instrument, not UI clutter — do not clean it up.
 *
 * Each source row carries a flag affordance anchoring an "irrelevant chunk"
 * report to that chunk's id — the server re-validates the anchor against the
 * persisted trace before storing. `persisted` gates the flag affordance: a live
 * turn before `meta` has no row for the report to name.
 */
export function TraceBody({
  trace,
  messageId,
  persisted,
  feedback = true,
}: {
  trace: ChatTraceFrame;
  messageId: string;
  persisted: boolean;
  /** Whether the per-source flag buttons render. A read-only reader (the admin
   * browser) passes `false`: the flags write to the feedback ledger, and that
   * surface writes nothing. */
  feedback?: boolean;
}) {
  const locale: Locale = useLocale();
  const [techOpen, setTechOpen] = useState(false);
  const score = new Intl.NumberFormat(locale, { maximumFractionDigits: 4 });
  const { technical } = trace;
  const summaryRows = summaryBearingRows(technical.chunks);

  return (
    <div
      id="trace-body"
      data-testid="trace-body"
      className="mt-1 space-y-4 rounded-xl border border-rule bg-card px-4 py-4"
    >
      {technical.refusal !== undefined && (
        <section data-testid="trace-refusal">
          <MonoLabel>{t(locale, "traceRefusalLabel")}</MonoLabel>
          <p data-testid="trace-refusal-reason" className="mt-2 text-sm text-muted-foreground">
            {t(locale, refusalReasonKey(technical.refusal.trigger))}
          </p>
        </section>
      )}
      <section>
        <MonoLabel>{t(locale, "traceSourcesLabel")}</MonoLabel>
        {trace.sources.length === 0 ? (
          <p data-testid="trace-no-sources" className="mt-2 text-sm text-muted-foreground">
            {technical.chunks.length === 0
              ? t(locale, "traceNoSources")
              : t(locale, "traceNoCitedSources")}
          </p>
        ) : (
          <ol data-testid="trace-sources" className="mt-2">
            {trace.sources.map((chunk, index) => (
              <SourceRow key={chunk.id} chunk={chunk} index={index} />
            ))}
          </ol>
        )}
        {technical.chunks.length > trace.sources.length && (
          <p
            data-testid="trace-considered"
            className="mt-2 font-mono text-[11px] text-muted-foreground"
          >
            {formatMessage(locale, "traceConsideredCount", { count: technical.chunks.length })}
          </p>
        )}
      </section>

      <section>
        <button
          type="button"
          data-testid="trace-tech-toggle"
          aria-expanded={techOpen}
          aria-controls="trace-technical"
          className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wide text-muted-foreground hover:text-card-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={() => setTechOpen((value) => !value)}
        >
          <span aria-hidden="true">{techOpen ? "−" : "+"}</span>
          {t(locale, "traceTechnicalToggle")}
        </button>

        {techOpen && (
          <div
            id="trace-technical"
            data-testid="trace-technical"
            className="mt-3 space-y-4 border-l border-rule pl-4"
          >
            {technical.intent !== undefined && (
              <Step>
                <p data-testid="trace-intent" className="text-sm text-card-foreground">
                  <MonoLabel className="mr-2 inline">{t(locale, "traceIntentLabel")}</MonoLabel>
                  {technical.intent}
                </p>
              </Step>
            )}
            {technical.routing !== undefined && (
              <Step>
                <div data-testid="trace-routing">
                  {/* The route's SELECTION, never a claim about what ran: the run
                      can give the source dimension up (the "given up" row below,
                      projected from the retriever's own events), and then every
                      source was searched. The label says "selected" so the row
                      never asserts a restriction the search has already dropped;
                      the deviation is the given-up row's job. */}
                  <MonoLabel>{t(locale, "traceRoutingLabel")}</MonoLabel>
                  <p
                    data-testid="trace-routing-sources"
                    className="mt-1 text-sm text-card-foreground"
                  >
                    {technical.routing.sources.length === 0
                      ? t(locale, "traceRoutingAllSources")
                      : technical.routing.sources.join(" · ")}
                  </p>
                  {Object.entries(technical.routing.filters).length > 0 && (
                    <p
                      data-testid="trace-routing-filters"
                      className="mt-1 text-sm text-card-foreground"
                    >
                      <span className="mr-2 text-muted-foreground">
                        {t(locale, "traceRoutingFiltersLabel")}
                      </span>
                      {Object.entries(technical.routing.filters)
                        .map(([key, values]) => `${key}: ${values.join(", ")}`)
                        .join(" · ")}
                    </p>
                  )}
                  {/* The filters the run GAVE UP — a hint that matched nothing is
                      probed away and retried, and the panel names which one, so a
                      relaxed filter is never displayed as one that ran. */}
                  {(technical.routing.relaxed?.length ?? 0) > 0 && (
                    <p
                      data-testid="trace-routing-relaxed"
                      className="mt-1 text-sm text-card-foreground"
                    >
                      <span className="mr-2 text-muted-foreground">
                        {t(locale, "traceRoutingRelaxedLabel")}
                      </span>
                      {technical.routing.relaxed
                        ?.map(({ key, values }) => `${key}: ${values.join(", ")}`)
                        .join(" · ")}
                    </p>
                  )}
                </div>
              </Step>
            )}
            {technical.subQueries.length > 0 && (
              <Step>
                <div data-testid="trace-subqueries">
                  <MonoLabel>{t(locale, "traceSubqueriesLabel")}</MonoLabel>
                  <ul className="mt-1 space-y-0.5">
                    {/* Index-stabilized key: duplicate sub-query texts must not
                        collide as React keys. */}
                    {technical.subQueries.map((text, index) => (
                      <li key={`${text}-${index}`} className="text-sm text-card-foreground">
                        {text}
                      </li>
                    ))}
                  </ul>
                </div>
              </Step>
            )}
            {technical.chunks.length > 0 && (
              <Step>
                <div data-testid="trace-chunks">
                  <MonoLabel>{t(locale, "traceChunksLabel")}</MonoLabel>
                  <ul className="mt-1 space-y-0.5">
                    {technical.chunks.map((chunk) => (
                      <ChunkRow
                        key={chunk.id}
                        chunk={chunk}
                        locale={locale}
                        score={score}
                        messageId={messageId}
                        persisted={persisted}
                        feedback={feedback}
                        showSummary={summaryRows.has(chunk.id)}
                      />
                    ))}
                  </ul>
                </div>
              </Step>
            )}
            {technical.reviewer !== undefined && (
              <Step>
                <ReviewerSection reviewer={technical.reviewer} locale={locale} score={score} />
              </Step>
            )}
            {technical.citationResolutions !== undefined && (
              <Step>
                <CitationResolutionSection
                  resolutions={technical.citationResolutions}
                  locale={locale}
                />
              </Step>
            )}
            {technical.models.length > 0 && (
              <Step>
                <div data-testid="trace-models">
                  <MonoLabel>{t(locale, "traceModelsLabel")}</MonoLabel>
                  <ul className="mt-1 space-y-0.5">
                    {technical.models.map((model) => (
                      <li key={model.id} className="font-mono text-xs text-card-foreground">
                        {model.roles.length > 0 &&
                          `${model.roles.map((role) => roleLabel(locale, role)).join(", ")}: `}
                        {model.id}
                      </li>
                    ))}
                  </ul>
                </div>
              </Step>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
