import { createBdd } from "playwright-bdd";
import { expect } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";

/**
 * Chat UI BDD. All /v1/* traffic is intercepted with fixture streams — zero LLM
 * spend in CI; the live path stays covered by eval:smoke in the Staging
 * workflow. The fixtures mirror the wire contract: meta → delta(s) → citations
 * → trace → done.
 */

const { When, Then } = createBdd();

const SESSION = { userId: "u1", sessionId: "sess-e2e", token: "tok-e2e", expiresAt: 1 };

const DISCLAIMER = "Jawaban ini bukan fatwa; rujuk ulama untuk keputusan hukum.";

const ANSWER_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-live","traceId":"tr-live"}\n\n',
  "event: delta\ndata: Allah Mahahidup sebagaimana firman-Nya ",
  // Multi-line payloads ride one `data:` line per raw line (the route's
  // sseFrame escaping) — a literal blank line would terminate the frame.
  `event: delta\ndata: [QS. 2:255].\ndata: \ndata: ${DISCLAIMER}\n\n`,
  'event: citations\ndata: {"messageId":"m-live","refusal":false,"dhaifWarning":false,"citations":[{"carrier":"chunk-1","label":"QS. 2:255","arabic":"اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ","translation":"Allah, tidak ada tuhan selain Dia.","machineTranslated":false,"source":"Al-Baqarah"}],"occurrences":[{"label":"QS. 2:255","carrier":"chunk-1","start":40,"end":49}]}\n\n',
  // The route selected quran + hadith and then gave the source dimension up, so
  // its row names the route's SELECTION, not a restriction the search dropped.
  'event: trace\ndata: {"messageId":"m-live","sources":[{"id":"chunk-1","label":"QS. 2:255","source":"Al-Baqarah"}],"technical":{"intent":"ruling","routing":{"sources":["quran","hadith"],"filters":{"grade":["sahih"],"textLayer":["sharh"],"sourceType":["quran","hadith"]},"relaxed":[{"key":"textLayer","values":["sharh"]},{"key":"sourceType","values":["quran","hadith"]}]},"subQueries":["apa itu ayat kursi","QS 2:255 makna"],"chunks":[{"id":"chunk-1","source":"Al-Baqarah","score":0.03125,"sectionSummary":"Ayat tentang keesaan Allah dan ketuhanan-Nya."}],"models":[{"id":"router-stub","roles":["router"]},{"id":"generator-stub","roles":["generator"]}],"reviewer":{"outcome":"cleared","threshold":0.5,"items":[{"index":0,"key":"QS. 2:255","score":0.93},{"index":1,"key":"HR. Malik no. 18","score":0.61}]}}}\n\n',
  "event: done\ndata: {}\n\n",
].join("");

/**
 * An answer that writes its citation with the surah's name: the citations frame
 * keeps that spelling, and the trace frame carries the numeric label the gate
 * compared it as.
 */
const NAMED_SURAH_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-named","traceId":"tr-named"}\n\n',
  "event: delta\ndata: Allah Mahahidup sebagaimana firman-Nya ",
  `event: delta\ndata: [QS. al-Baqarah:255].\ndata: \ndata: ${DISCLAIMER}\n\n`,
  'event: citations\ndata: {"messageId":"m-named","refusal":false,"dhaifWarning":false,"citations":[{"carrier":"chunk-1","label":"QS. al-Baqarah:255","arabic":"اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ","translation":"Allah, tidak ada tuhan selain Dia.","machineTranslated":false,"source":"Al-Baqarah"}],"occurrences":[{"label":"QS. al-Baqarah:255","carrier":"chunk-1","start":40,"end":58}]}\n\n',
  'event: trace\ndata: {"messageId":"m-named","sources":[{"id":"chunk-1","label":"QS. al-Baqarah:255","source":"Al-Baqarah"}],"technical":{"intent":"factual","subQueries":["apa itu ayat kursi"],"chunks":[{"id":"chunk-1","source":"Al-Baqarah","score":0.03125}],"models":[{"id":"router-stub","roles":["router"]},{"id":"generator-stub","roles":["generator"]}],"citationResolutions":[{"written":"QS. al-Baqarah:255","labels":["QS. 2:255"]}]}}\n\n',
  "event: done\ndata: {}\n\n",
].join("");

/**
 * The same-session follow-up's answer: the prior turn's topic retrieved again, so
 * the citation stays grounded and the page renders a chip rather than a refusal.
 */
const FOLLOW_UP_ANSWER_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-follow-up","traceId":"tr-follow-up"}\n\n',
  "event: delta\ndata: Dalilnya adalah ayat kursi, ",
  "event: delta\ndata: [QS. 2:255].\n\n",
  'event: citations\ndata: {"messageId":"m-follow-up","refusal":false,"dhaifWarning":false,"citations":[{"carrier":"chunk-1","label":"QS. 2:255","arabic":"اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ","translation":"Allah, tidak ada tuhan selain Dia.","machineTranslated":false,"source":"Al-Baqarah"}],"occurrences":[{"label":"QS. 2:255","carrier":"chunk-1","start":29,"end":38}]}\n\n',
  'event: trace\ndata: {"messageId":"m-follow-up","sources":[{"id":"chunk-1","source":"Al-Baqarah"}],"technical":{"intent":"factual","subQueries":["Apa dalilnya?","dalil ayat kursi"],"chunks":[{"id":"chunk-1","source":"Al-Baqarah","score":0.03125}],"models":[{"id":"router-stub","roles":["router"]},{"id":"generator-stub","roles":["generator"]}]}}\n\n',
  "event: done\ndata: {}\n\n",
].join("");

const DHAIF_WARNING =
  "[Peringatan] Hadits yang dikutip berderajat lemah (dhaif); tidak dapat dijadikan dalil utama.";

// The grounded model wraps its citation spans in markdown, so this fixture does.
const MD_ANSWER =
  "**Ayat Kursi** adalah *ayat takhta* dalam surah Al-Baqarah.\n\n" +
  "- Allah Mahahidup [QS. 2:255]\n- Penjaga segala sesuatu\n\n";

const MD_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-md","traceId":"tr-md"}\n\n',
  `event: delta\ndata: ${MD_ANSWER.replaceAll("\n", "\ndata: ")}\n\n`,
  'event: citations\ndata: {"messageId":"m-md","refusal":false,"dhaifWarning":false,"citations":[{"carrier":"chunk-1","label":"QS. 2:255","arabic":"اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ","translation":"Allah, tidak ada tuhan selain Dia.","machineTranslated":false,"source":"Al-Baqarah"}],"occurrences":[{"label":"QS. 2:255","carrier":"chunk-1","start":80,"end":89}]}\n\n',
  `event: done\ndata: {}\n\n`,
].join("");

/**
 * The one DHAIF wire fixture the dhaif scenarios share: meta → one delta carrying
 * `answer` (one `data:` line per raw line) → the citations frame that flags the
 * warning → done. `slug` sets the message id `m-<slug>` and trace id `tr-<slug>`.
 */
const dhaifFixture = (slug: string, answer: string): string =>
  [
    `event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-${slug}","traceId":"tr-${slug}"}\n\n`,
    `event: delta\ndata: ${answer.replaceAll("\n", "\ndata: ")}\n\n`,
    `event: citations\ndata: {"messageId":"m-${slug}","refusal":false,"dhaifWarning":true,"citations":[{"carrier":"chunk-1","label":"HR. Malik no. 18","arabic":"حدثنا مالك","machineTranslated":false,"grade":"dhaif","source":"Al-Muwatta"}],"occurrences":[{"label":"HR. Malik no. 18","carrier":"chunk-1","start":30,"end":46}]}\n\n`,
    "event: done\ndata: {}\n\n",
  ].join("");

/**
 * A hadith whose stored chains disagree (#30, spec §9.5): the citation frame
 * carries BOTH rows — sound through al-Bukhari, weak through al-Daraqutni — and the
 * trace frame carries the chains-consulted block for the same child. A citation
 * that flattened them to one grade could not render the weaker row at all.
 */
const CHAIN_ANSWER = "Hadits ini diriwayatkan [HR. Bukhari no. 1].";

const CHAIN_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-chain","traceId":"tr-chain"}\n\n',
  `event: delta\ndata: ${CHAIN_ANSWER}\n\n`,
  'event: citations\ndata: {"messageId":"m-chain","refusal":false,"dhaifWarning":false,"citations":[{"carrier":"chunk-1","label":"HR. Bukhari no. 1","arabic":"حدثنا","machineTranslated":false,"grade":"sahih","source":"HR. Bukhari","chains":[{"narrators":[{"id":"n1","nameAr":"نافع"},{"id":"n2","nameAr":"ابن عمر"}],"grade":"sahih","grader":"al-bukhari"},{"narrators":[{"id":"n1","nameAr":"نافع"}],"grade":"dhaif","grader":"al-daraqutni"}]}],"occurrences":[{"label":"HR. Bukhari no. 1","carrier":"chunk-1","start":25,"end":42}]}\n\n',
  'event: trace\ndata: {"messageId":"m-chain","sources":[{"id":"chunk-h1","source":"HR. Bukhari"}],"technical":{"intent":"factual","subQueries":["q"],"chunks":[{"id":"chunk-h1","source":"HR. Bukhari","score":0.03}],"models":[{"id":"router-stub","roles":["router"]},{"id":"generator-stub","roles":["generator"]}],"chains":[{"childId":"chunk-h1","chains":[{"narrators":[{"id":"n1","nameAr":"نافع"},{"id":"n2","nameAr":"ابن عمر"}],"grade":"sahih","grader":"al-bukhari"},{"narrators":[{"id":"n1","nameAr":"نافع"}],"grade":"dhaif","grader":"al-daraqutni"}]}]}}\n\n',
  "event: done\ndata: {}\n\n",
].join("");

const DHAIF_ANSWER = `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n${DHAIF_WARNING}\n\n${DISCLAIMER}`;

const DHAIF_FIXTURE = dhaifFixture("dhaif", DHAIF_ANSWER);

// A rehydrated answer whose disclaimer sits ahead of the warning and the MT
// label: the footer peel still has to take the whole trailing run, because a
// persisted transcript keeps the order it was delivered with.
const DHAIF_MT_ANSWER =
  `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n${DISCLAIMER}\n\n${DHAIF_WARNING}\n\n` +
  "[Terjemahan mesin — lihat teks Arab asli]";

const DHAIF_MT_FIXTURE = dhaifFixture("dhaif-mt", DHAIF_MT_ANSWER);

// The canonical line repeated inside ONE trailing paragraph — a single `\n`, not
// a paragraph break — so that paragraph carries two copies at once.
const DHAIF_REPEAT_ANSWER =
  `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n${DISCLAIMER}\n\n` +
  `${DHAIF_WARNING}\n${DHAIF_WARNING}`;

const DHAIF_REPEAT_FIXTURE = dhaifFixture("dhaif-repeat", DHAIF_REPEAT_ANSWER);

// The same repeat on ONE line, SPACE-SEPARATED: a single over-cap line that no
// `\n` split can see.
const DHAIF_SPACE_REPEAT_ANSWER =
  `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n${DISCLAIMER}\n\n` +
  [DHAIF_WARNING, DHAIF_WARNING, DHAIF_WARNING].join(" ");

const DHAIF_SPACE_REPEAT_FIXTURE = dhaifFixture("dhaif-space", DHAIF_SPACE_REPEAT_ANSWER);

// The canonical line MID-ANSWER: the draft already carried the copy, so the
// postprocess suppressed its own append and the trailing run holds only the MT
// label and the disclaimer — while the frame still flags the dhaif.
const DHAIF_MID_ANSWER =
  `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n${DHAIF_WARNING}\n\n` +
  `Riwayat ini dinilai lemah oleh sebagian ulama.\n\n` +
  "[Terjemahan mesin — lihat teks Arab asli]\n\n" +
  DISCLAIMER;

const DHAIF_MID_FIXTURE = dhaifFixture("dhaif-mid", DHAIF_MID_ANSWER);

// The copy and the MT label sharing ONE paragraph — the ticket's variant:
// stripping the copy leaves the label line byte-identical in the body.
const DHAIF_LABEL_SHARED_ANSWER =
  `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n${DHAIF_WARNING}\n` +
  "[Terjemahan mesin — lihat teks Arab asli]\n\n" +
  `Riwayat ini dinilai lemah oleh sebagian ulama.\n\n${DISCLAIMER}`;

const DHAIF_LABEL_SHARED_FIXTURE = dhaifFixture("dhaif-label-shared", DHAIF_LABEL_SHARED_ANSWER);

// The canonical line under wrap-only markup: the bold pair wraps the copy and
// nothing else, so the peel takes the delimiters with the copy and changes no
// other answer byte.
const DHAIF_WRAPPED_ANSWER =
  `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n**${DHAIF_WARNING}**\n\n` +
  `Riwayat ini dinilai lemah oleh sebagian ulama.\n\n` +
  "[Terjemahan mesin — lihat teks Arab asli]\n\n" +
  DISCLAIMER;

const DHAIF_WRAPPED_FIXTURE = dhaifFixture("dhaif-wrapped", DHAIF_WRAPPED_ANSWER);

// ONE paragraph alternates the canonical line with the disclaimer sentence, and
// the model's closing disclaimer paragraph below it supplies the footer (the
// postprocess adds none when the draft already says "bukan fatwa"). The copies
// peel to the card; the interleaved sentences are the footer's own line, so they
// leave the body with the copies instead of drawing beside the footer's copy.
const DHAIF_INTERLEAVE_ANSWER =
  `Hadits tersebut diriwayatkan [HR. Malik no. 18].\n\n` +
  [DHAIF_WARNING, DISCLAIMER, DHAIF_WARNING, DISCLAIMER, DHAIF_WARNING, DISCLAIMER].join(" ") +
  `\n\n${DISCLAIMER}\n\n[Terjemahan mesin — lihat teks Arab asli]`;

const DHAIF_INTERLEAVE_FIXTURE = dhaifFixture("dhaif-interleave", DHAIF_INTERLEAVE_ANSWER);

const REFUSAL_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-ref","traceId":"tr-ref"}\n\n',
  "event: delta\ndata: tidak menemukan dalil yang memadai\n\n",
  'event: citations\ndata: {"messageId":"m-ref","refusal":true,"dhaifWarning":false,"citations":[],"occurrences":[]}\n\n',
  "event: done\ndata: {}\n\n",
].join("");

/**
 * The CONTENT-FREE DECLINE wire shape: the run answered from the product's
 * canned copy because the message carried no question, so the stream carries
 * that copy and the frame carries `refusal: true` with nothing cited — the same
 * shape a refusal reaches the client with, because both are the product's own
 * text rather than a draft.
 */
const DECLINE_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-decline","traceId":"tr-decline"}\n\n',
  "event: delta\ndata: Mohon maaf, kami tidak menemukan pertanyaan pada pesan Anda.\n\n",
  'event: citations\ndata: {"messageId":"m-decline","refusal":true,"dhaifWarning":false,"citations":[],"occurrences":[]}\n\n',
  "event: done\ndata: {}\n\n",
].join("");

/**
 * The HYBRID wire shape: a grounded partial answer that quotes a retrieved verse
 * and then continues into the canonical insufficiency sentence plus the
 * disclaimer, while the citations frame carries BOTH the grounded chip and
 * `refusal: true`, the refusal decision the trace records.
 */
const HYBRID_FIXTURE = [
  'event: meta\ndata: {"sessionId":"sess-e2e","messageId":"m-hybrid","traceId":"tr-hybrid"}\n\n',
  "event: delta\ndata: Allah Mahahidup sebagaimana firman-Nya ",
  `event: delta\ndata: [QS. 2:255].\ndata: \ndata: Untuk bagian lain dari pertanyaan ini saya tidak menemukan dalil yang memadai.\ndata: \ndata: ${DISCLAIMER}\n\n`,
  'event: citations\ndata: {"messageId":"m-hybrid","refusal":true,"dhaifWarning":false,"citations":[{"carrier":"chunk-1","label":"QS. 2:255","arabic":"اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ","translation":"Allah, tidak ada tuhan selain Dia.","machineTranslated":false,"source":"Al-Baqarah"}],"occurrences":[{"label":"QS. 2:255","carrier":"chunk-1","start":40,"end":49}]}\n\n',
  "event: done\ndata: {}\n\n",
].join("");

const TRANSCRIPT_FIXTURE = {
  sessionId: "sess-e2e",
  truncated: false,
  messages: [
    { id: "m0", role: "user", content: "Apa itu ayat kursi?", createdAt: 1_700_000_000_000 },
    {
      id: "m1",
      role: "assistant",
      content:
        "Allah Mahahidup [QS. 2:255].\n\nJawaban ini bukan fatwa; rujuk ulama untuk keputusan hukum.",
      createdAt: 1_700_000_060_000,
      citations: {
        messageId: "m1",
        refusal: false,
        dhaifWarning: false,
        citations: [
          {
            label: "QS. 2:255",
            carrier: "chunk-1",
            arabic: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ",
            translation: "Allah, tidak ada tuhan selain Dia.",
            machineTranslated: false,
            source: "Al-Baqarah",
          },
        ],
        occurrences: [{ label: "QS. 2:255", carrier: "chunk-1", start: 17, end: 26 }],
      },
      trace: {
        messageId: "m1",
        sources: [{ id: "chunk-1", label: "QS. 2:255", source: "Al-Baqarah" }],
        technical: {
          intent: "ruling",
          subQueries: ["apa itu ayat kursi"],
          chunks: [{ id: "chunk-1", source: "Al-Baqarah", score: 0.03125 }],
          models: [
            { id: "router-stub", roles: ["router"] },
            { id: "generator-stub", roles: ["generator"] },
          ],
        },
      },
    },
  ],
};

/**
 * What the rehydration endpoint serves once the turn is persisted: the pre-turn
 * pair plus the turn the page just streamed, which only a fresh request can see
 * (the route's cached transcript predates it).
 */
const TURNED_TRANSCRIPT_FIXTURE = {
  sessionId: "sess-e2e",
  truncated: false,
  messages: [
    ...TRANSCRIPT_FIXTURE.messages,
    { id: "m2", role: "user", content: "Apa itu ayat kursi?", createdAt: 1_700_000_120_000 },
    {
      id: "m3",
      role: "assistant",
      content: `Allah Mahahidup sebagaimana firman-Nya [QS. 2:255].\n\n${DISCLAIMER}`,
      createdAt: 1_700_000_180_000,
      citations: {
        messageId: "m3",
        refusal: false,
        dhaifWarning: false,
        citations: [
          {
            label: "QS. 2:255",
            carrier: "chunk-1",
            arabic: "اللَّهُ لَا إِلَٰهَ إِلَّا هُوَ",
            translation: "Allah, tidak ada tuhan selain Dia.",
            machineTranslated: false,
            source: "Al-Baqarah",
          },
        ],
        occurrences: [{ label: "QS. 2:255", carrier: "chunk-1", start: 40, end: 49 }],
      },
    },
  ],
};

/**
 * The chat message ceiling, in characters. The e2e layer cannot import
 * `@app/contracts` (workspace packages resolve inside the apps), so the value is
 * repeated here: a drift against the contract fails the ceiling scenario loudly.
 */
const CHAT_CEILING = 2000;

/** The over-length probe: 20,000 characters. */
const QA_PROBE_LENGTH = 20_000;

/**
 * Chat POSTs the fixture route has served in the current scenario, and the raw
 * JSON bodies they carried. Module scope because a scenario's When and Then
 * steps share it and the suite runs scenarios sequentially
 * (`fullyParallel: false`); both are reset every time a scenario opens the app
 * with fixtures. The bodies let the ceiling scenario assert what actually left
 * the page, which a POST count alone cannot say.
 */
let chatPosts = 0;
let chatPostBodies: string[] = [];

/**
 * The draft the composer clamped the over-length paste to, captured before the
 * send clears the composer — the wire body is compared against this, not against
 * the now-empty field.
 */
let clampedDraft = "";

/**
 * The held reconnect refetch a scenario releases once the turn has streamed.
 * Module scope because a scenario's When and Then steps share it and the suite
 * runs scenarios sequentially (`fullyParallel: false`).
 */
let heldTranscriptRoute: import("@playwright/test").Route | null = null;

/** The fixture streams one chat scenario serves, and how its endpoints answer. */
type ChatFixtures = {
  /** The SSE stream the first chat POST answers with. */
  answerFixture: string;
  /** The transcript the rehydration endpoint serves when `rehydrateStatus` is 200. */
  transcriptFixture?: Record<string, unknown>;
  /**
   * The rehydration endpoint's documented answer for the scenario's stored
   * session id: 200 with a transcript, or the 404 the API answers for a session
   * it does not have — unknown, foreign, or unrepresentable.
   */
  rehydrateStatus?: number;
  /**
   * Answers the first rehydration request with a 500 so the query has no data and
   * is therefore stale, then holds the reconnect refetch until the scenario
   * releases it.
   */
  holdReconnect?: boolean;
  /**
   * The transcript the endpoint serves once a turn has been posted — the state a
   * fresh request sees and the page's cached transcript does not.
   */
  transcriptAfterChatPost?: Record<string, unknown>;
  /** The stream a second chat POST answers with, when the scenario asks again. */
  followUpAnswerFixture?: string;
};

/** Intercept auth + chat endpoints with fixtures, then open the app. */
async function openChatWithFixtures(
  page: import("@playwright/test").Page,
  {
    answerFixture,
    transcriptFixture = TRANSCRIPT_FIXTURE,
    rehydrateStatus = 200,
    holdReconnect = false,
    transcriptAfterChatPost,
    followUpAnswerFixture,
  }: ChatFixtures,
): Promise<void> {
  chatPosts = 0;
  chatPostBodies = [];
  clampedDraft = "";
  heldTranscriptRoute = null;
  let transcriptRequests = 0;
  await page.route("**/v1/auth/anonymous", (route) => route.fulfill({ json: SESSION }));
  await page.route("**/v1/chat/sessions/*/messages", async (route) => {
    if (holdReconnect) {
      transcriptRequests += 1;
      if (transcriptRequests === 1) {
        await route.fulfill({ status: 500, json: { error: "internal" } });
        return;
      }
      heldTranscriptRoute = route;
      return;
    }
    if (transcriptAfterChatPost !== undefined && chatPosts > 0) {
      await route.fulfill({ json: transcriptAfterChatPost });
      return;
    }
    await (rehydrateStatus === 200
      ? route.fulfill({ json: transcriptFixture })
      : route.fulfill({ status: rehydrateStatus, json: { error: "invalid_request" } }));
  });
  await page.route("**/v1/chat", async (route) => {
    chatPosts += 1;
    chatPostBodies.push(route.request().postData() ?? "");
    // A short delay so the staged loading state is observably honest.
    await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fulfill({
      status: 200,
      headers: { "content-type": "text/event-stream" },
      body: chatPosts === 1 ? answerFixture : (followUpAnswerFixture ?? answerFixture),
    });
  });
  // Seed the token before the app boots: the per-IP rate limiter counts every
  // asset request. Each fresh context starts with no session id — a fresh chat —
  // and keeps it across the in-scenario reload the rehydration scenario performs.
  await page.addInitScript(() => {
    localStorage.setItem("kajianq.consent", "store");
    localStorage.setItem("kajianq.auth.token", "tok-e2e");
  });
  await page.goto("/");
}

When("I open the chat and ask about ayat kursi", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: ANSWER_FIXTURE });
  await page.getByTestId("composer").fill("Apa itu ayat kursi?");
  await page.getByTestId("send").click();
});

When("I ask a question whose answer cites a surah by name", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: NAMED_SURAH_FIXTURE });
  await page.getByTestId("composer").fill("Apa itu ayat kursi?");
  await page.getByTestId("send").click();
});

When("I open the chat and ask about ayat kursi awaiting a follow-up", async ({ page }) => {
  // The follow-up's own stream is served for the second POST, so the page renders
  // the same-session answer instead of replaying the first fixture.
  await openChatWithFixtures(page, {
    answerFixture: ANSWER_FIXTURE,
    followUpAnswerFixture: FOLLOW_UP_ANSWER_FIXTURE,
  });
  await page.getByTestId("composer").fill("Apa itu ayat kursi?");
  await page.getByTestId("send").click();
  // The composer takes the next question once the first turn has settled.
  await expect(page.getByTestId("message-assistant").first()).toContainText("Allah Mahahidup");
});

When("I ask a follow-up about that answer", async ({ page }) => {
  await page.getByTestId("composer").fill("Apa dalilnya?");
  await page.getByTestId("send").click();
});

Then("the follow-up is sent in the same session", async () => {
  expect(chatPostBodies).toHaveLength(2);
  const body = JSON.parse(chatPostBodies[1] ?? "{}") as { sessionId?: string; message?: string };
  // The session id the first meta frame minted — not a fresh session. That is what
  // lets the server load the prior turns the follow-up's retrieval resolves.
  expect(body.sessionId).toBe("sess-e2e");
  expect(body.message).toBe("Apa dalilnya?");
});

Then("the follow-up answer renders with a citation chip", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant).toContainText("Dalilnya adalah ayat kursi");
  // A grounded answer, not the refusal card: the citation chip is present.
  await expect(assistant.getByTestId("citation-chip")).toHaveText("[QS. 2:255]");
});

When("I ask a question whose answer carries a dhaif hadith", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: DHAIF_FIXTURE });
  await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
  await page.getByTestId("send").click();
});

When(
  "I ask a question whose dhaif answer ends with the machine-translation label",
  async ({ page }) => {
    await openChatWithFixtures(page, { answerFixture: DHAIF_MT_FIXTURE });
    await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
    await page.getByTestId("send").click();
  },
);

When(
  "I ask a question whose dhaif answer repeats the canonical line in its last paragraph",
  async ({ page }) => {
    await openChatWithFixtures(page, { answerFixture: DHAIF_REPEAT_FIXTURE });
    await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
    await page.getByTestId("send").click();
  },
);

When(
  "I ask a question whose dhaif answer repeats the canonical line space-separated",
  async ({ page }) => {
    await openChatWithFixtures(page, { answerFixture: DHAIF_SPACE_REPEAT_FIXTURE });
    await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
    await page.getByTestId("send").click();
  },
);

When(
  "I ask a question whose dhaif answer carries the canonical line mid-answer",
  async ({ page }) => {
    await openChatWithFixtures(page, { answerFixture: DHAIF_MID_FIXTURE });
    await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
    await page.getByTestId("send").click();
  },
);

When(
  "I ask a question whose dhaif answer puts the label in the canonical line's paragraph",
  async ({ page }) => {
    await openChatWithFixtures(page, { answerFixture: DHAIF_LABEL_SHARED_FIXTURE });
    await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
    await page.getByTestId("send").click();
  },
);

When("I ask about a hadith whose chains disagree", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: CHAIN_FIXTURE });
  await page.getByTestId("composer").fill("Hadits tentang niat?");
  await page.getByTestId("send").click();
});

Then("the citation sheet shows every sanad with its own grade and grader", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant.getByTestId("citation-chip")).toHaveText("[HR. Bukhari no. 1]");
  await page.getByTestId("citation-chip").last().click();
  const sheet = page.getByTestId("citation-sheet");
  // Both rows render — the weak chain is not hidden behind the sound one.
  await expect(sheet.getByTestId("citation-chain")).toHaveCount(2);
  await expect(sheet.getByTestId("grade-badge")).toHaveText(["sahih", "dhaif"]);
  await expect(sheet.getByTestId("citation-grader")).toHaveText([
    "penilai: al-bukhari",
    "penilai: al-daraqutni",
  ]);
  await expect(sheet.getByTestId("citation-sanad").first()).toHaveText("نافع < ابن عمر");
});

Then("the sheet names the corpus edition its hadith numbers follow", async ({ page }) => {
  const caption = page.getByTestId("citation-sheet").getByTestId("citation-edition");
  await expect(caption).toBeVisible();
  await expect(caption).toContainText("fawazahmed0/hadith-api");
  await expect(caption).toContainText("sunnah.com");
  await expect(caption).toContainText("edisi cetak lain");
  await expect(caption).toContainText("nomor yang berbeda");
});

When("I ask a question whose dhaif answer wraps the canonical line in markup", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: DHAIF_WRAPPED_FIXTURE });
  await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
  await page.getByTestId("send").click();
});

When(
  "I ask a question whose dhaif answer interleaves the canonical line with the disclaimer",
  async ({ page }) => {
    await openChatWithFixtures(page, { answerFixture: DHAIF_INTERLEAVE_FIXTURE });
    await page.getByTestId("composer").fill("Hadits tentang amalan tertentu?");
    await page.getByTestId("send").click();
  },
);

When("I ask a question whose answer contains markdown", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: MD_FIXTURE });
  await page.getByTestId("composer").fill("Apa itu ayat kursi?");
  await page.getByTestId("send").click();
});

When("I ask something the corpus cannot answer", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: REFUSAL_FIXTURE });
  await page.getByTestId("composer").fill("Pertanyaan di luar cakupan?");
  await page.getByTestId("send").click();
});

When("I send a message that is not a question", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: DECLINE_FIXTURE });
  // The composer sends the content-free shape verbatim: the client does not
  // judge it, the server's route gate does.
  await page.getByTestId("composer").fill("\u200b\u200d\u200b");
  await page.getByTestId("send").click();
});

When("I ask a question whose answer answers in part and then refuses", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: HYBRID_FIXTURE });
  await page.getByTestId("composer").fill("Apa itu ayat kursi, dan kapan Kiamat?");
  await page.getByTestId("send").click();
});

When("I open a chat whose stored transcript was capped", async ({ page }) => {
  // A capped transcript only ever shows through rehydration, and a fresh
  // context boots with no session id (the rehydration query is disabled) —
  // store the session id before the app boots.
  await page.addInitScript(() => {
    localStorage.setItem("kajianq.consent", "store");
    localStorage.setItem("kajianq.chat.sessionId", "sess-e2e");
  });
  await openChatWithFixtures(page, {
    answerFixture: ANSWER_FIXTURE,
    transcriptFixture: { ...TRANSCRIPT_FIXTURE, truncated: true },
  });
});

Then("the transcript says older messages are not shown", async ({ page }) => {
  await expect(page.getByTestId("transcript-truncated")).toBeVisible();
});

/**
 * A stored session id the store cannot represent — any older or corrupted
 * localStorage value — gets the rehydration endpoint's documented 404, never a
 * 500 (the route test's claim). The load-bearing part is what the reader sees: a
 * fresh chat, no error banner, and no replay of the malformed id into a 400.
 */
When("I open a chat whose stored session id is malformed", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("kajianq.consent", "store");
    localStorage.setItem("kajianq.chat.sessionId", "en");
  });
  await openChatWithFixtures(page, { answerFixture: ANSWER_FIXTURE, rehydrateStatus: 404 });
});

Then("the app starts a fresh chat without an error", async ({ page }) => {
  // The empty state, not an error card: a session the server does not have is a fresh start.
  await expect(page.getByTestId("chat-empty")).toBeVisible();
  await expect(page.getByTestId("chat-error")).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem("kajianq.chat.sessionId"))).toBeNull();
});

When("I ask a question in that fresh chat", async ({ page }) => {
  await page.getByTestId("composer").fill("Apa itu ayat kursi?");
  await page.getByTestId("send").click();
});

Then("the outgoing chat POST carries no session id", async () => {
  // A real send is the precondition: without it the assertion below has nothing to read.
  await expect.poll(() => chatPosts).toBe(1);
  const body = JSON.parse(chatPostBodies[0] ?? "{}") as { sessionId?: string };
  // Absent — a new session is minted server-side — never the malformed value.
  expect(body.sessionId).toBeUndefined();
});

/**
 * A rehydration request that starts after the initial load failed is stale by
 * the time it lands: it was fetched before the turn's write, so applying it
 * would replace the streamed answer with the pre-turn history. The harness
 * fails the first load, then holds the reconnect refetch while a turn streams.
 */
When(
  "I open a chat whose transcript load failed and hold its reconnect refetch",
  async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("kajianq.consent", "store");
      localStorage.setItem("kajianq.chat.sessionId", "sess-e2e");
    });
    await openChatWithFixtures(page, { answerFixture: ANSWER_FIXTURE, holdReconnect: true });
    await expect(page.getByTestId("chat-error")).toBeVisible();
  },
);

When("I ask a question while the reconnect refetch is held", async ({ page }) => {
  await page.getByTestId("composer").fill("Apa itu ayat kursi?");
  await page.getByTestId("send").click();
  // Go offline then online while the turn is streaming: the errored transcript
  // query is stale, so the reconnect refetches it; the route holds that request.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("offline"));
    window.dispatchEvent(new Event("online"));
  });
  // The live stream renders while the refetch is still pending.
  await expect(page.getByTestId("message-assistant").last()).toContainText(
    "sebagaimana firman-Nya",
  );
});

When("the held reconnect refetch arrives with the pre-turn history", async ({ page }) => {
  const held = heldTranscriptRoute;
  if (held === null) throw new Error("the reconnect refetch was never held");
  await held.fulfill({ json: { ...TRANSCRIPT_FIXTURE, truncated: true } });
  heldTranscriptRoute = null;
  // The capped-history card proves the held response rendered, and the settle
  // lets its apply effect run before the next step reads the transcript.
  await expect(page.getByTestId("transcript-truncated")).toBeVisible();
  await page.waitForTimeout(250);
});

Then("the streamed answer remains in the transcript", async ({ page }) => {
  await expect(page.getByTestId("message-user")).toHaveCount(1);
  const assistant = page.getByTestId("message-assistant").last();
  // The live stream's wording, which the pre-turn transcript's answer lacks.
  await expect(assistant).toContainText("sebagaimana firman-Nya");
  await expect(assistant.getByTestId("citation-chip")).toHaveText("[QS. 2:255]");
});

/**
 * A route change, not a reload: the SPA keeps the module-singleton query client,
 * so the chat page's fresh mount meets the transcript the cache fetched before
 * the turn. The stored session id makes the app hydrate at boot (that snapshot),
 * and the endpoint serves the persisted turn once it has been posted.
 */
When(
  "I open the chat with a stored session and ask about ayat kursi, then leave and come back",
  async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem("kajianq.consent", "store");
      localStorage.setItem("kajianq.chat.sessionId", "sess-e2e");
    });
    await openChatWithFixtures(page, {
      answerFixture: ANSWER_FIXTURE,
      transcriptAfterChatPost: TURNED_TRANSCRIPT_FIXTURE,
    });
    await page.getByTestId("composer").fill("Apa itu ayat kursi?");
    await page.getByTestId("send").click();
    await expect(page.getByTestId("message-assistant").last()).toContainText(
      "sebagaimana firman-Nya",
    );
    const nav = page.getByRole("navigation", { name: "Navigasi utama" });
    await nav.getByRole("link", { name: "Tentang" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Dibangun untuk membaca perlahan",
    );
    await nav.getByRole("link", { name: "Obrolan" }).click();
    await expect(page.getByTestId("composer")).toBeVisible();
  },
);

Then("the completed answer is still in the transcript", async ({ page }) => {
  // Both turns are on the page: the persisted transcript's own pair and the
  // turn the reader just received.
  await expect(page.getByTestId("message-user")).toHaveCount(2);
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant).toContainText("sebagaimana firman-Nya");
  await expect(assistant.getByTestId("citation-chip")).toHaveText("[QS. 2:255]");
});

When("I open the chat and paste a message longer than the ceiling", async ({ page }) => {
  await openChatWithFixtures(page, { answerFixture: ANSWER_FIXTURE });
  // A programmatic fill, not typing: the ceiling has to hold for a pasted value
  // too, which the textarea's maxLength attribute alone does not guarantee.
  await page.getByTestId("composer").fill("a".repeat(QA_PROBE_LENGTH));
});

Then("the composer holds the ceiling and says so", async ({ page }) => {
  const composer = page.getByTestId("composer");
  // Clamped to the contract's own ceiling — the draft the reader sees is
  // exactly what the API accepts, not a request that comes back 400.
  clampedDraft = await composer.inputValue();
  expect(clampedDraft.length).toBe(CHAT_CEILING);
  // The hint is the reader's explanation in the app's language (id by default);
  // the number is Intl-formatted, so build the expectation the same way.
  await expect(page.getByTestId("composer-limit")).toContainText(
    new Intl.NumberFormat("id").format(CHAT_CEILING),
  );
});

When("I press Enter to send the clamped draft", async ({ page }) => {
  await page.getByTestId("composer").press("Enter");
});

Then("the outgoing chat POST carries the clamped message, no longer than the ceiling", async () => {
  // A real send is the precondition: make the counter load-bearing first.
  await expect.poll(() => chatPosts).toBe(1);
  const body = JSON.parse(chatPostBodies[0] ?? "{}") as { message?: string };
  const sent = body.message ?? "";
  // Exactly the clamped draft — not a truncated copy, not a different string —
  // and at most the contract's ceiling on the wire.
  expect(sent).toBe(clampedDraft);
  expect(sent.length).toBeLessThanOrEqual(CHAT_CEILING);
  expect(sent.length).toBeLessThan(QA_PROBE_LENGTH);
});

Then("I see staged loading while the answer is prepared", async ({ page }) => {
  await expect(page.getByTestId("staged-loading")).toBeVisible();
  await expect(page.getByTestId("staged-loading")).toContainText(
    /Mengambil konteks|Menyusun jawaban/,
  );
});

Then("the answer renders with a citation chip", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant).toContainText("Allah Mahahidup");
  const chip = assistant.getByTestId("citation-chip");
  await expect(chip).toHaveText("[QS. 2:255]");
});

Then("the answer renders with the named-surah citation chip", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant).toContainText("Allah Mahahidup");
  await expect(assistant.getByTestId("citation-chip")).toHaveText("[QS. al-Baqarah:255]");
});

Then("tapping the chip shows the Arabic original", async ({ page }) => {
  await page.getByTestId("citation-chip").last().click();
  const sheet = page.getByTestId("citation-sheet");
  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId("citation-arabic")).toContainText("اللَّهُ");
  await expect(sheet.getByTestId("citation-translation")).toBeVisible();
  // The Quran translation is human-made; the machine label is absent.
  await expect(sheet.getByTestId("citation-mt-label")).toHaveCount(0);
  await expect(sheet.getByTestId("citation-source")).toHaveText("Al-Baqarah");
});

Then("the disclaimer renders as a distinct footer", async ({ page }) => {
  const disclaimer = page.getByTestId("ulama-disclaimer").last();
  await expect(disclaimer).toBeVisible();
  await expect(disclaimer).toContainText("bukan fatwa");
});

Then("the dhaif warning renders as a warning card with the grade badge", async ({ page }) => {
  await expect(page.getByTestId("dhaif-warning").last()).toBeVisible();
  await page.getByTestId("citation-chip").last().click();
  const sheet = page.getByTestId("citation-sheet");
  await expect(sheet.getByTestId("grade-badge")).toHaveText("dhaif");
});

Then("the dhaif warning renders exactly once beside the MT label", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant.getByTestId("dhaif-warning")).toHaveCount(1);
  const text = (await assistant.textContent()) ?? "";
  // The canonical sentence appears once, and the MT label is provenance, not a
  // warning: it still renders, once.
  await expect(text.split(DHAIF_WARNING).length - 1).toBe(1);
  await expect(text.split("Terjemahan mesin").length - 1).toBe(1);
  await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
});

Then("the dhaif warning renders exactly once despite the repeated line", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant.getByTestId("dhaif-warning")).toHaveCount(1);
  const text = (await assistant.textContent()) ?? "";
  await expect(text.split(DHAIF_WARNING).length - 1).toBe(1);
  await expect(assistant).toContainText("Hadits tersebut diriwayatkan");
  await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
});

Then(
  "the dhaif warning renders exactly once despite the space-separated repeat",
  async ({ page }) => {
    const assistant = page.getByTestId("message-assistant").last();
    await expect(assistant.getByTestId("dhaif-warning")).toHaveCount(1);
    const text = (await assistant.textContent()) ?? "";
    await expect(text.split(DHAIF_WARNING).length - 1).toBe(1);
    // The paragraph is consumed by the card: the answer text still renders and the
    // disclaimer, one paragraph left of the repeat, still reaches its footer.
    await expect(assistant).toContainText("Hadits tersebut diriwayatkan");
    await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
  },
);

Then("the dhaif warning renders exactly once despite the mid-answer line", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant.getByTestId("dhaif-warning")).toHaveCount(1);
  const text = (await assistant.textContent()) ?? "";
  await expect(text.split(DHAIF_WARNING).length - 1).toBe(1);
  // The prose around the peeled copy still renders, and the disclaimer after
  // the trailing run still reaches its footer.
  await expect(assistant).toContainText("Hadits tersebut diriwayatkan");
  await expect(assistant).toContainText("Riwayat ini dinilai lemah");
  await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
});

Then("the dhaif warning renders exactly once beside the shared label", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant.getByTestId("dhaif-warning")).toHaveCount(1);
  const text = (await assistant.textContent()) ?? "";
  await expect(text.split(DHAIF_WARNING).length - 1).toBe(1);
  // The label's bytes stay in the body, once; the prose around it survives.
  await expect(text.split("Terjemahan mesin").length - 1).toBe(1);
  await expect(assistant).toContainText("Hadits tersebut diriwayatkan");
  await expect(assistant).toContainText("Riwayat ini dinilai lemah");
  await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
});

Then("the dhaif warning renders exactly once with no wrap markup left", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant.getByTestId("dhaif-warning")).toHaveCount(1);
  const text = (await assistant.textContent()) ?? "";
  await expect(text.split(DHAIF_WARNING).length - 1).toBe(1);
  // The wrappers left with the copy: no literal bold marker survives, and the
  // prose around the peeled paragraph still renders.
  await expect(assistant).not.toContainText("**");
  await expect(assistant).toContainText("Hadits tersebut diriwayatkan");
  await expect(assistant).toContainText("Riwayat ini dinilai lemah");
  await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
});

Then(
  "the dhaif warning renders exactly once and the disclaimer once despite the interleave",
  async ({ page }) => {
    const assistant = page.getByTestId("message-assistant").last();
    await expect(assistant.getByTestId("dhaif-warning")).toHaveCount(1);
    await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
    const text = (await assistant.textContent()) ?? "";
    // Each sentence is drawn by its own surface: the card for the canonical
    // line, the footer for the disclaimer. The interleave adds no second copy.
    await expect(text.split(DHAIF_WARNING).length - 1).toBe(1);
    await expect(text.split(DISCLAIMER).length - 1).toBe(1);
    await expect(assistant).toContainText("Hadits tersebut diriwayatkan");
  },
);

Then(
  "the answer renders bold, emphasis, and list items with no literal markdown",
  async ({ page }) => {
    const assistant = page.getByTestId("message-assistant").last();
    await expect(assistant.locator("strong")).toHaveText("Ayat Kursi");
    await expect(assistant.locator("em")).toHaveText("ayat takhta");
    const items = assistant.locator("li");
    await expect(items).toHaveCount(2);
    await expect(items.first()).toContainText("Allah Mahahidup");
    // The chip still resolves from the structured frame, inside the list item.
    await expect(assistant.getByTestId("citation-chip")).toHaveText("[QS. 2:255]");
    await expect(assistant).not.toContainText("**");
    await expect(assistant).not.toContainText("*ayat takhta*");
  },
);

Then("the refusal renders as a plain card with no citation chips", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant).toContainText("tidak menemukan dalil yang memadai");
  await expect(page.getByTestId("citation-chip")).toHaveCount(0);
  await expect(page.getByTestId("dhaif-warning")).toHaveCount(0);
});

Then("the decline renders as a plain card with no citation chips", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  // The decline reaches the page as the settled text plus the frame's own
  // refusal flag, exactly as a refusal does: the client renders the record, it
  // does not reconstruct the answer path. Nothing decorates it — the product
  // rules never ran, because the reviewer never did.
  await expect(assistant).toContainText("tidak menemukan pertanyaan pada pesan Anda");
  await expect(page.getByTestId("citation-chip")).toHaveCount(0);
  await expect(page.getByTestId("dhaif-warning")).toHaveCount(0);
  await expect(page.getByTestId("ulama-disclaimer")).toHaveCount(0);
});

Then("the hybrid answer renders its grounded citation chip", async ({ page }) => {
  const assistant = page.getByTestId("message-assistant").last();
  // The partial answer and the verse it quotes are what the reader sees: one
  // chip, resolved from the frame.
  await expect(assistant).toContainText("Allah Mahahidup");
  await expect(assistant.getByTestId("citation-chip")).toHaveText("[QS. 2:255]");
  // The refusal tail is still there, as prose in the same card.
  await expect(assistant).toContainText("tidak menemukan dalil yang memadai");
  await expect(assistant.getByTestId("ulama-disclaimer")).toHaveCount(1);
  await expect(page.getByTestId("dhaif-warning")).toHaveCount(0);
});

Then("reloading restores the full transcript", async ({ page }) => {
  await page.reload();
  await expect(page.getByTestId("message-user")).toBeVisible();
  const assistant = page.getByTestId("message-assistant").last();
  await expect(assistant).toContainText("Allah Mahahidup");
  await expect(assistant.getByTestId("citation-chip")).toHaveText("[QS. 2:255]");
});

Then("the Trace panel is available from the rehydrated transcript", async ({ page }) => {
  // The rehydrated assistant turn carries the same trace frame as the live
  // stream: the panel is a first-class part of the transcript.
  await expect(page.getByTestId("trace-toggle").last()).toBeVisible();
});

When("I expand the answer's Trace", async ({ page }) => {
  await page.getByTestId("trace-toggle").last().click();
  await expect(page.getByTestId("trace-body")).toBeVisible();
});

When("I open the Trace's technical details", async ({ page }) => {
  await page.getByTestId("trace-tech-toggle").last().click();
});

Then("I see the sources cited with no technical detail", async ({ page }) => {
  // The top layer is readable by a non-technical user: the source works, no
  // scores, no machinery.
  const panel = page.getByTestId("trace-body");
  await expect(panel.getByTestId("trace-sources")).toContainText("QS. 2:255");
  await expect(panel.getByTestId("trace-sources")).toContainText("Al-Baqarah");
  await expect(panel.getByTestId("trace-score")).toHaveCount(0);
  await expect(panel.getByTestId("trace-technical")).toHaveCount(0);
  await expect(panel.getByTestId("trace-models")).toHaveCount(0);
});

Then(
  "I see the router intent, the routing decision, sub-queries, retrieval scores, model identity, and the reviewer pre-gate verdict",
  async ({ page }) => {
    const tech = page.getByTestId("trace-technical");
    await expect(tech).toBeVisible();
    await expect(tech.getByTestId("trace-intent")).toContainText("ruling");
    await expect(tech.getByTestId("trace-subqueries")).toContainText("ayat kursi");
    // Scores format through Intl, so assert the rounded digits, not the separator.
    await expect(tech.getByTestId("trace-score").first()).toContainText(/0[.,]0313/);
    await expect(tech.getByTestId("trace-models")).toContainText("Router: router-stub");
    // The row is labelled for the route's DECISION, not for a search that ran:
    // this run gave `sourceType` up (asserted below), so every source was
    // searched, and a "sources searched" row would have been false.
    await expect(tech.getByTestId("trace-routing")).toContainText("Sumber dipilih");
    await expect(tech.getByTestId("trace-routing-sources")).toContainText("quran");
    await expect(tech.getByTestId("trace-routing-sources")).toContainText("hadith");
    await expect(tech.getByTestId("trace-routing-filters")).toContainText("grade: sahih");
    // The filters the run GAVE UP, so a hint the corpus cannot serve is not
    // displayed as one that ran.
    await expect(tech.getByTestId("trace-routing-relaxed")).toContainText("textLayer: sharh");
    // The reviewer pre-gate's verdict, rendered from the frame the server
    // derived: the clear, the threshold it decided against, and each citation's
    // support score.
    const reviewer = tech.getByTestId("trace-reviewer");
    await expect(reviewer).toContainText("Saringan awal reviewer");
    await expect(reviewer.getByTestId("trace-reviewer-outcome")).toHaveText(
      "Semua sitasi lolos ambang dukungan",
    );
    await expect(reviewer.getByTestId("trace-reviewer-threshold")).toHaveText("0,5");
    await expect(reviewer.getByTestId("trace-reviewer-item").first()).toContainText("QS. 2:255");
    await expect(reviewer.getByTestId("trace-reviewer-score").first()).toContainText(
      "skor dukungan 0,93",
    );
  },
);

Then("I see the section summary labelled as AI-written", async ({ page }) => {
  const tech = page.getByTestId("trace-technical");
  const summary = tech.getByTestId("trace-section-summary");
  await expect(summary).toBeVisible();
  await expect(summary.getByTestId("trace-section-summary-label")).toHaveText(
    "Ringkasan bagian (ditulis AI)",
  );
  await expect(summary.getByTestId("trace-section-summary-text")).toContainText(
    "Ayat tentang keesaan Allah",
  );
  // The machine-written orientation is its own block, not the passage's title.
  await expect(summary).not.toContainText("Al-Baqarah");
});

Then("I see the citation resolution the gate applied", async ({ page }) => {
  const tech = page.getByTestId("trace-technical");
  const resolutions = tech.getByTestId("trace-citation-resolutions");
  await expect(resolutions).toBeVisible();
  await expect(resolutions).toContainText("Sitasi yang diselesaikan");
  const first = resolutions.getByTestId("trace-citation-resolution").first();
  await expect(first.getByTestId("trace-citation-resolution-written")).toHaveText(
    "QS. al-Baqarah:255",
  );
  await expect(first.getByTestId("trace-citation-resolution-labels")).toHaveText("QS. 2:255");
});

Then("the chat page has no serious accessibility violations", async ({ page }) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  const blocking = violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(
    blocking.map(
      (v) =>
        `${v.impact}: ${v.id} — ${v.help} @ ${v.nodes.map((n) => n.target.join(",")).join(" | ")}`,
    ),
  ).toEqual([]);
});
