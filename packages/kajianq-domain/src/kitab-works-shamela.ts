import type { KitabWork } from "./kitab-source";
import { KITAB_COVERAGE_FLOOR } from "./kitab-coverage";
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
  shortTitle: null,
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
  coverage: KITAB_COVERAGE_FLOOR,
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
 * Tahdhīb al-Akhlāq — Miskawayh (d. 421 H), Maktabat al-Thaqāfa al-Dīniyya,
 * 1st ed., edited by Ibn al-Khaṭīb. The header states no place and no year, so
 * the entry keeps both null rather than supplying another printing's values.
 */
export const TAHDHIB_AKHLAQ: KitabWork = {
  id: "tahdhib-akhlaq",
  title: "Tahdzib al-Akhlaq",
  titleAr: "تهذيب الأخلاق وتطهير الأعراق",
  shortTitle: null,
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
  coverage: KITAB_COVERAGE_FLOOR,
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
