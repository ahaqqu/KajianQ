import type { KitabWork } from "./kitab-source";
import { KITAB_COVERAGE_FLOOR } from "./kitab-coverage";
import { noLicence } from "./kitab-rights";

/**
 * The titles whose ingest source is an al-Jāmiʿ al-Kabīr (JK) transcription
 * carried by OpenITI. Their files print a shorter header than the Shamela ones
 * — the library page is `NODATA`, and most state no print year — so the entries
 * record exactly what each file states and nothing more.
 */

/**
 * Al-Mudawwana al-Kubrā — Sahnun (d. 240 H), Dār Ṣādir, Beirut.
 *
 * The header states no print year and prints `16*6` for the volumes, so the
 * count is established from the page markers, which name volumes 01–16 with
 * per-volume pagination; the header's own text is carried verbatim and is never
 * read as a count. The file's author line names Malik (d. 179 H) because the
 * work transmits his fiqh; the authored work is Sahnun's, which the citation
 * prints, and the difference is declared rather than merged.
 */
export const MUDAWWANA: KitabWork = {
  id: "mudawwana",
  title: "Al-Mudawwana",
  titleAr: "المدونة الكبرى",
  shortTitle: null,
  author: "Imam Sahnun",
  authorAr: "سحنون",
  authorDiedHijri: 240,
  headerAuthorDiedHijri: 179,
  madzhab: "maliki",
  edition: {
    publisher: "دار صادر",
    place: "بيروت",
    yearHijri: null,
    yearCe: null,
    note: null,
    marker: { title: "المدونة الكبرى", publisher: "صادر", years: [] },
  },
  volumes: {
    kind: "numbered",
    count: 16,
    provenance: "page-markers",
    headerStatement: "16*6",
    note: "the header states 16*6, which is not a volume count; the 16 volumes are the ones the page markers name",
  },
  coverage: KITAB_COVERAGE_FLOOR,
  rights: noLicence("OpenITI and al-Jāmiʿ al-Kabīr", 240),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0240SahnunIbnSacid.MudawwanaKubra.JK000227-ara1",
    library: "al-Jāmiʿ al-Kabīr book 227",
    libraryUrl: null,
  },
  attributionNote:
    "The transcription's author line names Malik (d. 179 H) because al-Mudawwana transmits his fiqh; the authored work is Sahnun's (d. 240 H), which the citation prints.",
};

/**
 * Al-Muwatta — Malik (d. 179 H), Dār Iḥyāʾ al-Turāth al-ʿArabī, Egypt, no print
 * year stated; edited by Muḥammad Fuʾād ʿAbd al-Bāqī.
 *
 * This transcription replaces the Shamela file, whose matn paragraphs closed on
 * the volume-0 placeholder. Here every page marker names volume 1 or 2 and every
 * passage closes on one, so the header's `2` is the set and the whole work is
 * page-bound.
 */
export const MUWATTA: KitabWork = {
  id: "muwatta",
  title: "Al-Muwatta",
  titleAr: "الموطأ",
  shortTitle: null,
  author: "Imam Malik",
  authorAr: "مالك بن أنس",
  authorDiedHijri: 179,
  headerAuthorDiedHijri: 179,
  madzhab: "maliki",
  edition: {
    publisher: "دار إحياء التراث العربي",
    place: "مصر",
    yearHijri: null,
    yearCe: null,
    note: "دون سنة طبع في الملف؛ تصحيح وتعليق: محمد فؤاد عبد الباقي",
    marker: { title: "موطأ", publisher: "إحياء التراث", years: [] },
  },
  volumes: {
    kind: "numbered",
    count: 2,
    provenance: "header",
    headerStatement: null,
    note: null,
  },
  coverage: KITAB_COVERAGE_FLOOR,
  rights: noLicence("OpenITI and al-Jāmiʿ al-Kabīr", 179),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0179MalikIbnAnas.Muwatta.JK000466-ara1",
    library: "al-Jāmiʿ al-Kabīr book 466",
    libraryUrl: null,
  },
  attributionNote: null,
};

/**
 * Musnad al-Imām Aḥmad — Ibn Ḥanbal (d. 241 H), Muʾassasat Qurṭuba, Cairo, no
 * print year stated.
 *
 * The six-volume Qurṭuba transcription replaces the Shamela file, whose
 * paragraphs mostly closed on the volume-0 placeholder. Every page marker here
 * names a volume in 1–6 and every passage closes on one; the header's `6` is the
 * set. Every title declares the same citable-share floor; this file clears it at
 * 100%, while a transcription carrying only an eighth would be refused.
 */
export const MUSNAD_AHMAD: KitabWork = {
  id: "musnad-ahmad",
  title: "Musnad Ahmad",
  titleAr: "مسند الإمام أحمد بن حنبل",
  shortTitle: null,
  author: "Imam Ahmad bin Hanbal",
  authorAr: "أحمد بن حنبل",
  authorDiedHijri: 241,
  headerAuthorDiedHijri: 241,
  madzhab: "hambali",
  edition: {
    publisher: "مؤسسة قرطبة",
    place: "مصر",
    yearHijri: null,
    yearCe: null,
    note: "دون سنة طبع في الملف",
    marker: { title: "مسند الإمام أحمد", publisher: "قرطبة", years: [] },
  },
  volumes: {
    kind: "numbered",
    count: 6,
    provenance: "header",
    headerStatement: null,
    note: null,
  },
  coverage: KITAB_COVERAGE_FLOOR,
  rights: noLicence("OpenITI and al-Jāmiʿ al-Kabīr", 241),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0241IbnHanbal.Musnad.JK000145-ara2",
    library: "al-Jāmiʿ al-Kabīr book 145",
    libraryUrl: null,
  },
  attributionNote: null,
};

/**
 * Sunan al-Dārimī — al-Dārimī (d. 255 H), Dār al-Kitāb al-ʿArabī, Beirut, 1407 H,
 * 2 volumes, 1st ed., edited by Fawwāz Aḥmad Zamarli and Khālid al-Sabʿ al-ʿAlamī.
 * The work belongs to no one of the four schools, so no school is asserted.
 */
export const DARIMI: KitabWork = {
  id: "darimi",
  title: "Sunan al-Darimi",
  titleAr: "سنن الدارمي",
  shortTitle: null,
  author: "Imam al-Darimi",
  authorAr: "عبد الله بن عبد الرحمن الدارمي",
  authorDiedHijri: 255,
  headerAuthorDiedHijri: 255,
  madzhab: null,
  edition: {
    publisher: "دار الكتاب العربي",
    place: "بيروت",
    yearHijri: "1407",
    yearCe: null,
    note: "الأولى",
    marker: { title: "سنن الدارمي", publisher: "الكتاب العربي", years: ["1407"] },
  },
  volumes: {
    kind: "numbered",
    count: 2,
    provenance: "header",
    headerStatement: null,
    note: null,
  },
  coverage: KITAB_COVERAGE_FLOOR,
  rights: noLicence("OpenITI and al-Jāmiʿ al-Kabīr", 255),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0255CabdAllahDarimi.Sunan.JK000842-ara1",
    library: "al-Jāmiʿ al-Kabīr book 842",
    libraryUrl: null,
  },
  attributionNote: null,
};

/**
 * Iḥyāʾ ʿUlūm al-Dīn — al-Ghazālī (d. 505 H), Dār al-Maʿrifa, Beirut, 4 volumes.
 *
 * The header prints the publisher as `دار االمعرفة`, a spelling slip of the
 * imprint the edition carries; the entry records the imprint and the gate
 * matches the name they share. The header states no print year.
 */
export const IHYA: KitabWork = {
  id: "ihya",
  title: "Ihya Ulumuddin",
  titleAr: "إحياء علوم الدين",
  shortTitle: "Ihya",
  author: "Imam al-Ghazali",
  authorAr: "محمد بن محمد الغزالي",
  authorDiedHijri: 505,
  headerAuthorDiedHijri: 505,
  madzhab: "syafii",
  edition: {
    publisher: "دار المعرفة - بيروت",
    place: "بيروت",
    yearHijri: null,
    yearCe: null,
    note: "the transcription prints the publisher as دار االمعرفة",
    marker: { title: "إحياء علوم الدين", publisher: "المعرفة", years: [] },
  },
  volumes: {
    kind: "numbered",
    count: 4,
    provenance: "header",
    headerStatement: null,
    note: null,
  },
  coverage: KITAB_COVERAGE_FLOOR,
  rights: noLicence("OpenITI and al-Jāmiʿ al-Kabīr", 505),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0505Ghazali.IhyaCulumDin.JK000001-ara1",
    library: "al-Jāmiʿ al-Kabīr book 1",
    libraryUrl: null,
  },
  attributionNote: null,
};
