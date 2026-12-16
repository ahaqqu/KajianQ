# KajianQ / DARS

KajianQ is an open-source Islamic classical-knowledge chatbot for the Indonesian Muslim public, built on DARS — a generic, domain-agnostic RAG engine. Both live in a single monorepo: DARS as reusable workspace packages, KajianQ as the product app.

## Language

**DARS**:
The generic, domain-agnostic RAG engine (ingestion, routing, retrieval, generation, evaluation), shipped as workspace packages under `packages/`. Engine code must contain no Islamic-domain logic. Backronym: "Dynamic Automated RAG Solution"; also evokes Arabic _dars_ (lesson/study session).
_Avoid_: platform, framework, core

**KajianQ**:
The end-user product: an Islamic classical-knowledge chatbot, built as an app under `apps/` on top of DARS packages. Indonesian-first chat interface.
_Avoid_: the chatbot, the app (ambiguous — say KajianQ)

**Kitab**:
A classical Islamic source text (author died pre-600 H) ingested from Shamela/OpenITI, cited as Kitab, Author, Volume, Page, Bab.
_Avoid_: book (ambiguous with generic books)

**Volume set**:
The printed volumes a title's pagination covers, and therefore the volume numbers a kitab citation may name. Recorded once per title and established either from the transcription's own header statement or from the volumes its page markers name; a title whose set cannot be established is refused rather than cited with an invented volume.
_Avoid_: jilid count, volume count (when it is really the set), number of books (ambiguous with kitab sections)

**Madzhab**:
One of the four Sunni legal schools, a four-value enum the router classifies into: `hanafi | maliki | syafii | hambali`. The classification lands on the Trace and is neither a retrieval filter nor a comparison axis while stored rows carry no such key (ADR-0071).
_Avoid_: sect, denomination, school (unqualified)

**Matn**:
The original authorial text of a kitab, as opposed to commentary written about it. Of a hadith: the body text, as opposed to its Isnad.
_Avoid_: original text (ambiguous)

**Matn identity**:
The canonical hadith a narration belongs to: every chain that narrates the same report, allowing different wording, shares one identity, and another narration that states the same ruling or merit shares it for citation validity. Recorded in a curated, owner-signed map whose entries state their **relation** — `same-report` for one report's chains, `same-ruling` for another narration of the ruling — and both relations gate; identity is never inferred from the citation number, so citation validity can accept a stated parallel or the same ruling without accepting an unrelated hadith.
_Avoid_: citation number, hadith ID (ambiguous with the corpus row)

**Same report**:
The relation between two addresses that narrate one report, allowing different wording and a different chain. Recorded as `same-report` in the curated identity map; one of the two relations the citation gate reads.
_Avoid_: same hadith (ambiguous with the corpus row), parallel (unqualified)

**Same ruling**:
Two addresses that carry the same ruling, instruction, or stated merit — a proposition the report asserts, such as the merit of reciting the Quran — but are not the same report: a different wording, occasion, or chain, so neither is a parallel chain of the other. Recorded as `same-ruling`; a citation of such a narration satisfies citation validity, while the exact-address measure still needs the required address or an alternative the row opted in to.
_Avoid_: parallel chain (that is a same-report relation)

**Verse pair**:
Two Qur'an addresses the owner rules one piece of evidence, recorded together in a curated identity map with the pair's own rationale; the pair is the unit, so a verse outside it has no identity and no rule that merely shares a name admits another.
_Avoid_: equivalent verse (unqualified), name match (that is not the curation)

**Sharh**:
A commentary written to explain a matn. Ingestion must distinguish sharh from matn and never mix them in one chunk.
_Avoid_: commentary (ambiguous in English prose)

**Grade**:
A hadith's authenticity classification: `mutawatir | sahih | hasan | dhaif`. Dhaif material is always flagged to the user with a warning. v1 stores one headline grade per hadith; from v2 (ADR-0012) a Grade attaches per Isnad, because the same matn can be sahih via one chain and dhaif via another, and the Grade a reader sees is the Isnad's own, with its Grader (ADR-0066).
_Avoid_: score, rating

**Sahihayn**:
The two collections the term names — Bukhari and Muslim — whose content is canonically sahih. A hadith from either that carries **no stored Grade** is **read as sahih** at read time: the collection itself is the basis, so the reading fabricates nothing and writes nothing (ADR-0060). Its scope is exactly the two places a Grade decides retrieval — the Sahih hierarchy bonus and a `grade: sahih` filter — so a citation label still renders what the corpus stores, a Grade the source did store always wins (a sahihayn hadith graded dhaif stays dhaif), and an ungraded hadith from any other collection stays ungraded.
_Avoid_: sahih collection, canonical two, "the two sahihs" (unqualified), upgrading (that is a new Grade, not a reading)

**Principle**:
A general Islamic legal/ethical maxim (e.g., _yusr_ "ease", _rahmah_ "mercy", _dharar_ "harm must be removed"). It functions as an interpretive lens, but v1 has no layer that routes for one or cites one as ground (see **Principle Index**, ADR-0071).
_Avoid_: value, theme, concept (ambiguous)

**Principle Index**:
A curated table of Principle documents with verified source anchors. No stage reads it and none is planned: a Principle is a lens, not evidence, so it cannot ground a citation, and an answer built on one would either break the answer-from-context rule or refuse (ADR-0071).
_Avoid_: principle table, rules index

**Smart Router**:
DARS's 4-stage retrieval orchestrator: (1) intent detection, (2) query decomposition, (3) source routing with metadata filters, (4) context assembly. Not a mere classifier.
_Avoid_: classifier, router (unqualified)

**Source routing**:
The Smart Router's stage 3: choosing which source types a question is answered from and which metadata filters retrieval runs with. The **rules decide and the model only hints** — the sources are the **union** of what a reply's Query category implies and what every Sub-query's own role implies, so the search covers every part the route decomposed (an area no rule covers selects none, so a reading that settled nothing cannot narrow the corpus on a guess, and no role may narrow that unfiltered selection back), a caller's own filters always win, and the decision is recorded on the Trace as the typed `source_routing` event carrying the selected sources and the exact record of the decision, while the store receives that same decision with each value's derived case attached as data — the event publishes the decision, never the widened record the search binds; a dimension the caller pinned reaches the store verbatim while the event publishes its normalized projection, and a pinned key outside the filter vocabulary fails the run rather than being dropped. **The Sunnah is never out of reach:** the Query category is a sample, so every non-empty selection names `hadith`, and the two scriptural areas (`quran`, `tafsir`) select one shared breadth because a question about the Quran is answered from it, its commentary, and the Sunnah that carries the practice asked about — which of the two the reading settles cannot change what is searched. The filter dimensions are `sourceType` and `grade` — the metadata keys the corpus carries; each is a set, bound as `metadata->>key = ANY($n::text[])`, and a dimension the store cannot express or the corpus cannot satisfy is a failure, never a dropped key. One value also matches a row that stores no value for its key: `grade: sahih` selects the ungraded sahihayn (see **Sahihayn**), supplied to the store as data so no other dimension and no other value widens. The router still classifies Madzhab and TextLayer, and those classifications stay on the Trace, but they are not filters until stored rows carry their keys.
_Avoid_: index selection (that is one half of the decision), routing hint (that is the model's suggestion, not the decision), reranking (a different stage)

**Authority order**:
The precedence the **system prompt** enforces when the context carries more than one kind of source, per _kaidah usul_: Quran → Hadith (mutawatir > sahih > hasan; dhaif flagged) → Tafsir → Kitab. It says which evidence governs when sources disagree, and it is deliberately **not** the Presentation order.
_Avoid_: source priority (vague), ranking (that is fusion scoring), presentation order (the other one)

**Presentation order**:
The order the **assembler** lays the Generator's context out in: Quran → Tafsir → Hadith → Kitab → anything the order does not name, last. It says how the evidence is presented and is deliberately **not** the Authority order. A source type the order does not name sorts below every named one rather than being interleaved by score; within a slot, the fused score decides.
_Avoid_: authority order (the other one), source order (ambiguous between the two), context order (vague)

**Filter relaxation**:
What the retriever does when the routing decision's filters match nothing: it **probes** them, one dimension at a time, instead of discarding the whole record. Each probe omits a single dimension, runs a search, and is recorded on the Trace (the dimension, the record the retry ran with, the hits it returned, whether it was adopted); only a drop that finds hits is kept for the run, so the record any search ran with is `intended − every adopted drop`, and a probe that changed nothing leaves the route's own decision intact. It exists because an inferred hint that empties the context makes the answer uncitable, and the wholesale drop it replaces silently widened the question. Bounded to **one diagnosis per run**: the hints are a property of the request, not of one sub-query's embedding.
_Avoid_: fallback search (the Router fallback is a different mechanism, about an unusable reply), retry (unqualified), filter pruning (loses the recorded probe)

**Intent**:
The router's classification of what kind of question was asked — `factual | ruling | analogy | comparison | history | aqidah` — recorded on the answer's Trace and shown in its technical layer. One of the closed classification vocabularies the domain pack owns; a value outside it is unusable, never recorded as an understanding.
_Avoid_: query type (the spec's older field name — the field is `intent` in every stage, trace and contract), category (that is Query category), classification (vague)

**Query category**:
The subject area a question falls in — `quran | hadith | tafsir | fikih | aqidah | tasawuf | sejarah | adab | general` — which decides the decomposition rules that fire and, later, the sources source routing selects. Distinct from Intent: the category says what the question is about, the intent says what kind of question it is.
_Avoid_: subject (ambiguous with a source type), topic, domain (that is KajianQ's whole domain), tag (the Golden Set's labels are tags)

**Sub-query**:
One retrieval query a question is decomposed into (2–4; one when the verbatim question is the only distinct text available). It carries a role (`factual`, `dalil`, `sanad`) and an origin (`model`, `rule`, `fallback`), is embedded and searched on its own, and its results are fused with the others'. A text that carries no letter and no digit in any script — whitespace, punctuation, an emoji, a zero-width space or joiner, a control character — is not one of these, **whatever its origin**: it cannot retrieve, so the stage **drops** it, the reply's phrasing and a composition rule's own text alike. The `factual` rule's text _is_ the caller's verbatim question, so a content-free question's `factual` entry is dropped rather than spending an embed and a pair of searches on itself; the dalil/sanad templates carry words of their own, so the text-level drop is what is unconditional and origin-free, while a question that is not a query is never decomposed at all (see Content-free question). A model-written text that reproduces the routing prompt's own instruction text — an instruction line or rule clause, a schema field line, or a listing of the reply schema's fields — is instruction text rather than a retrieval query: the router reading drops it before the fan-out, and drops such a rationale from the intent event, while the caller's verbatim question is never subject to that drop. The guard folds case, width, zero-width/format characters and separators on both sides, matches only the prompt the call carried (the follow-up rule's lines apply only when prior turns rode the call), and is a deterministic text backstop, not a semantic check: a paraphrase that reproduces none of the prompt's instruction text is not caught, and sub-queries have no reviewer gate (the answer-level reviewer gate protects delivered answer text, not the Trace's sub-queries). The role says what the sub-query is for and the origin says what produced it — `rule` is a composition rule's own addition, its template or the caller's verbatim question as the `factual` rule's text — so a rule-added or fallback sub-query reads as such on the persisted trace row; the user-visible Trace frame's technical layer shows the intent and the sub-query texts, not the role/origin labels.
_Avoid_: fan-out query, expansion (that is Query Expansion), variant (that is a terminology-graph lemma), refusal (that is the answer's — see Refusal; the router drops a content-free text, it does not deliver a refusal)

**Content-free question**:
A caller's text carrying no letter and no digit in any script — whitespace, punctuation, an emoji, a zero-width space or joiner, a control character the store can hold. It is not a query, so the Smart Router's stages 1–2 **decline it before the model call**: no classification is asked for, no composition rule fires (every rule's text embeds the question, and there is no question to embed), the fan-out is **empty**, nothing is embedded and nothing is searched, and the **Router fallback** — no sub-query, no source selected — is what the Trace records, marked `contentFree` beside `fallback` on the intent event. The run still answers — with the **Content-free decline**, and no provider call at all — and its `retrieval` event is recorded carrying an empty chunk list. Gating on the question, rather than on the texts of a reply, is what keeps the class free: a model asked to decompose a non-question obeys its own count rule by inventing retrieval queries for it, and those carry letters, so no content test can tell them from a real angle.
A text the store cannot hold as the same text it was sent — one carrying U+0000, or an unpaired surrogate — is **not** this class and never reaches the admission: the request contract rejects it as an invalid body (`400 invalid_request`), because a message that would be stored as something other than what was sent is not a message the run can decline.
_Avoid_: blank message (the wire's field is `message`; the class is Content-free question), refusal (the answer for it is the Content-free decline, not a Refusal)

**Content-free decline**:
The answer the run delivers for a Content-free question: canned, localized product copy (`id` first, `en` alongside) that the same input always yields, so the path costs nothing by construction rather than by measurement. The **answer stage does not run**: the run is declined before the generator and the reviewer are entered, so no provider call of any kind is made and the trace carries no cost record for the path. What selects it is the router's own gate — the route's `contentFree` marking — never a second reading of the text, because the answer has to be about the route that was actually declined. It is a first-class answer: the run's settled text, recorded on the persisted trace — as a `refusal`-kind record under the decline's own trigger — and rendered from that record, never a bare HTTP response. Skipping the two stages is the pipeline runner's decision, because it spans them (ADR-0021).
_Avoid_: refusal (a Refusal answers a content-bearing question the evidence could not support; a decline answers a text that is not a question at all, and the two are told apart by their trigger and by their copy), empty answer, fallback answer (that is the Router fallback — a route, not an answer)

**Query decomposition**:
The Smart Router's stage 2: turning one question into the Sub-queries retrieval fans out over. The caller's verbatim question is always one of them, a `rule`-origin `factual` Sub-query; the router LLM phrases its own on top of it as additional angles, and the domain guarantees the rules' coverage — a factual sub-query whenever the question itself carries a letter or a digit, a dalil/sanad one when its rule fires — and the count. A model-written text reproducing the routing prompt's own instruction text (the guard matches the prompt the call carried) is instruction text rather than a retrieval angle, and the reading drops it before this stage sees it (see Sub-query); a paraphrase that reproduces none of that prompt text is not caught.
_Avoid_: query splitting, fan-out (that is the retrieval behaviour, not the stage)

**Router fallback**:
What the router routes to when no model reading routes the query: one factual Sub-query made of the verbatim question, marked as the fallback on both the sub-query and the intent event, so the Trace never presents it as a classification the model made. It has two triggers — the model's reply is unusable (unparseable, or a classification outside the vocabularies), or the caller's text is not a query at all, which the route declines before the model call and marks `contentFree` beside `fallback` so a trace reader can tell the two apart; the second carries no sub-query, because a text with no letter and no digit cannot retrieve.
_Avoid_: default route, degraded mode (implies a configuration state rather than a per-reply failure)

**Trace**:
The per-answer record of how it was built — router intent and Query category, Sub-queries with their roles, the sources the answer cited, the retrieved chunks with scores, each chunk's parent **Section summary** where the trace carries one, the models that served it with what each did, tokens, cost. User-visible in expanded form per ADR-0007, cited sources first and the consulted passages one tap deeper; a fuller version lives in admin.
_Avoid_: log, debug info

**Section summary**:
The LLM-written overview of a parent document's theme — a surah, a hadith section or a kitab chapter — generated at ingestion and stored on the parent's metadata. It is orientation only: shown in the Trace panel's technical layer once per parent section, labelled as AI-written, never part of the assembled context, never evidence and never read by the answer path (ADR-0075).
_Avoid_: chapter context (implies it is evidence), AI answer (it never appears in an answer)

**Admin access log**:
The append-only record of an operator's reads on the admin surface — when, which route, and a summary of the filters' dimensions. It never carries a question, an answer or a search text, and a read that cannot be recorded is not served; the window bounds what the nightly cleanup may reclaim (ADR-0064).
_Avoid_: audit trail, access history (both imply a wider record than this one is)

**Golden Set**:
The versioned collection of Indonesian/English test questions with expected sources and citations, run against real services as the integration-test regression gate.
_Avoid_: eval set, test set (unqualified)

**Terminology Glossary**:
The planned bilingual terminology **concept graph** mapping Indonesian and Arabic religious terms to shared language-neutral concept nodes with typed relations (broader/narrower/related/part_of); its schema lives in Postgres (`concept`, `lemma`, `concept_relation`, `lemma_evidence` tables), but it holds no data and has no ingestion path or consumer yet. To be built via LLM extraction from aligned Quran pairs with human review; seeded from license-safe resources (QSAC, Quranic Arabic Corpus, Arabic WordNet, Wordnet Bahasa). Supersedes the flat bilingual term table (ADR-0014). Planned for Query Expansion.
_Avoid_: dictionary (ambiguous with generic dictionaries), glossary table (superseded — implies the flat variant-table model)

**Query Expansion**:
Planned Smart Router stage-2 augmentation that will emit Arabic term variants from the Terminology Glossary as an additional retrieval channel alongside the Indonesian sub-queries, fused via RRF. The router LLM will receive the relevant concept slice (1–2 hop subgraph) as prompt context and pick contextually appropriate Arabic expansion terms; expansion candidates will be recorded in the Trace. Expansion only — never replaces the original user query; never whole-query translation (rejected in favour of expansion; ADR-0014).
_Avoid_: query translation (a different, rejected mechanism)

**Deep Think**:
The opt-in retrieval mode for comprehensive-coverage questions: iterative rounds (draft → gap detection → re-retrieve) over a deep candidate pool (50–100 chunks) with cheap-tier relevance filtering before assembly, under hard budget caps. The Trace shows coverage (passages examined vs. used). Never "read all documents into the context" (ADR-0011).
_Avoid_: deep research (marketing term), read-all (rejected approach)

**Citation**:
A source reference rendered on an answer (e.g. `QS. 2:255`, `HR. Malik no. 18`), grounded against retrieved chunks and resolved for the UI from the answer's persisted trace — never re-parsed from answer text client-side (ADR-0040). The inline span renders as a chip that opens the passage's Arabic original, translation, grade, and source.
_Avoid_: reference link (implies a URL), footnote

**Citation Work Form**:
A citation name the work registry declares for a kitab: its full title, its author, its title with the author in the printed order, or its curated **Short Title**. The work a kitab citation names is read from the token immediately before the address and resolved exactly against these forms; a token that resolves to none, or to more than one work, refuses (ADR-0074).
_Avoid_: work alias (implies a synonym the registry did not declare), author match (that is one form, not the rule)

**Citation Carrier**:
The trace-retrieved chunk id of the passage a citation points at — the passage's identity, not the citation's own. A citation row is one grounded span occurrence, named by the pair (label, carrier): one address printed by two works is two labels on different carriers, while a range and its head are two labels on one carrier, and one passage cited twenty times is twenty rows on one carrier. A chip, and a feedback flag on it, therefore names its row by the pair, never by the label or the carrier alone (ADR-0040). The carrier is always one of the answer trace's own retrieval refs.
_Avoid_: source id (that names the work), label id (a label is shared by works), row id (a carrier is shared by a passage's occurrences)

**Short Title**:
A work's curated citation name shorter than its full title (for example `Ihya`), declared in the registry beside the title and author. It is not derived by trimming the title or the author's name: only a declared short title is a citation work form (ADR-0074).
_Avoid_: abbreviation (implies a mechanical shortening), nickname

**Chat Session**:
An anonymous user's conversation: a `chat_sessions` row whose turns are `chat_messages` (user question, assistant answer with its answer trace). The client persists the session id locally once the reader has agreed to keep the conversation in the browser, and for the tab only otherwise (ADR-0063); follow-ups append to it, and "new session" starts a clean one (ADR-0017 stakes, ADR-0040 rehydration).
_Avoid_: chat history (ambiguous with the transcript), thread

**Rehydration**:
Restoring the full transcript — messages plus their derived citation payloads — from the server whenever the chat page mounts (a reload or a return to the route), via `GET /v1/chat/sessions/:id/messages` (ADR-0040). There is no offline store; chat needs network.
_Avoid_: cache restore, sync

**Dhaif warning**:
The deterministic notice the product appends whenever a cited hadith is graded weak — `[Peringatan] Hadits yang dikutip berderajat lemah (dhaif); tidak dapat dijadikan dalil utama.` — rendered in the UI as a visible warning card, never as ordinary prose (spec §2.2).
_Avoid_: weak-hadith disclaimer (it is a warning, not a disclaimer)

**Machine-translation label**:
The ADR-0073 label shown with every machine-made translation — `Terjemahan mesin — lihat teks Arab asli` — one Indonesian constant, no EN variant, always alongside the Arabic original it points to. It is emitted only for a translation whose chunk carries machine provenance; no corpus producer sets that flag.
_Avoid_: auto-translate badge (drifts from the fixed copy)

**Ulama disclaimer**:
The product's canonical not-a-fatwa/consult-ulama copy — `Jawaban ini bukan fatwa; rujuk ulama untuk keputusan hukum.` (ID) and `This answer is not a fatwa; consult a scholar for legal rulings.` (EN) — written by the Product rules. The canonical close accompanies every answer the Product rules decorate — a pure refusal is exempt — and is that answer's final paragraph, written once by the rule; a unit is deleted only when its normalised token sequence equals one of the rule's disclaimer templates, a closed set, so any unit carrying another token is preserved byte-for-byte beside the close (a paraphrase outside the set, or a byte-equal copy the draft embedded in a larger unit, stays where the draft put it) and no sentence is ever deleted for resembling a disclaimer (spec §1.5, ADR-0057).
_Avoid_: fatwa notice, legal disclaimer (generic — names no claim), weak-hadith disclaimer (that is the Dhaif warning)

**Feedback anchor**:
The element reference a feedback report carries (#13): a thumbs row anchors `answer`; a flag anchors one Trace element — `chunk` (a trace chunk id), `citation`, `translation`, or `grade` (a citation row: its label and its **Citation Carrier**), or `chain` (that row plus one chain entry's position, grade and grader) — with exactly one reason category per anchor type (`irrelevant_chunk`, `wrong_citation`, `bad_translation`, `questionable_grade`). A stored report may carry the retired category `bad_machine_translation`, which stays readable and labeled but is no longer written. The server stores a flag only if the persisted Trace grounds the anchor, resolving a citation flag by the occurrence pair — the row's label and its **Citation Carrier** — so the report lands on the row the reader saw; flags persist as rating −1. Identifiers come from the shared contract's frames only, never free-form coordinates (ADR-0007).
_Avoid_: report tag, flag type, feedback reason (unqualified)

**Narrator**:
A resolved transmitter (rawi) in an Isnad: one row in the narrator catalogue, carrying the canonical Arabic spelling plus every recorded variant. Two narrators may share a name; identity is settled by resolution, never by the name string, and a narrator is never merged on name alone.
_Avoid_: source (ambiguous with a cited work), transmitter (unqualified), chain link

**Name cluster**:
A folded-name group written to the narrator catalogue as a provisional row while identity is unresolved: every raw spelling that folds to the same text is one cluster, so two people who share a spelling share the row. The row's metadata records its basis (`folded-name`), the folded name, its raw spellings and its mention count as provenance; a Name cluster is not a Narrator and no read may present it as an identified transmitter.
_Avoid_: narrator (unqualified — that is the resolved person), alias, dedupe

**Kunya**:
The teknonymic name element a narrator is known by, typically "father of …" (e.g. Abu Hurayra), stored as the source states it. It is neither the canonical name nor a spelling variant of it; null when the source records none.
_Avoid_: nickname (vague), laqab (a different name element)

**Laqab**:
The descriptive honorific or epithet attached to a narrator's name (e.g. al-Siddiq), stored as the source states it; null when the source records none. Not the kunya and not a spelling variant of the canonical name.
_Avoid_: title (vague), kunya (a teknonym)

**Tabaqa**:
The generation label a source gives a narrator in the Isnad (the tabaqat classification), stored as the source's own text rather than an integer level: classification systems differ between critics, and a bare number would imply a system the row does not record. Null when the source states none.
_Avoid_: level, generation number (both imply one universal scale)

**Critic assessment**:
One hadith critic's recorded verdict on a narrator, as jarh wa ta'dil records it: the critic's key, the critic's own verdict term (`thiqa`, `saduq`, `la-ba'sa-bihi`, `dhaif`, `matruk`, …), and where the critic recorded it. Stored as a map keyed by critic, kept verbatim; the vocabulary is open, never a closed enum, because the discipline distinguishes terms a closed list would merge. Distinct from a chain's Grade, which classifies the Isnad rather than the narrator.
_Avoid_: rating, score (imply a numeric scale), narrator grade (the Grade is the chain's)

**Isnad**:
The ordered chain of narrators through which a hadith was transmitted. From v2 stored as structured rows (narrators + chains), not prose; grading applies to the Isnad, not the Matn (ADR-0012).
_Avoid_: sanad (unqualified romanization drift), chain (unqualified)

**Grader**:
The hadith critic or source whose verdict a chain's Grade is: the name that accompanies the grade, never implied. A Grade never travels without its Grader — a row stating a grade but naming no grader is unreadable, and a read that meets one refuses rather than rendering an unattributable verdict.
_Avoid_: source (that is the cited work), authority (vague)

**Chain evidence**:
The Isnads stored for a passage that reached retrieval context, read together with their narrator rows and recorded on the Trace: their stored order, each row's Grade and Grader, and the narrator spellings resolved by id. The citation sheet and the downloaded conversation render that recorded evidence — never a fresh read, and never a selected best row — so a passage whose chains disagree reads as disagreement; a list the read bounded is a prefix and says so, and a chain-bearing passage the read did not reach is marked unread rather than given a flattened headline grade.
_Avoid_: chain metadata (implies a summary), sanad list (unqualified — a bounded list is a prefix)

**Takhrij**:
Naming, for a report, the collection and Isnad that carries it together with another collection's Isnad carrying the same report. Permitted only from the context's own chain evidence — each named record with its Grade and Grader — never from the model's memory of the collections.
_Avoid_: sourcing (vague), cross-reference (implies a citation-number lookup)

**Hasan li-ghayrihi**:
A hasan Grade a report reaches through corroboration, when several weak Isnads of one Matn strengthen one another. Claimable only where the retrieved evidence itself shows more than one Isnad for that report; a single weak chain stays flagged dhaif and is never upgraded by the model's own judgement.
_Avoid_: strengthened hadith (ambiguous), upgraded grade (that names a different rule)

**Narrator reliability answer**:
An answer about a narrator's standing that rests on the catalogue's Critic assessment rows — each verdict with its critic and its source — rather than on recalled biography; where the evidence carries no assessment, the answer says so instead of inventing one.
_Avoid_: narrator grade (the Grade classifies the Isnad)

**Narrator Graph**:
The relational structure of hadith narrators (rawi) and the Isnads they appear in, built from Sanadset in v2 and traversed with recursive SQL over Postgres. Not a graph database and not GraphRAG.
_Avoid_: knowledge graph (implies GraphRAG-style entity extraction)

**Embedding Benchmark**:
The go/no-go gate harness (#9, ADR-0036) that compares candidate embedding models on ID→AR cross-lingual and AR→AR monolingual recall@10 over the real corpus, plus the ADR-0014 expansion micro-task (router LLM picks Arabic expansion terms from a glossary slice). Runs via `bun run eval:embed-bench`; results land in a versioned JSON report the ADR cites. Self-retrieval probes (a doc's own track text as query, reusing its track vector) measure the pure alignment of the embedding space.
_Avoid_: leaderboard comparison (implies hosted benchmarks), recall test (unqualified — the gate measures specific directions with fixed floors)

**Retrieval Posture**:
The decided shape of the retrieval layer from the Embedding Benchmark: which embedding model serves as the `embedder` default and whether serving is AR-only or ID-fallback fusion over the dual-index schema. Recorded in ADR-0036; switchable without re-embedding (ADR-0013).
_Avoid_: retrieval strategy (vague), embedding config (implies the whole provider config)

**Surah Scoped Expansion**:
The deterministic retrieval path that reads a surah's children — from a surah or verse the verbatim question names, or from a verse retrieval returned when that surah fits the read's budget — and adds a bounded window of them alongside the fused hits. A question names a surah by an explicit address, by a name behind a marker word, or by a description the curated description table carries — a whole positional phrase that fixes its Quran referent on its own, which no natural qualifier may move; never a fragment, a bare form, a qualifier-moved phrase or a tradition-named description, whose referent rests on an attribution the product does not assert at retrieval time; the phrases are curated per language, the table carries none, and a description outside it is a recorded residual in every language, not a second detector — and the window begins at the reference: the surah's opening, or the named verse's own position, so a verse past the opening window is still supplied by this read; a completion reads from the surah's opening, because the verse a question needs may precede the one retrieval returned, and it fires only for a surah one bounded read can hold. Its two triggers share one budget, `SCOPE_EXPANSION_CAP` (default 12, `0` disables, the named reference spending it first), its trace is the typed `scope_expansion` event — a completion records its surah under the `retrieved_surah` key, with the budget that read was given, and a target this shared budget never reached leaves a skipped record naming its surah and why — and chunks it adds carry `origin: "scope_expansion"` — a label the user-facing Trace frame projects, while the eval outcome reports this path's contribution as `expansion.chunks` beside `expansion.fusedOnlySourceTypeRecall`, the source-type recall of the refs fusion produced — the unlabelled rows plus a promotion rule's rows, so every path that **adds** a ref is excluded from that leg, not only this one — and for a question that names a reference this path satisfies the scored source-type recall leg by construction. It exists because a short formulaic verse is unreachable for a whole-surah meta-question by similarity alone (#142), and a fused verse of a short surah can leave the surah's opening outside the context because the neighbourhood read stops one ordinal out; the named trigger is keyed on the question so the router's paraphrase cannot move it (#241), and the completion's trigger is what retrieval returned. Recorded in ADR-0045.
_Avoid_: surah-reference scoped expansion (names only the question-named trigger; the path also fires on a retrieved short-surah verse), scope expansion (unqualified — ADR-0014's Arabic term expansion is a different mechanism), reference expansion (implies an explicit `QS. n:m` only), query expansion (that is ADR-0014)

**Retrieved-Verse Neighbourhood Expansion**:
The second deterministic retrieval path (ADR-0049, #274): when the retrieved context already holds a verse, the verses **around** it — its ordinal neighbours in the same parent — join the context. Its trigger is a **retrieved row**, like the short-surah completion, but its window is the passage's ordinal neighbourhood rather than a whole surah: the anchors are the child ids retrieval returned, the adapter derives each anchor's parent and `ordinal` from the stored row (never from a second source of truth), and a truncating cap spends the budget on the best-ranked evidence's neighbourhood. Bounded twice, both read at the composition root: `NEIGHBOUR_EXPANSION_RADIUS` (default 1, how many ordinals on each side) and `NEIGHBOUR_EXPANSION_CAP` (default 12, how many chunks it may add — an **independent** budget, so a surah-naming Quran question can add the scope cap plus this one). `0` disables either knob; a negative value is a typed config failure. Chunks it adds carry `origin: "verse_neighbours"` and the typed `neighbour_expansion` event records the anchor ids read in priority order plus `returned`/`radius`/`cap`/`truncated`. It exists because the generator extends a retrieved verse into a citation **range** whose head it was never given (#274's `gs-v0-001` incident). Recorded in ADR-0049.
_Avoid_: neighbour expansion (unqualified — ambiguous with the surah scoped expansion above), context window (that is the prompt budget), adjacent-verse retrieval (implies a derived position rather than a stored row)

**Citation-Label Lookup**:
The third deterministic retrieval path (ADR-0058, #277): a citation label the **verbatim question** names — a hadith's collection and number, an ayah's surah and ayah — is read from the corpus's stored identity for it and added alongside the fused hits, because an exact number is an identifier rather than a topic and the passages around it can outscore it for similarity. Detection is the citation grammar the gate already uses, folded to the corpus's collection spelling; a form that names no single stored address (an un-ingested work, a range, a list, a collection the corpus does not carry) is not resolved, and the event names the form and the reason so a declined label never reads as a question that named none. Its budget is `LABEL_LOOKUP_CAP` (default 8, `0` disables, a malformed value is a typed config failure); a label whose identity no stored row carries adds **no** chunk — the lookup never renders a passage from the parsed string, so the answer is the canonical refusal and the trace records the miss. The read is identity-addressed, so a label the caller named outranks the route's inferred filters — the same footing as the scoped and neighbour reads — while the grade rule still flags a weak chunk it brings in once the answer cites it. Chunks it adds carry `origin: "citation_lookup"` and the typed `citation_lookup` event records the labels named, the missing ones, the forms seen and declined, `returned`/`cap`/`truncated`.
_Avoid_: label search (implies a text search), citation retrieval (unqualified — the citation validator is not a retrieval path), hadith lookup (it covers ayah labels too)

**Caller-Query Priority**:
The retrieval guarantee that the caller's own question is a priority angle (ADR-0062): the caller sub-query — the entry carrying the caller's verbatim question, whether the decomposition repair or the router's deterministic fallback produced it — is the one query guaranteed to be phrased in the user's vocabulary, and the router's paraphrases outnumber it in fusion, so its leading dense hits are selected from the list its own search returned and enter the context whatever their fusion rank. They carry `origin: "caller_priority"` and lead their presentation slot in the assembled context, in the order the caller's own search ranked them; the label is what keeps the decision-model rerank from reordering them away, because a labelled chunk keeps the position retrieval gave it, and the assembler's dedicated rule places them ahead of every unlabelled row in that slot whatever the fused score or the rerank probability says. Bounded by `CALLER_PRIORITY_K` (the retriever's default; a configured bound may lower it, never exceed the contract's ceiling), it issues no embed, no store read and no vendor call: the caller's search already produced the list. A row already in the set is moved and labelled, never duplicated, and keeps a more specific arm's label; the typed `caller_priority` event records the bound, the ids, and which of them the returned set already held.
_Avoid_: query boost (it changes no fused score), caller weighting (it is not a fusion weight), query expansion (that is a different mechanism)

**Addressed Evidence**:
The citation addresses the **verbatim question** names that the assembled context actually carries — a hadith's collection and number, an ayah's surah and ayah, matched against the chunks' stored identity metadata and source type (ADR-0055). It is deterministic: the citation grammar scans the question, the same identity pairs the citation-label lookup reads are joined to the assembled chunks, and a label the context does not carry — or a question that prints none — yields no addressed evidence. A derivative row keyed to the same address is not the passage the label names, so the join keeps the reference's own source type. It is the fact that contradicts a refusal: a pure refusal to a question with addressed evidence is reread with that passage named and the reading pointed at it, the canonical insufficiency sentence staying available for what the context does not state, while the plain second reading stays for every question without it. The model still writes the answer; the evidence's presence is what the code reads.
_Avoid_: cited evidence (that is the answer's citations), retrieved evidence (the whole context), lookup hit (the retrieval arm's chunks)

**Decision model**:
A model that answers typed structured questions (Choice / Score / Noul) over a supplied state instead of generating text — a different capability from chat and embedding, reached through the engine's `Decider` seam (ADR-0042). Its serving role is `decision`; its judgment is always a _screen_, never a verdict on its own. Not a chat model, not a judge.
_Avoid_: judge (reserved for the reviewer), classifier (implies a fixed label set)

**Reviewer pre-gate**:
The decision-model screen that accompanies the reviewer LLM (ADR-0042 adoption, #168): one batched decision call judging every citation of a draft ("does every address the citation declares have a passage that supports the claim as stated?", Noul, threshold 0.5), run after the deterministic citation validator and before the paid reviewer. Its outcome is trace content — a citation screen, never a delivery decision: the paid reviewer runs whether the screen cleared the draft or not (ADR-0076). The passage a citation is judged against is the text it **stands on**, read the same way the deterministic gate grounded it: a citation that declares a list of addresses — the Quran range, of any width — stands on every one of their passages, each carried with the address it was retrieved under, in declared-address order, and it is supported only when every declared address has a passage that supports the claim; a citation whose declared addresses do not all carry retrieved text is **unattestable** — never screened as if the claim were supported, recorded as `unclear` with its own recorded reason. Always active wherever the decision vendor's key is bound — there is no enable flag (owner decision 2026-09-19).
_Avoid_: citation gate (that is the deterministic validator), reviewer (the LLM tier it fronts), pre-check (vague)

**Refusal**:
The answer the product delivers when it cannot answer from retrieved evidence, carrying the canonical insufficiency sentence (`chat-prompts.ts` rule 1, ID/EN) and the trace's `refusal` event that `detectRefusal` reads. Three shapes share the sentence, and they earn different decisions (#439, #443): a **pure refusal** is a classified refusal that cites nothing _and declines_ — no citation-shaped span at all and nothing of its own beyond the sentence and the framing the product itself pins — the split's own boundaries are structure, not content (`isRefusalOnly`: the text carries the canonical sentence, and every segment is the #285 floor's own frame read in the floor's order — a leading or trailing word run of the frame's head or tail, or the frame entire (`"Mohon maaf, kami … untuk pertanyaan ini."` / `"Sorry, we … for this question."`), whose copy has one owner, `REFUSAL_FLOORS` in `chat-refusal.ts` — where a segment ends at terminal punctuation in either script, a paragraph break or a list item's own line) — and it ships verbatim: no reviewer call, no product rules, no invented warning, and it is the only shape read twice before it ships (ADR-0055) — reread on the same assembled evidence — or, when the question names a citation address the context carries, on that **addressed evidence** named in the reading — it is delivered only when the reread is a pure refusal too, because a hybrid has already answered and an asserting draft is refused deterministically, so neither is a decline a second reading could confirm; a **hybrid refusal** is the same sentence riding an answer that carries a citation-shaped span (`#436`) — that text is answer content, so the paid reviewer reviews it before it ships: the citation pre-gate screens its citations too, a passing review delivers it through the "Always" product rules and records `generator_refusal` only for that delivery, a failing or unreadable review delivers the reviewer's refusal under the `reviewer_fail` trigger, and with no reviewer wired or the call skipped the product's own refusal ships under that same trigger instead of the draft; an **asserting refusal draft** is the same sentence attached to a text that cites nothing and is not a decline, because its own sentences assert something — the shape whose own sentences make it content even though it cites nothing: the stage delivers the product's own refusal text in place of the draft's words, records the `refusal` event under its own `asserting_refusal_draft` trigger, and runs no rule (nothing is decorated, and no warning is invented for a text that cites nothing). A draft that reproduces a complete rule body of either language's generator system prompt — numbering kept, reformatted, or removed, whether or not the canonical sentence or a grounded example citation is present, and whether or not formatting split the sentence — is instruction text, not an answer, and takes that same backstop: the product's refusal under the `prompt_echo` trigger, no rule run, and no hybrid rules delivery. The fold is a cheap backstop, not the delivery guarantee: it matches a rule body modulo the markup forms it knows (inline emphasis, links and reference definitions, HTML tags and comments, entities, footnote markers, layout), and what slips past it reaches the paid reviewer; a failed, unreadable or missing review refuses the draft under `reviewer_fail`, an asserting refusal is refused under its trigger, and a pure refusal is the one shape delivered without a reviewer call. The reviewer's fail condition names instruction text addressed to the assistant, or a reproduction or paraphrase of the generator instructions supplied to it as reference, whether or not the draft also answers part of the question, however formatted, wrapped, encoded or marked up — hidden markup included. The classification is a substring match on the sentence (`isRefusalDraft`) and is deliberately not narrowed: what the classification must never do is skip a control the spec makes unconditional, or hand the reader assertions dressed as a decline. `refusalDraftDecision` is the one owner of those three shapes, of what each delivers and of the instruction-echo backstop — and, as its own FIRST row, of the deterministic gate's `ungrounded_citation` refusal, read independently of the sentence so the order cannot be lost to a reorder (#443); the next row is the instruction-echo backstop, also independent of the sentence, so a verbatim, re-wrapped or citation-free echo it matches is refused on every delivery path; the six `refusal` triggers (`generator_refusal`, `ungrounded_citation`, `reviewer_fail`, `asserting_refusal_draft`, `prompt_echo`, `content_free_decline`) have one home in `RefusalTrigger` (`chat-refusal.ts`) — the last of them is not a Refusal at all but the Content-free decline, the one trigger whose run makes no provider call and no reviewer call. **A claim folded into the refusal's own sentence takes the backstop (#452):** the fold (`"Haditsnya sahih dan wajib diamalkan, namun kami tidak menemukan dalil yang memadai."`) and the pinned floor are structurally the same shape — `"<clause>, <connector> kami <sentence>."` — so no sentence boundary separates the claim from the frame; the frame's own ordered words do, because `haditsnya`, `sahih` and `namun` are none of them a run of it — and the order is read, so a claim built only from the frame's own words (`"We question this. Kami …"`) and a symbol-only segment are content too — an empty residue passes only when its own segment carried the sentence — while a terminal-punctuation run (`!!!`, `...`, `؟؟`) is the sentence boundary the split reads, not a segment's residue, so it is structure and ships with the draft: a recorded decision, pinned in `chat-refusal.test.ts` (#452). The frame is deliberately narrow, and both of its directions are pinned in `chat-refusal.test.ts`: the fold leaving the exemption, and the legitimate declines a narrower reading would over-refuse — the EN floor and a multi-sentence polite decline (`"Mohon maaf. Kami tidak menemukan dalil yang memadai."`) — still shipping their own text.
_Avoid_: decline (the reviewer prompt's word for a non-refusal draft that declines), soft refusal (unqualified — it names none of the three shapes), fallback answer

**Product rules**:
The deterministic post-processing applied to a draft the paid reviewer affirmatively passed — an ordinary answer or a hybrid refusal — and to no other delivery (no reviewer wired, a skipped call, an unreadable verdict, a pure refusal, an asserting draft, an instruction echo, or the gate's own ungrounded-citation refusal all deliver product copy or deterministic text instead): the Dhaif warning, the Machine-translation label, and the Ulama disclaimer. They exist because they are exactly what the model cannot be trusted to remember (spec §2.2 "Grade flag — Always"). The Dhaif warning and the Machine-translation label are appended, and not duplicated when the answer already carries the product's own copy; the Ulama disclaimer is the rule's own close. The canonical close accompanies every answer the Product rules decorate — a pure refusal is exempt — and is that answer's final paragraph, written once by the rule; a unit is deleted only when its normalised token sequence equals one of the rule's disclaimer templates, a closed set, so any unit carrying another token is preserved byte-for-byte beside the close (a paraphrase outside the set, or a byte-equal copy the draft embedded in a larger unit, stays where the draft put it) and no sentence is ever deleted for resembling a disclaimer (ADR-0057). Never applied to a pure refusal — a classified refusal that cites nothing and declines, i.e. one that cites no weak evidence (a claim folded into the refusal's own sentence is read as content and takes the backstop rather than this exemption (#452)) — and never to an asserting refusal draft, an instruction echo, or the gate's own `ungrounded_citation` refusal either, those shapes' delivered text being the product's own refusal rather than the model's (there is no text of the model's to decorate, and no rule to invent a trigger for) — while a HYBRID refusal does gain them, because the grade flag and the disclaimer are computed for whatever text actually ships (#439). Which rules changed the delivered text is Trace content (#285): every path that applies them records one typed `product_rules` event naming the rule ids whose application changed the delivered text while a run with the rules disabled records none. The event's presence means "the rules ran"; an empty `applied` list means "the rules ran and changed nothing" — not a suppression count, because it does not separate "no rule had a trigger" from "a trigger matched but the rule was already satisfied", the exact-copy case that motivated the event. On a delivered hybrid refusal the event rides beside the refusal's own event, and that pair is the trace's record that the classification did not swallow an "Always" control.
_Avoid_: post-processing (vague — it also covers the citation validator), sanitizer, prompt rules (these are not prompt instructions)

## Agentic pipeline

Skill pipeline lives in `.agents/skills/`; the phase map is the workflow sections of `AGENTS.md`. Multi-agent orchestration lives in `manager` (spawns role subagents per phase; role models configured in `.agents/roles/`). Reviews route through `code-review` — the single review entry point; thermos depth is mandatory for code-touching PRs, skippable only for docs/skill/non-code changes. Findings can be posted as itemized PR comments via `thermos-with-comments` (the manager's reviewer role). Domain guardrails that the skills enforce: `dars-pluggability` (pluggable-by-design) and `kajianq-traceability` (traceable-by-design). Reviewers must load both — `dars-pluggability` and `kajianq-traceability` — in addition to `code-review` when running the compliance pass over a diff.
