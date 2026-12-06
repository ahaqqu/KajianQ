import { Effect } from "effect";
import {
  type AdminFeedbackFilter,
  type AdminFeedbackPage,
  type AdminFeedbackRow,
  type AdminFeedbackSummaryRow,
  type FeedbackReviewInput,
  type RagStore,
} from "./rag-store";
import { num } from "./rag-store-postgres-admin-row";
import { sqlEffect, type SqlRunner } from "./rag-store-postgres-errors";

/**
 * The feedback review queue's read and write half of the Postgres adapter.
 *
 * The queue is manual and monthly: a page of reports, one by id, and the operator's
 * decision. Nothing here promotes a report, calls a model, or reads the corpus — the
 * queue stores a human judgement and the evidence the report named.
 *
 * A report joins the answer it names through `answer_traces.message_id`, which is the
 * canonical message id the write route stored. Both joins are LEFT joins on purpose: a
 * trace or transcript erased underneath a surviving report must leave the report
 * visible with empty content, never vanish from a list the operator is auditing.
 */

const ROW_COLUMNS = `
    f.id AS feedback_id,
    (extract(epoch FROM f.created_at) * 1000) AS created_at_ms,
    f.status,
    f.rating,
    f.category,
    f.anchor_type,
    f.anchor_id,
    f.free_text,
    CASE WHEN f.reviewed_at IS NULL THEN NULL
         ELSE extract(epoch FROM f.reviewed_at) * 1000 END AS reviewed_at_ms,
    f.review_reason,
    t.id AS trace_id,
    f.message_id,
    COALESCE(uq.content, '') AS question,
    COALESCE(m.content, '') AS answer`;

const ROW_FROM = `
  FROM feedback f
  LEFT JOIN answer_traces t ON t.message_id = f.message_id
  LEFT JOIN chat_messages m ON m.id::text = t.message_id
  LEFT JOIN LATERAL (
    SELECT q.content
    FROM chat_messages q
    WHERE q.session_id = m.session_id
      AND q.role = 'user'
      AND q.created_at <= m.created_at
    ORDER BY q.created_at DESC, q.id DESC
    LIMIT 1
  ) uq ON true`;

type Row = {
  feedback_id: string;
  created_at_ms: number | string | null;
  status: string;
  rating: number | string;
  category: string | null;
  anchor_type: string;
  anchor_id: string | null;
  free_text: string | null;
  reviewed_at_ms: number | string | null;
  review_reason: string | null;
  trace_id: string | null;
  message_id: string;
  question: string | null;
  answer: string | null;
};

/** The fields this module projects; the real-Postgres suite pins the SQL to it. */
const ROW_FIELDS: readonly (keyof Row)[] = [
  "feedback_id",
  "created_at_ms",
  "status",
  "rating",
  "category",
  "anchor_type",
  "anchor_id",
  "free_text",
  "reviewed_at_ms",
  "review_reason",
  "trace_id",
  "message_id",
  "question",
  "answer",
];

export const FEEDBACK_ROW_FIELDS = ROW_FIELDS;

function toRow(row: Row): AdminFeedbackRow {
  return {
    id: row.feedback_id,
    createdAt: Math.round(num(row.created_at_ms)),
    status: row.status,
    rating: Number(row.rating) === 1 ? 1 : -1,
    category: row.category,
    anchorType: row.anchor_type,
    anchorId: row.anchor_id,
    freeText: row.free_text,
    reviewedAt: row.reviewed_at_ms === null ? null : Math.round(num(row.reviewed_at_ms)),
    reviewReason: row.review_reason,
    messageId: row.message_id,
    // A report whose trace was erased keeps its row and its message id; the trace
    // id it returns is the canonical message id, which resolves to nothing.
    traceId: row.trace_id ?? row.message_id,
    question: row.question ?? "",
    answer: row.answer ?? "",
  };
}

function whereOf(filter: AdminFeedbackFilter): { text: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filter.status !== undefined) {
    params.push(filter.status);
    clauses.push(`f.status = $${params.length}`);
  }
  if (filter.category !== undefined) {
    params.push(filter.category);
    clauses.push(`f.category = $${params.length}`);
  }
  if (filter.rating !== undefined) {
    params.push(filter.rating);
    clauses.push(`f.rating = $${params.length}`);
  }
  // The leading space is part of the fragment: every caller appends it straight to
  // `ROW_FROM`, and a fragment without it produced `ON trueWHERE ...` once already.
  return { text: clauses.length > 0 ? ` WHERE ${clauses.join(" AND ")}` : "", params };
}

export function postgresFeedbackReviewMethods(
  sql: SqlRunner,
): Pick<
  RagStore,
  "listAdminFeedback" | "getAdminFeedback" | "reviewFeedback" | "adminFeedbackSummary"
> {
  const getById = (id: string) =>
    Effect.map(
      sqlEffect(
        sql,
        () =>
          sql.query(`SELECT${ROW_COLUMNS} ${ROW_FROM} WHERE f.id = $1::uuid LIMIT 1`, [
            id,
          ]) as Promise<Row[]>,
      ),
      (rows): AdminFeedbackRow | null => {
        const [row] = rows;
        return row === undefined ? null : toRow(row);
      },
    );

  return {
    listAdminFeedback(filter, page) {
      const where = whereOf(filter);
      // One statement: the window is computed over every matching row BEFORE the
      // LIMIT, so the page and the total it was drawn from cannot disagree.
      const rowsText = `SELECT${ROW_COLUMNS}, (COUNT(*) OVER ())::double precision AS total ${ROW_FROM}${where.text}
        ORDER BY f.created_at DESC, f.id DESC
        LIMIT $${where.params.length + 1} OFFSET $${where.params.length + 2}`;
      // An empty page carries no window value, so only that case pays a second trip.
      const countText = `SELECT COUNT(*)::double precision AS total ${ROW_FROM}${where.text}`;
      return Effect.flatMap(
        sqlEffect(
          sql,
          () =>
            sql.query(rowsText, [...where.params, page.limit, page.offset]) as Promise<
              (Row & { total: number | string })[]
            >,
        ),
        (rows) => {
          if (rows.length > 0) {
            return Effect.succeed<AdminFeedbackPage>({
              rows: rows.map(toRow),
              total: Math.round(num(rows[0]?.total ?? 0)),
            });
          }
          return Effect.map(
            sqlEffect(
              sql,
              () => sql.query(countText, where.params) as Promise<{ total: number | string }[]>,
            ),
            (counted): AdminFeedbackPage => ({
              rows: [],
              total: Math.round(num(counted[0]?.total ?? 0)),
            }),
          );
        },
      );
    },

    getAdminFeedback(id) {
      return getById(id);
    },

    adminFeedbackSummary(pendingStatus) {
      // Three small aggregates, not one clever statement: each is a straight scan of
      // a table the queue keeps small, and the reason breakdown is scoped to the
      // state the caller named, so the engine never spells a state name.
      const statuses = sqlEffect(
        sql,
        () =>
          sql.query(
            "SELECT status, COUNT(*)::double precision AS count FROM feedback GROUP BY status",
            [],
          ) as Promise<{ status: string; count: number | string }[]>,
      );
      const categories = sqlEffect(
        sql,
        () =>
          sql.query(
            `SELECT COALESCE(category, 'none') AS category, COUNT(*)::double precision AS count
               FROM feedback WHERE status = $1 GROUP BY 1`,
            [pendingStatus],
          ) as Promise<{ category: string; count: number | string }[]>,
      );
      const totals = sqlEffect(
        sql,
        () =>
          sql.query(
            `SELECT COUNT(*)::double precision AS total,
                    (extract(epoch FROM MIN(created_at) FILTER (WHERE status = $1)) * 1000)
                      AS oldest_ms,
                    (COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days'))
                      ::double precision AS last30
               FROM feedback`,
            [pendingStatus],
          ) as Promise<
            { total: number | string; oldest_ms: number | string | null; last30: number | string }[]
          >,
      );
      return Effect.map(
        Effect.all({ statuses, categories, totals }),
        ({ statuses: statusRows, categories: categoryRows, totals: totalRows }) => {
          const [total] = totalRows;
          const summary: AdminFeedbackSummaryRow = {
            total: Math.round(num(total?.total ?? 0)),
            byStatus: Object.fromEntries(
              statusRows.map((row) => [row.status, Math.round(num(row.count))]),
            ),
            byCategory: Object.fromEntries(
              categoryRows.map((row) => [row.category, Math.round(num(row.count))]),
            ),
            oldestPendingAt:
              total?.oldest_ms === null || total?.oldest_ms === undefined
                ? null
                : Math.round(num(total.oldest_ms)),
            reportedLast30Days: Math.round(num(total?.last30 ?? 0)),
          };
          return summary;
        },
      );
    },

    reviewFeedback(input: FeedbackReviewInput) {
      return Effect.flatMap(
        sqlEffect(
          sql,
          () =>
            sql.query(
              `UPDATE feedback
                 SET status = $2,
                     review_reason = $3,
                     reviewed_at = now()
               WHERE id = $1::uuid
               RETURNING id`,
              [input.id, input.status, input.reason],
            ) as Promise<{ id: string }[]>,
        ),
        (rows) => {
          const [row] = rows;
          if (row === undefined) return Effect.succeed<AdminFeedbackRow | null>(null);
          return getById(row.id);
        },
      );
    },
  };
}
