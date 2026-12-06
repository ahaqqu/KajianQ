import type { Localized } from "./localized";
import type { SubProcessor } from "./privacy-notice-types";

/**
 * The sub-processor register the `/about` notice renders: the Art. 30 record's register (§8) in
 * data format, and nothing else. ADR-0043 decision 3 records the rule those rows enforce. Each
 * row carries a status so the notice is never false: a vendor the deployment serves through is
 * `current`, a retired one is `no-serving-role` and says so, and a further migration is a status
 * edit, not a copy rewrite.
 *
 * The Tier and Verdict columns are compliance fields, not cost notes: a tier change re-opens
 * the row's verdict, and `models.json`'s `freeTier`/`personalDataAllowed` is this table's
 * machine-checkable shadow.
 */

/**
 * The sub-processor register in register order: netcup GmbH heads it as the production host.
 */
export const SUB_PROCESSORS: readonly SubProcessor[] = [
  {
    id: "netcup",
    name: "netcup GmbH",
    status: "current",
    role: {
      id: "Penyedia VPS (Jerman/UE): reverse proxy, proses API, Postgres + pgvector, cadangan basis data.",
      en: "VPS host (Germany/EU): reverse proxy, the API process, Postgres + pgvector, database backups.",
    },
    personalData: {
      id: "Semuanya — hash token sesi, pertanyaan dan jawaban obrolan, trace yang tersimpan, masukan termasuk teks bebas opsional, IP di log akses, dan cadangan terenkripsi.",
      en: "All of it — session token hashes, chat questions and answers, persisted traces, feedback including optional free text, IPs in access logs, and encrypted backups.",
    },
    tier: "paid",
    verdict: "permitted",
    note: {
      id: "Perjanjian pemrosesan data (DPA, Art. 28(3)) wajib dan telah disimpulkan sebelum data pribadi masuk ke mesin ini.",
      en: "The data processing agreement (DPA, Art. 28(3)) is mandatory and was concluded before any personal data lands on the box.",
    },
  },
  {
    id: "cloudflare",
    name: "Cloudflare, Inc.",
    status: "no-serving-role",
    role: {
      id: "Arsip at-rest saja: R2 menyimpan ekspor korpus mentah dan dump snapshot (arsip provenance). Runtime Workers, aset statis, dan Durable Objects sudah dihapus — tidak ada lalu lintas layanan yang lewat Cloudflare.",
      en: "At-rest archives only: R2 holds the raw-corpus exports and the snapshot dumps (the provenance archive). The Workers runtime, static assets, and Durable Objects are deleted; no serving traffic transits Cloudflare.",
    },
    personalData: {
      id: "Arsip snapshot dan ekspor korpus mentah saat disimpan (tidak ada data pribadi jalur layanan).",
      en: "Snapshot archives and raw-corpus exports at rest (no serving-path personal data).",
    },
    tier: "free",
    verdict: "permitted",
    note: {
      id: "Arsip provenance disimpan (ADR-0038: tidak ada yang satu-satunya salinan aset berbayar dihapus); tidak ada pemrosesan data pribadi saat runtime.",
      en: "The provenance archive is retained (ADR-0038: nothing that is the only copy of a paid asset is deleted); no runtime personal-data processing remains.",
    },
  },
  {
    id: "neon",
    name: "Neon, Inc.",
    status: "no-serving-role",
    role: {
      id: "Dekomisioning (proyek dihapus setelah arsip pasca-cutover terverifikasi di dua tempat); basis data berjalan sendiri di VPS dan vendor ini tidak punya peran tersisa.",
      en: "Decommissioned (the project was deleted after the post-cutover archive verified in two places); the database is self-hosted on the VPS and this vendor has no remaining role.",
    },
    personalData: {
      id: "Tidak ada — tidak ada data pribadi yang diproses di sini lagi.",
      en: "None — no personal data is processed here anymore.",
    },
    tier: "free",
    verdict: "permitted",
    note: {
      id: "Baris dipertahankan untuk riwayat register: vendor memproses data pribadi selama masa transisi hingga 2026-09-21.",
      en: "The row is kept for the register's history: the vendor processed personal data during the transition, until 2026-09-21.",
    },
  },
  {
    id: "gemini",
    name: "Google (Gemini API)",
    status: "no-serving-role",
    role: {
      id: "LLM: kandidat cadangan pada peran murah dan embedding untuk panggilan non-pribadi — dipensiunkan pada migrasi agregator; tidak ada lalu lintas lagi. Baris berbayar di bawahnya kembali menjadi jalur embedder (ADR-0070).",
      en: "LLM: fallback candidate on the cheap role and embeddings for non-personal calls — retired at the aggregator migration; no traffic routes here anymore. The paid sibling below is the embedder's serving row again (ADR-0070).",
    },
    personalData: {
      id: "Tidak ada lagi — sebelumnya: konten prompt/embedding dari panggilan non-pribadi (ingest, tagging) saja.",
      en: "None anymore — previously: prompt/embedding content of non-personal calls (ingestion, tagging) only.",
    },
    tier: "free",
    verdict: "permitted",
    note: {
      id: "Baris dipertahankan untuk riwayat register. Saat dipakai, lalu lintas tingkat gratis dapat dipakai vendor untuk meningkatkan modelnya — karena itu data pribadi tidak pernah lewat sini; peran-perannya pindah ke baris OpenRouter.",
      en: "The row is kept for the register's history. While in use, the free tier's traffic could be used to improve the vendor's models — so personal data never routed through it; its roles moved to the OpenRouter row.",
    },
  },
  {
    id: "gemini-paid",
    name: "Google (Gemini API, paid)",
    status: "current",
    role: {
      id: "LLM: peran embedder — meng-embed sub-kueri pengguna saat pencarian — langsung ke penyedia pada id model dan dimensi keluaran yang sama dengan korpus, sehingga tidak perlu embed ulang (ADR-0070).",
      en: "LLM: the embedder role — embeds the user's sub-queries at retrieval time — served directly, on the same model id and output dimensions the corpus was embedded with, so no re-embed (ADR-0070).",
    },
    personalData: {
      id: "Sub-kueri pengguna yang di-embed oleh retriever saat melayani.",
      en: "The user's sub-queries, embedded by the serving retriever.",
    },
    tier: "paid",
    verdict: "permitted",
    note: {
      id: "Ketentuan berbayar/standar; baris ini membawa API dan id model yang sama dengan korpus, jadi ruang embedding tidak berubah.",
      en: "Paid/standard terms; the row carries the same API and model id the corpus was embedded with, so the embedding space is unchanged.",
    },
  },
  {
    id: "deepseek",
    name: "DeepSeek",
    status: "no-serving-role",
    role: {
      id: "LLM: generator dan reviewer (tinjauan sesama-vendor diterima keputusan pemilik, ADR-0044 keputusan 7) — dipensiunkan pada migrasi agregator; id model yang sama melayani lewat baris agregator sampai migrasi ke Ollama Cloud dan Google langsung (ADR-0070).",
      en: "LLM: the generator and the reviewer (same-vendor review accepted by owner decision, ADR-0044 decision 7) — retired at the aggregator migration; the same model id served through the aggregator row until the migration to Ollama Cloud and direct Google (ADR-0070).",
    },
    personalData: {
      id: "Tidak ada lagi — sebelumnya: pertanyaan obrolan + konteks (kedua tahap).",
      en: "None anymore — previously: chat question + context (both stages).",
    },
    tier: "paid",
    verdict: "permitted",
    note: {
      id: "Baris dipertahankan untuk riwayat register: vendor memproses data pribadi sampai migrasi agregator.",
      en: "The row is kept for the register's history: the vendor processed personal data until the aggregator migration.",
    },
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    status: "current",
    role: {
      id: "LLM: vendor katalog yang dapat dipilih — bukan rantai bawaan — untuk peran obrolan (generator, reviewer, murah), peran embedder pada id model yang sama dengan korpus, dan seam keputusan lewat wire pertanyaan bertipe. Operator memilihnya lewat tab Model; tanpa pilihan itu tidak ada lalu lintas yang lewat sini (ADR-0070).",
      en: "LLM: a selectable catalog vendor — not a default chain — for the chat roles (generator, reviewer, cheap), the embedder role on the same model id the corpus was embedded with, and the decision seam over a typed-questions wire. The operator chooses it on the Models tab; absent that choice no traffic routes here (ADR-0070).",
    },
    personalData: {
      id: "Saat dipilih: pertanyaan obrolan + konteks yang tersusun; sub-kueri pengguna yang di-embed; klaim jawaban dan petikan bukti saat pratinjau sitasi berjalan.",
      en: "When selected: the chat question + assembled context; the user's embedded sub-queries; claim spans and cited passages while the citation screen runs.",
    },
    tier: "paid",
    verdict: "permitted",
    note: {
      id: "Ketentuan berbayar (kredit prabayar) di bawah DPA terbitan OpenRouter, diterima pemilik 2026-11-14 — konfirmasi bertanggal itu bukti yang tercatat. Retensi nol diaktifkan pada akun (pelatihan dinyalakan keluar). Agregator meneruskan panggilan ke penyedia upstream di bawah rantai sub-prosessor-nya sendiri. Hanya dapat dijangkau lewat penetapan operator; rantai bawaan tidak menunjuk ke sini.",
      en: "Paid terms (prepaid credits) under OpenRouter's published DPA, accepted by the owner 2026-11-14 — that dated confirmation is the evidence of record. Zero-retention is enabled on the account (training opted out). The aggregator forwards calls to upstream providers under its own sub-processor chain. Reachable only through an operator assignment; the default chains do not point here.",
    },
  },
  {
    id: "ollama-cloud",
    name: "Ollama",
    status: "current",
    role: {
      // The serving chat row (ADR-0070): the catalog default for every chat role and the
      // decision seam. The operator may point a role at another reviewed catalog entry.
      id: "LLM: vendor obrolan yang melayani (ADR-0070) — peran generator, reviewer, reviewer-live, dan murah (router), serta model keputusan untuk pratinjau sitasi dan pemingkatan ulang hasil pencarian.",
      en: "LLM: the serving chat vendor (ADR-0070) — the generator, reviewer, reviewer-live and cheap (router) roles, plus the decision model behind the citation pre-gate and the retrieval rerank.",
    },
    personalData: {
      id: "Pertanyaan obrolan + konteks yang tersusun; pertanyaan dengan jendela giliran sebelumnya saat peran murah melayani; klaim dari jawaban dan petikan bukti saat pratinjau sitasi berjalan.",
      en: "Chat question + assembled context; the question with a bounded window of prior turns when the cheap role serves it; claim spans and cited passages while the citation screen runs.",
    },
    tier: "paid",
    verdict: "permitted",
    note: {
      id: "Ketentuan nol-retensi, tidak pernah dicatat, dan tidak untuk pelatihan — **tidak ada DPA yang ditandatangani di berkas**. Pemilik menerima basis itu (ADR-0070); ini bukan klaim DPA. Vendor ini adalah bawaan katalog untuk setiap peran obrolan; operator hanya dapat memilih entri katalog lain yang berbayar dan mengizinkan data pribadi — misalnya baris OpenRouter.",
      en: "Zero-retention, never-logged, never-trained terms — **no signed DPA is on file**. The owner accepted that basis (ADR-0070); this is not a DPA claim. It is the catalog default for every chat role; the operator may choose another catalog entry only if it is paid and permits personal data — the OpenRouter row, for example.",
    },
  },
  {
    id: "alibaba",
    name: "Alibaba (Qwen / DashScope)",
    status: "no-serving-role",
    role: {
      id: "Dipensiunkan saat katalog dipersempit (ADR-0070): tidak ada jalur kode yang memanggilnya dan tidak ada kunci yang disediakan.",
      en: "Retired with the catalog narrowing (ADR-0070): no code path called it and no key was provisioned.",
    },
    personalData: {
      id: "Tidak ada — tidak ada lalu lintas yang lewat sini.",
      en: "None — no traffic routed here.",
    },
    tier: "paid",
    verdict: "permitted",
    note: {
      id: "Baris dipertahankan untuk riwayat register.",
      en: "The row is kept for the register's history.",
    },
  },
  {
    id: "typesafe",
    name: "TypeSafe AI",
    status: "no-serving-role",
    role: {
      id: "Model keputusan: pratinjau sitasi (pre-gate) sebelum reviewer LLM (adopsi ADR-0042) — dipensiunkan pada migrasi agregator; seam keputusan kini melayani wire pertanyaan bertipe milik baris Ollama Cloud (ADR-0070).",
      en: "Decision model: the citation pre-gate ahead of the LLM reviewer (ADR-0042 adoption) — retired at the aggregator migration; the decision seam now serves on the Ollama Cloud row's typed-questions wire (ADR-0070).",
    },
    personalData: {
      id: "Tidak ada lagi — sebelumnya: klaim dari jawaban yang disusun dan petikan bukti yang dikutipnya, satu panggilan batch per jawaban.",
      en: "None anymore — previously: claim spans from the drafted answer and the cited evidence passages, one batched call per answer.",
    },
    tier: "paid",
    verdict: "permitted",
    note: {
      id: "Baris dipertahankan untuk riwayat register: perjanjian pemrosesan (Art. 28(3)) vendor dikonfirmasi pemilik pada 2026-09-27; vendor pensiun pada migrasi agregator.",
      en: "The row is kept for the register's history: the vendor's Art. 28(3) processing agreement was confirmed by the owner on 2026-09-27; the vendor retired at the aggregator migration.",
    },
  },
];

/** The register rule the notice states above the table (ADR-0043 decision 3, with
 * the recorded exception of ADR-0070). */
export const REGISTER_RULE: Localized = {
  id: "Aturan register: data pribadi tidak pernah lewat tingkat gratis sebuah vendor — ketentuan tingkat gratis dapat mengizinkan masukannya dipakai di luar penyediaan layanan. Sebuah vendor membawa data pribadi pada ketentuan berbayar dengan perjanjian pemrosesan, kecuali satu pengecualian yang tercatat: Ollama Cloud pada ketentuan nol-retensi/tanpa-pelatihan, tanpa DPA di berkas, yang diterima pemilik (ADR-0070). Kolom tingkat dan putusan di bawah adalah kolom kepatuhan, bukan catatan biaya.",
  en: "The register's rule: personal data never rides a vendor's free tier — a free tier's terms may permit using the input beyond providing the service. A vendor carries personal data on paid terms under a processing agreement, except for one recorded exception: Ollama Cloud on its zero-retention/no-training terms, with no DPA on file, accepted by the owner (ADR-0070). The tier and verdict columns below are compliance fields, not cost notes.",
};

/** Where the register stands, stated rather than implied. */
export const REGISTER_TRANSITION_NOTE: Localized = {
  id: "Layanan ini berjalan pada hosting Uni Eropa (netcup, Jerman) — baris yang ditandai Dipakai Hari Ini. Baris bertanda Transisi adalah vendor yang sedang disempitkan atau dipensiunkan oleh pemindahan ini dan akan hilang setelah pemilik menyetujui decommissioning.",
  en: "The service runs on EU hosting (netcup, Germany) — the row marked In use today. Rows marked Transition are the vendors this move narrows or retires, and disappear once the owner approves decommissioning.",
};

/** The notice's own provenance, so a reader can check it against the register. */
export const REGISTER_SOURCE: Localized = {
  id: "Dirender dari register sub-prosesor pada catatan Art. 30 (docs/GDPR-ARTICLE-30-RECORD.md) — aturan yang ditegakkannya tercatat di ADR-0043 keputusan 3.",
  en: "Rendered from the sub-processor register in the Art. 30 record (docs/GDPR-ARTICLE-30-RECORD.md) — the rule it enforces is recorded in ADR-0043 decision 3.",
};
