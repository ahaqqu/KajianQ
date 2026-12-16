import { TOTAL_SURAHS } from "./quran-source";
import {
  normalizeSurahText,
  SURAH_AYAH_COUNTS,
  SURAH_DESCRIPTION_ALIASES,
  SURAH_NAMES,
  withoutArticle,
  type SurahName,
} from "./surah-names";

/**
 * Surah/verse-reference detection (KajianQ domain pack, ADR-0045).
 *
 * A whole-surah question is answered from the named surah's children, retrieved
 * deterministically rather than by semantic similarity: a short formulaic verse
 * (`QS. 1:1`) is a poor semantic neighbour of a meta-question about the surah
 * and sits far outside an HNSW scan. So the question must first be *recognised*
 * as naming a surah — which is Islamic-domain logic and lives here, never in
 * the engine (dars-pluggability rule 1).
 *
 * Detection is pure string work on the **verbatim question**, never on the
 * router's model-generated sub-queries: a paraphrase of a sub-query can move
 * the verses across the retrieval boundary, so keying on one would make
 * retrieval nondeterministic.
 *
 * Recognition rules (deliberately conservative — a wrong expansion spends
 * context, so only a clear reference matches):
 *
 * 1. An explicit address: `QS. 2:255`, `Q.S. 2`, `QS 2`, `surah 2`,
 *    `surat ke-2` (all spellings survive normalization). The verse is kept
 *    only when the surah actually has it (the per-surah Tanzil counts): a
 *    question asking about `QS. 1:999` references surah 1, and the trace never
 *    names a verse that does not exist.
 * 2. A surah name immediately preceded by `surah`/`surat` (optionally `ke`),
 *    in any of its marker-gated spellings: canonical (`surah Al-Fatihah`),
 *    article-stripped (`surat Fatihah`), space-insensitive compact
 *    (`surat Yasin`, `surat Annas`), elongation-collapsed (`surat Yaa Siin`)
 *    or an explicit table alias (`surat Thaha`).
 * 3. A description the curated table carries (`SURAH_DESCRIPTION_ALIASES`):
 *    the whole phrase a question uses, complement included, so the phrase
 *    fixes its Quran referent without a marker word — the phrase is the
 *    reference. The table is curated per language and carries no phrase, and
 *    none can be admitted until detection gains a boundary rule: the padded
 *    normalized match below makes any natural negative carrying an entry's
 *    words prefix-match, so the admission guard cannot pass for an entry. A
 *    description the table does not carry is a recorded residual.
 *
 * A bare name is **not** a reference, even in its definite-article form.
 * Almost every surah name is also an ordinary Arabic word or a divine name,
 * so an article-form match would expand an unrelated surah into a question
 * that named none. Article-less names (`Muhammad`, `Yunus`, `Maryam`, `Nuh`,
 * `Sad`) and article-stripped short forms (`ikhlas`, `qadr`, `asr`, `nas`,
 * `tin`) are worse still. The marker is what makes a name a
 * reference — and it is also what makes every spelling variant above safe:
 * `surat Thaha` is unambiguous in a way bare `Thaha` never is. Bare-name
 * recognition is a recorded trade-off with a revisit trigger (ADR-0045), not
 * an oversight. Arabic-script names (`سورة الفاتحة`) are not recognised — the
 * table is Latin transliteration only — and a Latin variant no table rule
 * reaches (`Yaseen`, `Fatehah`) is a recorded revisit trigger, never a fuzzy
 * match. Rule 3 is bounded the same way: only a whole phrase the table lists
 * matches, and a description it does not carry — a bare form, a qualifier-moved
 * phrase or a tradition-named description, whose referent the product does not
 * assert at retrieval time — is a recorded residual.
 */

/** A surah reference detected in a question: the surah, and the verse if named. */
export type SurahReference = {
  /** Tanzil surah number (1–114) — the address the corpus keys on. */
  surah: number;
  /** Tanzil ayah number when the question named a specific verse. */
  ayah?: number;
};

/**
 * Explicit-address grammars over the *normalized* text (punctuation already
 * collapsed to spaces): `qs 2 255`, `q s 2`, `qs 2`. Literal patterns, never
 * compiled from a variable — the ReDoS shape the security scan blocks.
 */
const QS_VERSE = /\bq\s?s\s+(\d{1,3})\s+(\d{1,3})\b/;
const QS_SURAH = /\bq\s?s\s+(\d{1,3})\b/;
/** `surah 2`, `surat 2`, `surah ke 2`, `surat ke-2` (hyphen → space). */
const MARKER_NUMBER = /\b(?:surah|surat)\s+(?:ke\s+)?(\d{1,3})\b/;

/** True when a number is a real Tanzil surah address. */
function isSurahNumber(n: number): boolean {
  return Number.isInteger(n) && n >= 1 && n <= TOTAL_SURAHS;
}

/**
 * True when the surah actually has this ayah. The counts are the domain
 * pack's own static Tanzil data (`SURAH_AYAH_COUNTS`), so detection needs no
 * store read — and an address the surah cannot have degrades to the surah,
 * never to a phantom verse on the trace.
 */
function isAyahInSurah(surah: number, ayah: number): boolean {
  const count = SURAH_AYAH_COUNTS[surah - 1];
  return Number.isInteger(ayah) && ayah >= 1 && count !== undefined && ayah <= count;
}

/** The earliest explicit numeric address in the normalized question, if any. */
function firstNumericReference(q: string): { index: number; ref: SurahReference } | null {
  const verse = QS_VERSE.exec(q);
  if (verse) {
    const surah = Number(verse[1]);
    const ayah = Number(verse[2]);
    if (isSurahNumber(surah)) {
      // The expansion reads the surah either way, so an impossible verse is
      // not a failed reference: it is a surah reference whose verse the trace
      // must not claim (`QS. 1:999` records surah 1, not verse 999).
      return {
        index: verse.index,
        ref: isAyahInSurah(surah, ayah) ? { surah, ayah } : { surah },
      };
    }
  }
  for (const pattern of [QS_SURAH, MARKER_NUMBER]) {
    const match = pattern.exec(q);
    if (match) {
      const surah = Number(match[1]);
      if (isSurahNumber(surah)) return { index: match.index, ref: { surah } };
    }
  }
  return null;
}

/** The words immediately before `index` are `surah`/`surat` (maybe + `ke`). */
function hasSurahMarkerBefore(padded: string, index: number): boolean {
  const words = padded
    .slice(0, index)
    .trim()
    .split(" ")
    .filter((w) => w !== "");
  const n = words.length;
  if (n === 0) return false;
  if (words[n - 1] === "surah" || words[n - 1] === "surat") return true;
  return words[n - 1] === "ke" && n >= 2 && (words[n - 2] === "surah" || words[n - 2] === "surat");
}

/**
 * Every comparison form of one name: its canonical normalized words, the
 * article-stripped words, the space-insensitive compact of either (`ya sin` →
 * `yasin`, `an nas` → `annas` — the common one-word transliteration of a
 * two-word name), and the table's explicit aliases (`Thaha`). A question still
 * matches these only after a `surah`/`surat` marker (see the module comment),
 * which is what keeps the widening safe: `surat Thaha` is unambiguous, bare
 * `Thaha` would not be. A citation label's surah slot is different: the
 * citation marker the grammar required already fills the marker role, so the
 * same forms resolve `QS. Thaha:20` and `QS. Al-Baqarah:286` without a second
 * spelling table.
 */
function nameForms(canonical: string, aliases: readonly string[]): string[] {
  const forms = new Set<string>();
  const bare = withoutArticle(canonical);
  for (const form of [canonical, bare]) {
    if (form === "") continue;
    forms.add(form);
    // Only a multi-word name has a compact variant — the space is the thing
    // the one-word spelling drops. Normalize the joined form too: dropping a
    // boundary can put two vowels together (`Ali 'Imran` → `alimran`), and the
    // comparison form collapses them.
    if (form.includes(" ")) forms.add(normalizeSurahText(form.replace(/ /g, "")));
  }
  for (const alias of aliases) {
    const normalized = normalizeSurahText(alias);
    if (normalized === "") continue;
    forms.add(normalized);
    const aliasBare = withoutArticle(normalized);
    if (aliasBare !== "") forms.add(aliasBare);
  }
  return [...forms];
}

/**
 * Every generated spelling form of the table, paired with the Tanzil number of
 * the entry that generates it. Two entries sharing a form are ambiguous, and
 * {@link surahNumberForName} fails closed on one; the uniqueness test enumerates this.
 */
export function surahNameForms(
  names: readonly SurahName[] = SURAH_NAMES,
): readonly { readonly form: string; readonly surah: number }[] {
  const forms: { form: string; surah: number }[] = [];
  for (const entry of names) {
    const canonical = normalizeSurahText(entry.name);
    if (canonical === "") continue;
    for (const form of nameForms(canonical, entry.aliases ?? [])) {
      forms.push({ form, surah: entry.number });
    }
  }
  return forms;
}

/**
 * The Tanzil number of the surah a written name names, for a citation label
 * whose surah slot is spelled by name (`QS. Al-Baqarah:286`,
 * `QS. Albaqarah:284`), or `null` when the text names no surah the table
 * carries or a form is generated by more than one entry.
 *
 * The spelling forms are {@link nameForms}'s, so an alias or an
 * article-stripped, hyphenated or compact spelling resolves to the same Tanzil
 * number the question detector uses. A name outside the table resolves to
 * nothing: a fabricated transliteration is never fuzzy-matched to a surah. A
 * form two entries both generate is ambiguous, and the lookup returns `null`
 * rather than the first match.
 */
export function surahNumberForName(
  text: string,
  names: readonly SurahName[] = SURAH_NAMES,
): number | null {
  const normalized = normalizeSurahText(text);
  if (normalized === "") return null;
  const matched = new Set(
    surahNameForms(names)
      .filter(({ form }) => form === normalized)
      .map(({ surah }) => surah),
  );
  const [only] = matched;
  return matched.size === 1 && only !== undefined ? only : null;
}

/**
 * The earliest surah name in the normalized question that satisfies the
 * marker rules. Scans the name table directly (word-boundary phrase lookup
 * with padded spaces) rather than compiling a pattern per name.
 */
function firstNamedReference(
  q: string,
  names: readonly SurahName[],
): { index: number; ref: SurahReference } | null {
  const padded = ` ${q} `;
  let best: { index: number; ref: SurahReference } | null = null;
  const consider = (index: number, surah: number) => {
    if (best === null || index < best.index) best = { index, ref: { surah } };
  };
  for (const entry of names) {
    const canonical = normalizeSurahText(entry.name);
    if (canonical === "") continue;
    for (const form of nameForms(canonical, entry.aliases ?? [])) {
      let from = 0;
      for (;;) {
        const index = padded.indexOf(` ${form} `, from);
        if (index < 0) break;
        if (hasSurahMarkerBefore(padded, index)) {
          consider(index, entry.number);
          break;
        }
        from = index + 1;
      }
    }
  }
  return best;
}

/**
 * The earliest curated description in the normalized question, if any. No
 * marker word is required — the phrase itself is the reference — which is
 * exactly why the table is whole-phrase and curated rather than a general
 * description matcher: the phrase has to fix its referent on its own, with no
 * natural qualifier moving it. The table carries no entry, and admission waits
 * for a boundary rule (ADR-0045): this padded normalized search matches any
 * natural negative carrying an entry's words as a prefix, so an admitted entry
 * would be detected inside the phrase that is supposed to veto it.
 */
function firstDescriptionReference(q: string): { index: number; ref: SurahReference } | null {
  const padded = ` ${q} `;
  let best: { index: number; ref: SurahReference } | null = null;
  for (const entry of SURAH_DESCRIPTION_ALIASES) {
    const phrase = normalizeSurahText(entry.phrase);
    if (phrase === "") continue;
    const index = padded.indexOf(` ${phrase} `);
    if (index < 0) continue;
    if (best === null || index < best.index) best = { index, ref: { surah: entry.surah } };
  }
  return best;
}

/**
 * Detect the surah (and verse, when named) a question references, or null
 * when it names none. The earliest reference in the question wins, so a
 * comparison naming two surahs expands the first — the expansion is bounded
 * to one scope by design (ADR-0045).
 */
export function detectSurahReference(
  text: string,
  names: readonly SurahName[] = SURAH_NAMES,
): SurahReference | null {
  const q = normalizeSurahText(text ?? "");
  if (q === "") return null;
  const candidates: { index: number; ref: SurahReference }[] = [];
  const numeric = firstNumericReference(q);
  if (numeric !== null) candidates.push(numeric);
  const named = firstNamedReference(q, names);
  if (named !== null) candidates.push(named);
  const described = firstDescriptionReference(q);
  if (described !== null) candidates.push(described);
  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.index - b.index);
  return candidates[0]?.ref ?? null;
}
