import type { TextLayer } from "./filters";
import type { KitabWork } from "./kitab-source";

/**
 * Matn and sharh discipline for kitab ingestion.
 *
 * `CONTEXT.md` requires that a matn and its commentary are never mixed in one
 * chunk. What that means depends on what the transcription actually contains, so
 * the rule is: **the work declares the layers it carries, and a passage whose
 * layer the work does not declare is quarantined, never written.**
 *
 * For Al-Umm the declared layer is the matn alone. Al-Shafiʿi's text reaches the
 * reader through al-Rabiʿ ibn Sulaymān's transmission — `أخبرنا الربيع بن سليمان
 * قال أخبرنا الشافعي` and the `(قال الشافعي)` that resumes after a quotation —
 * and that frame is the isnad of this matn, not a second author speaking about
 * it. Splitting it off would leave the ruling without the chain that carries it,
 * which is the opposite of what the rule protects. The commentaries written on
 * al-Umm are separate works by other authors and are in no part of this
 * transcription, so nothing in it is sharh.
 *
 * The rule still bites: a transcription that did carry a commentary — a
 * `شرح`/`حاشية`/`تعليق` section, or a passage opening as the commentator's — is
 * recognised as sharh and quarantined rather than being chunked into the matn
 * track, so a mixed source cannot silently pass as a single-layer work.
 */

/** Section labels that name a commentary genre rather than the work's own text. */
export const SHARH_SECTION_PREFIXES = ["شرح", "حاشية", "تعليق"] as const;

/** Openings that name the commentator as the speaker of the passage. */
export const SHARH_OPENINGS = ["قال الشارح", "قال المحشي", "قال المعلق"] as const;

/**
 * Decide a passage's text layer.
 *
 * A section heading is the strongest signal (a commentary is printed under the
 * commentary's own heading); an opening that names the commentator decides a
 * passage whose heading does not say. Everything else is the work's own matn,
 * including the transmission frame that carries it.
 */
export function classifyTextLayer(input: { text: string; section: string }): TextLayer {
  const section = input.section.trim();
  if (SHARH_SECTION_PREFIXES.some((prefix) => section.startsWith(prefix))) return "sharh";
  const opening = input.text.trimStart();
  if (SHARH_OPENINGS.some((prefix) => opening.startsWith(prefix))) return "sharh";
  return "matn";
}

/** True when the work declares this layer; a layer it does not carry is quarantined. */
export function layerCarriedBy(work: KitabWork, layer: TextLayer): boolean {
  return work.textLayers.includes(layer);
}
