# Corpus ingest — the operator runbook

How to load the corpus (Quran, hadith collections) onto a store — the
self-hosted VPS Postgres post-cutover (ADR-0044) or any fresh
`DATABASE_URL`-named store of your own. Corpus loading is **operator-driven
from a local machine** and **cost-isolated from CI** (ADR-0037): the `Staging`
workflow carries no ingest job, so this document is the one place the whole
sequence — preconditions, the snapshot gate, the passes, verification — is
written down. `docs/VPS-OPERATIONS.md` is the manual for the box itself
(deploy, Postgres posture, backups); `docs/VPS-SETUP.md` stands a box up.

| Question                                         | Answered by                                                                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Why local, why one collection per pass           | [ADR-0037](../adr/0037-corpus-ingest-operator-driven-cost-isolated.md)                                                                                                         |
| Why snapshots bracket every pass                 | [ADR-0038](../adr/0038-corpus-snapshot-durability-guardrail.md)                                                                                                                |
| Which corpus is loaded where and why             | [SPECS §2](../SPECS.md#2-product-specification), [SPECS §3.7](../SPECS.md#37-integration-testing-real), [ADR-0037](../adr/0037-corpus-ingest-operator-driven-cost-isolated.md) |
| What was actually run on the project's own store | this file's **A full-corpus run** (appended per run)                                                                                                                           |

## 0. Preconditions (check before the first paid pass)

The ingest CLI reads a `.env` at the repository root (`.env.example` documents
every key; the serving process never reads this file). Three groups matter:

| Variable                                                      | Why                                                                                                                                                                                          |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                                                | the store the pass writes to. Against the VPS: **an ssh tunnel** (§2.8 of the operations manual) with the URL at the **tunnel port** (`127.0.0.1:15433` locally, matching the CI convention) |
| `OLLAMA_API_KEY`                                              | the chat roles' key — parent-section summaries ride the Ollama Cloud row (`models.json`, ADR-0070)                                                                                           |
| `GOOGLE_EMBEDDING_API_KEY`                                    | the embedder's key — ingestion embeddings go directly to Gemini (paid terms, the corpus's own model and dimensions; ADR-0070)                                                                |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | the raw-source archive and the snapshot dumps (ADR-0038). Absent ⇒ the pass reports `archiveStored: false` and the ADR-0038 provenance precondition fails                                    |

Verify each before spending:

```bash
# the provider roles resolve (embedder must say gemini-embedding-001, missingKeys [])
bun -e 'import * as app from "./packages/infra/src/index.ts";
const c = app.loadProviderConfig();
console.log("embedder:", app.resolveRole(c, "embedder", { env: process.env }).provider.modelId,
            app.resolveRole(c, "embedder", { env: process.env }).missingKeys)'  # from repo root

# R2 reachable, snapshots listable
bun run db:snapshot list

# migrations current on the target
DATABASE_URL="$DATABASE_URL" bun run db:status:all
```

Tunnel (the DB is loopback-only; §2.8 of the ops manual is the source):

```bash
ssh -N -L 15433:127.0.0.1:5432 <your-own-login>@<host>   # your own login, per §2.8; keep open for every pass
export DATABASE_URL="postgres://kajianq:$(cat ~/.config/kajianq/db-password)@127.0.0.1:15433/kajianq"
```

The connection role is `kajianq` (not the superuser) — it has the corpus
tables' read/write through the adapter, which is all a pass needs. The
password lives in `/etc/kajianq/db-password` on the box (root 0600); off the box
it is your own 0600 copy at `~/.config/kajianq/db-password`, created in
[`docs/VPS-SETUP.md`](./VPS-SETUP.md) §3 and kept in your password manager too.
Never in shell history, never in argv. The export
above is an **environment** assignment — the CLIs read `DATABASE_URL` from the
environment, which `ps` does not show — and the value is read from the file
rather than typed, so the history holds only the substitution. A `psql` call
takes the password from `PGPASSWORD` with `-h`/`-p`/`-U`/`-d` flags (§2.8),
never `psql "$DATABASE_URL"`.

## 1. The snapshot gate (ADR-0038 — no paid pass without it)

Every money-spending pass is bracketed by two verified snapshots. The staged
corpus is a paid asset; `bun run db:snapshot require <label>` is the gate, and
the pre-snapshot is verified before the first paid call.

```bash
# BEFORE the pass — the pre-snapshot
KAJIANQ_SNAPSHOT_ENCRYPTED_AT_REST=true bun run db:snapshot create pre-ingest-<utc-lowercase-t-z>
bun run db:snapshot verify pre-ingest-<…>          # must be clean: sha + corpus counts match live
bun run db:snapshot require pre-ingest-<…>         # the gate; fails loudly when missing/unverified
```

- Labels are lowercase letters/digits/dashes (`pre-ingest-20260926t0900z` —
  **lowercase `t`/`z`**; the CLI's regex rejects uppercase).
- Labels are immutable: a re-take is a new label, never an overwrite.
- The archive carries personal data (a whole-database `pg_dump`), so `create`
  demands the posture flag above — post-cutover the target is the VPS box
  (encrypted-at-rest posture, ADR-0043 decision 5).
- `verify` partitions tables: `doc_parents`/`doc_children`/`aligned_pairs`/
  `schema_migrations` must match the live database exactly; ledger/personal
  tables legitimately moved on and are only reported. A red verify is never
  "fixed" by re-snapshotting.

## 1b. What a pass costs, and the abort rule

Price is weighed per model by config (`models.json`); embeddings bill on the
paid row (~$0.20/MTok input) and parent summaries on DeepSeek. **Hard rule:
stop and report if a pass's reported `costMicroUsd` passes $5** — the recorded
figure is the config price applied to the pass's tokens, so this is a money
bound, not a formality (ADR-0037 — the report is persisted to `eval_runs` and
written by `HADITH_REPORT_DIR`).

The ingest runner embeds _and writes_ a whole run's children together: a pass
is all-or-nothing in cost (not in persistence — upserts commit per batch).
That is why a pass is bounded to **one collection**
(`--offset N --limit 1`), and why re-running a landed collection re-pays for
it: idempotency dedupes rows, never spend.

## 2. The pass sequence

For each collection (offsets in `HADITH_COLLECTIONS` order: bukhari 0,
muslim 1, abudawud 2, tirmidhi 3, nasai 4, ibnmajah 5, malik 6):

```bash
# 1. The free integrity check — no LLM/embedding spend, store untouched.
#    This is also how a collection's *declared* count is recorded.
bun run ingest:hadith -- --check --offset <N> --limit 1

# 2. The paid pass, snapshot-bracketed (§1).
bun run ingest:hadith -- --offset <N> --limit 1

# 3. Verify the landed count equals the declared count.
PGPASSWORD="$(cat ~/.config/kajianq/db-password)" psql \
  -h 127.0.0.1 -p 15433 -U kajianq -d kajianq -t -c \
  "SELECT metadata->>'collection', count(*) FROM doc_children
   WHERE metadata->>'collection' = '<name>' GROUP BY 1;"
```

`--only-missing` replaces the manual offset arithmetic when the set of
missing collections is unknown or more than one pass is planned:

```bash
# Reads landed counts through the store seam FIRST (a store read before the
# spend, never inside the embedding loop — ADR-0037's recorded revisit
# trigger), drops already-landed collections, and refuses a no-op paid pass.
bun run ingest:hadith -- --only-missing
# Combine with a range: narrow --only-missing to that range's slice.
bun run ingest:hadith -- --only-missing --offset 0 --limit 3
```

Guard semantics (ADR-0037, folded in from #141): a pass whose collections all
carry children already exits with an error naming the counts — a naive
`for i in 0..6` loop cannot silently re-pay for thousands of rows. Passes
whose `--offset` slice is empty after narrowing are skipped, not spent.

### 2b. The incremental property (verified, not assumed)

Re-landing a collection is forbidden outside that collection's own repair
(ADR-0037's consequence). After every pass, the already-landed collections
must be demonstrably untouched:

```sql
-- counts unchanged
SELECT metadata->>'collection', count(*) FROM doc_children GROUP BY 1;
-- rows not re-stamped: max(created_at) per already-landed collection stays put
SELECT metadata->>'collection', max(created_at) FROM doc_children GROUP BY 1;
```

The `--only-missing` guard makes a mistaken re-pay _impossible from the CLI_;
the two queries make it _visible_ if it happened by any other route.

## 2c. The kitab pass — a page-bound title

A kitab is ingested from a **typed transcription that carries the printed
edition's own page markers**, not from an OCR of a scan (ADR-0072). One title's
pagination belongs to exactly one edition, so a pass is per title and never
blends a second digitization into it. Every pass names the registry entry the
file is read as (`--work`); the entry carries the printed edition and the volume
set a citation renders. Read first, spend after:

```bash
# 1. Read + integrity check. Free: no store write, no provider call. It refuses a
#    transcription it cannot bind to a page (the marker closes the page it names,
#    so a span after the last marker has no page and must never inherit the one
#    above it), a file whose header does not confirm the recorded edition, and a
#    title whose volume set the registry could not establish, and a title whose
#    page markers close too small a share of the file. The read is whole-work by
#    default: it refuses a file whose markers do not cover every declared volume.
#    It reports what the file holds, including what it quarantined.
bun run ingest:kitab -- --work <work-id> --source <path-to-transcription> --check

# 2. The paid pass's arithmetic, priced from models.json. Free: no provider call.
bun run ingest:kitab -- --work <work-id> --source <path> --estimate
```

`--work` is one of the registry's ids. The header-confirms-the-edition gate reads
the file's own `#META#` block and refuses a mismatch on the title, the publisher,
the years the edition statement prints, the author death line, and the volume
statement where this title has a rule to read one. The free read also refuses a
transcription whose printed pagination runs backwards, a page marker outside the
declared volume set, a declared volume the file never reaches, and a title whose
registry declares a coverage floor the file falls below (the measured share is
in the refusal). `Pages` counts only markers that name a printed page, never the
volume-0 placeholder.

**The volume set is a registry fact with a provenance.** It is `header` when the
file's own `022.BookVOLS` is a plain count and the entry records it, `page-markers`
when the header states prose, an expression or nothing and the entry records the
volumes the page markers name, and `unestablished` when neither can establish it.
A marker-derived set is the file's own floor, not the print's: a readable
expression (`16*6`) is compared against it, and where the header states nothing
the report records `volumeVerified: false` instead of claiming completeness.
A statement no rule can read is carried verbatim in the report and never becomes
a number, and the completeness check stays on in every numbered case. A title
whose set is unestablished is **refused by name**, and the refusal states what the
file does carry, because a citation would otherwise have to invent the volume it
renders.

**A different producer schema is not admitted by a separator change.** Some
OpenITI files (the ShamAY Musnad exports, for example) use Shamela's own key
vocabulary — `Lng:`, `auth:`, `عدد الأجزاء:` — and carry no canonical
`022.BookVOLS` or `043.EdPUBLISHER`, so `meta.present` never becomes true and the
lexer refuses the line as `unclassified-line`: loud, not silent. Their
per-paragraph page markers also repeat pages, which the strictly increasing
page-order rule refuses even if the header were read. A producer adapter — a
header key map plus a non-decreasing page policy — is a follow-up decision, not
a lexer tweak; until then, such a file is not admitted.

The pass writes the **Arabic track and nothing else**: no translation is
requested, loaded or attached (ADR-0073), so `text_id` and `embedding_fallback`
stay null on every row and the Indonesian rendering is written when an answer is
written, never stored and never quoted as the source's words. `--translations` is
refused by name rather than ignored.

The paid pass is one command, and it is gated on the verified pre-ingest snapshot
of §1 — it refuses to start without the label:

```bash
bun run ingest:kitab -- --work <work-id> --source <path> --snapshot pre-ingest-<…> [--no-summaries]
```

Add `--no-summaries` to embed the corpus without the section-summary leg: the
summarizer role is not resolved and no summary call is made, so the pass needs
only the embedder credential, and parents are written without a summary field.
The summary has no reader yet, so the default keeps summaries on and this flag
defers them until something consumes them.

It re-reads the transcription exactly as `--check` did, so a refused file writes
nothing; archives the raw bytes to R2 through the `ObjectStore` seam
(`kitab/openiti/<work>/<fingerprint>/`, ADR-0073); then runs the standard
`runIngestion` path — one section-summary call per parent when summaries are on,
one embedding track of every chunk, and one persistent `IngestionReport` in `eval_runs` carrying the
counts, the quarantine (passages, characters and first source line per reason:
unheaded opening, unpaged placeholder, sharh) and the cost.

**What the staged Al-Umm costs on the default run** (measured on the transcription
itself: 2,234 page markers, 1,946 sections, 1,924 parents, 7,009 chunks, 5,949,009
characters of citable Arabic, nothing quarantined; prices read from
`packages/infra/src/providers/models.json` at run time, `--estimate` prints the
model ids it used, and `--no-summaries` removes the summary row):

| Step                             | Tokens                     | Price (micro-USD/MTok) | Cost (micro-USD)    |
| -------------------------------- | -------------------------- | ---------------------- | ------------------- |
| Embedding, one track             | 2,379,604 in               | 150,000                | 356,941             |
| Section summaries, 1,924 parents | 2,381,912 in / 307,840 out | 150,000 / 500,000      | 511,207             |
| **Total**                        |                            |                        | **868,148 ≈ $0.87** |

The arithmetic is `tokens / 1_000_000 × price`, with tokens estimated as
`characters / 2.5` and summary output planned at 400 characters per parent. The
character ratio is a **planning assumption, not a measurement of a tokenizer**: a
deliberately conservative Arabic budget, so the total is an order-of-magnitude
bound to be replaced by the report's own `costMicroUsd` after the first pass.
The table prices **one** embedding track, because one is all the run writes.

No paid kitab pass has been run: the snapshot gate of §1 and the owner's decision
on the estimate above are the precondition, and the run record in §4 gains its row
when one runs.

## 3. After the passes

1. **Post-ingest snapshot per pass** (or one after the final pass, per run
   label; ADR-0038): `create` + `verify`, cite both labels.
2. **Storage measured**: `df -h /srv` on the box plus
   `SELECT pg_size_pretty(pg_database_size(current_database()));` through the
   tunnel — the sizing numbers future decisions read.
3. **Golden Set smoke** (`bun run eval:smoke` against the serving URL +
   tunnelled `DATABASE_URL`, or a `Staging` run with `RUN_GOLDEN_SET_SMOKE`
   enabled): the post-cutover health signal when it runs — **a red smoke is
   an incident, not a flake**.
4. **Retrieval recall re-baseline**: a recall number measured on the smaller
   store does not describe the widened one; record the new mean per run
   (the `Staging` workflow prints it; the eval ledger persists it).
5. **Docs true in the same PR** (AGENTS.md living-documents rule): SPECS §2/
   §3.2 corpus numbers, §3.7's staging-corpus statement, `NOTICES/DATASETS.md`
   (confirm, don't assume), and the run record below.

## 4. A full-corpus run — append-only record

| Run                                 | Collections                                                                                  | Pre/post snapshot labels                                                                                                                                            | Landed counts                                                                                                                                                                                                                                                         | Cost                                                                                                                                                                                                      | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 2026-09-12 (Neon, staging)          | quran; malik                                                                                 | `pre-ingest-20260912t121320z` / `post-ingest-20260912t125416z`                                                                                                      | quran 6,236 + malik 1,829                                                                                                                                                                                                                                             | 126 micro-USD (malik pass)                                                                                                                                                                                | carried to the VPS by the cutover                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 2026-09-26 (VPS, full corpus, #213) | bukhari, muslim, abudawud, tirmidhi, nasai, ibnmajah (one pass each, `--offset N --limit 1`) | `pre-ingest-20260926t0642z` (127.8 MB) + per-pass `pre-ingest-20260926t{0722z,0802z,0837z,0908z,0952z}`; `post-ingest-20260926t1112z` (637.6 MB) — all verify-clean | bukhari 7,580 · muslim 7,360 · abudawud 5,272 · tirmidhi 3,924 · nasai 5,679 · ibnmajah 4,338 — each equals its declared `--check` count; quran 6,236 + malik 1,829 untouched (`created_at` still 2026-09-12). Store now 42,511 children / 804 parents / 37,014 pairs | 2,838 micro-USD total (709+571+409+416+417+316 per pass); every pass `archiveStored: true` with its report in `eval_runs` (runIds `5fc20306`, `aa6b5a91`, `590a35c0`, `ecf00c88`, `0492a146`, `2ada1d3f`) | DB 299 MB → 1,431 MB; `/srv` 2.5 GB → 4.2 GB of 125 GB. Snapshot `create` over the tunnel outgrew a 580 s window once the dump passed ~500 MB (one attempt killed; labels immutable, re-run clean) — run it without a timeout. Post-run health: the `Staging` workflow's Golden Set smoke against the widened store — 5/5 passed, 0 skipped, **mean retrieval recall 1.000**, citation validity 1.000 (Staging run `36217497055`, eval run `aee062dc`; ZAP + Schemathesis green on the same run) |

## Related

- [`docs/VPS-OPERATIONS.md`](./VPS-OPERATIONS.md) §2.4/§2.8 — snapshot CLI + the ssh tunnel
- [`adr/0037-…`](../adr/0037-corpus-ingest-operator-driven-cost-isolated.md) — operator-driven, cost-isolated
- [`adr/0038-…`](../adr/0038-corpus-snapshot-durability-guardrail.md) — the snapshot discipline
- [`adr/0036-…`](../adr/0036-embedding-benchmark-gate-retrieval-posture.md) — the embedding posture
- [`NOTICES/DATASETS.md`](../NOTICES/DATASETS.md) — the corpus sources
