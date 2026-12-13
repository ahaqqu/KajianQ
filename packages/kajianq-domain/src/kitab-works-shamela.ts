import type { KitabWork } from "./kitab-source";
import { noLicence } from "./kitab-rights";

/**
 * The titles whose ingest source is a Shamela transcription carried by OpenITI.
 *
 * Every field the file itself states is recorded as that file states it — the
 * publisher, the place, the year, the volume statement — so the parser's
 * header-confirms-the-edition gate can never pass on an invented fact. Where the
 * header states nothing, the entry keeps the gap (`null`) instead of filling it
 * from another printing's title page.
 */

/**
 * Al-Umm — al-Shafiʿi (d. 204 H), Dār al-Maʿrifa, Beirut, 1410 H / 1990 CE,
 * 8 volumes, typed transcription of Shamela book 1655.
 *
 * **Matn without sharh.** Al-Umm is al-Shafiʿi's own text, transmitted by
 * al-Rabiʿ ibn Sulaymān: that transmission frame is the isnad of *this* matn, so
 * it stays inside the passage rather than being split off as a second voice.
 * The commentaries written on al-Umm are other authors' separate works and are
 * in no part of this transcription, so the entry declares the matn layer alone.
 */
export const AL_UMM: KitabWork = {
  id: "al-umm",
  title: "Al-Umm",
  titleAr: "الأم",
  author: "Imam Syafi'i",
  authorAr: "محمد بن إدريس الشافعي",
  authorDiedHijri: 204,
  headerAuthorDiedHijri: 204,
  madzhab: "syafii",
  edition: {
    publisher: "دار المعرفة - بيروت",
    place: "بيروت",
    yearHijri: "1410",
    yearCe: "1990",
    note: "بدون طبعة",
    marker: { title: "الأم", publisher: "المعرفة", years: ["1410"] },
  },
  volumes: {
    kind: "numbered",
    count: 8,
    provenance: "header",
    headerStatement: null,
    note: null,
  },
  rights: noLicence("OpenITI and Shamela", 204),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0204Shafici.Umm.Shamela0001655-ara1",
    library: "Shamela book 1655",
    libraryUrl: "http://shamela.ws/book/1655",
  },
  attributionNote: null,
};

/**
 * Al-Muwatta — Malik (d. 179 H), Muʾassasat Zāyid b. Sulṭān Āl Nahyān, Abū
 * Ẓaby, 1st ed. 1425 H / 2004 CE, edited by Muḥammad Muṣṭafā al-Aʿẓamī.
 *
 * **Its volume set cannot be established from this file.** The header states
 * `8 (منهم مجلد للمقدمة، و 3 للفهارس)` — the physical set, one volume of which is
 * the introduction and three the indexes — which is prose, not a count. The
 * page markers cover volume 01 alone (pages 2–454, the introduction); the matn's
 * paragraphs are closed by the `PageV00P000` placeholder, and the page numbers
 * its text brackets name no volume. A matn citation would have to invent the
 * volume it renders, so the entry refuses the title rather than guessing one.
 */
export const MUWATTA: KitabWork = {
  id: "muwatta",
  title: "Al-Muwatta",
  titleAr: "الموطأ",
  author: "Imam Malik",
  authorAr: "مالك بن أنس",
  authorDiedHijri: 179,
  headerAuthorDiedHijri: 179,
  madzhab: "maliki",
  edition: {
    publisher: "مؤسسة زايد بن سلطان آل نهيان للأعمال الخيرية والإنسانية",
    place: "أبو ظبي",
    yearHijri: "1425",
    yearCe: "2004",
    note: "الأولى، 1425 هـ - 2004 م (044.EdPLACE states NODATA; the place is printed in the publisher line)",
    marker: { title: "الموطأ", publisher: "زايد", years: ["1425", "2004"] },
  },
  volumes: {
    kind: "unestablished",
    headerStatement: "8 (منهم مجلد للمقدمة، و 3 للفهارس)",
    evidence:
      "page markers in volume 01 only (pages 2-454, the introduction); every matn passage is closed by the PageV00P000 placeholder and its bracketed page annotations name no volume",
    disposition: "refused",
    reason:
      "the header's volume statement is prose rather than a count, and the page markers cover the introduction volume alone, so the volume a matn page belongs to cannot be established",
  },
  rights: noLicence("OpenITI and Shamela", 179),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0179MalikIbnAnas.Muwatta.Shamela0028107-ara1.completed",
    library: "Shamela book 28107",
    libraryUrl: "http://shamela.ws/index.php/book/28107",
  },
  attributionNote: null,
};

/**
 * Musnad al-Imām Aḥmad — Ibn Ḥanbal (d. 241 H), Muʾassasat al-Risāla, 1st ed.
 * 1421 H / 2001 CE, edited by Shuʿayb al-Arnaʾūṭ and others.
 *
 * The header states `NODATA` for the volume count, so the 45 volumes are the
 * ones the page markers name — the file's own floor, not the print's set. Most
 * paragraphs close on the `PageV00P000` placeholder rather than a printed page:
 * the file is an eighth of the work, so it is refused rather than ingested with
 * a coverage note that would not remove the doubt.
 */
export const MUSNAD_AHMAD: KitabWork = {
  id: "musnad-ahmad",
  title: "Musnad Ahmad",
  titleAr: "مسند الإمام أحمد بن حنبل",
  author: "Imam Ahmad bin Hanbal",
  authorAr: "أحمد بن حنبل",
  authorDiedHijri: 241,
  headerAuthorDiedHijri: 241,
  madzhab: "hambali",
  edition: {
    publisher: "مؤسسة الرسالة",
    place: null,
    yearHijri: "1421",
    yearCe: "2001",
    note: "الأولى، 1421 هـ - 2001 م",
    marker: { title: "مسند الإمام أحمد", publisher: "الرسالة", years: ["1421", "2001"] },
  },
  volumes: {
    kind: "numbered",
    count: 45,
    provenance: "page-markers",
    headerStatement: null,
    note: "the header states NODATA; the 45 volumes are the ones the page markers name, so the set is the file's own floor and is reported unverified",
  },
  // Most of this transcription's paragraphs close on the volume-0 placeholder,
  // so the file carries an eighth of the work. A work cannot answer for the
  // rest, and a coverage note beside a citation would not remove the doubt.
  coverage: {
    minimumCitableShare: 0.5,
    unblockedBy:
      "a digitization whose page markers span the matn rather than only the front matter",
  },
  rights: noLicence("OpenITI and Shamela", 241),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0241IbnHanbal.Musnad.Shamela0025794-ara1.mARkdown",
    library: "Shamela book 25794",
    libraryUrl: "http://shamela.ws/index.php/book/25794",
  },
  attributionNote: null,
};

/**
 * Tahdhīb al-Akhlāq — Miskawayh (d. 421 H), Maktabat al-Thaqāfa al-Dīniyya,
 * 1st ed., edited by Ibn al-Khaṭīb. The header states no place and no year, so
 * the entry keeps both null rather than supplying another printing's values.
 */
export const TAHDHIB_AKHLAQ: KitabWork = {
  id: "tahdhib-akhlaq",
  title: "Tahdzib al-Akhlaq",
  titleAr: "تهذيب الأخلاق وتطهير الأعراق",
  author: "Miskawayh",
  authorAr: "أحمد بن محمد مسكويه",
  authorDiedHijri: 421,
  headerAuthorDiedHijri: 421,
  madzhab: null,
  edition: {
    publisher: "مكتبة الثقافة الدينية",
    place: null,
    yearHijri: null,
    yearCe: null,
    note: "الأولى",
    marker: { title: "تهذيب الأخلاق", publisher: "الثقافة الدينية", years: [] },
  },
  volumes: {
    kind: "numbered",
    count: 1,
    provenance: "header",
    headerStatement: null,
    note: null,
  },
  rights: noLicence("OpenITI and Shamela", 421),
  textLayers: ["matn"],
  upstream: {
    corpus: "OpenITI RELEASE",
    uri: "0421Miskawayh.TahdhibAkhlaq.Shamela0012720-ara1.completed",
    library: "Shamela book 12720",
    libraryUrl: "http://shamela.ws/index.php/book/12720",
  },
  attributionNote: null,
};
