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
 * The classifier reads two signals. A section heading that names a commentary
 * genre (`شرح`, `حاشية`, `تعليق`) makes the section commentary. In any other
 * section, a passage that opens as the commentator speaking (`قال الشارح`, …)
 * marks that passage and **every later passage of the same section** as
 * commentary, until the next heading: a commentary printed under a matn heading
 * is normally only announced once, and its continuation after a page or paragraph
 * break carries no second announcement. That cursor is deliberately
 * conservative — it may hold back more than the commentary actually covers, and
 * the cost is reported — because writing commentary into the matn track is the
 * failure the rule exists to prevent.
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
 * The chunker enforces the boundary this module only classifies: a layer change
 * is a chunk boundary, so no chunk mixes layers, and a chunk of a layer the work
 * does not carry is quarantined. {@link layerCarriedBy} is that check.
 */

/** Section labels that name a commentary genre rather than the work's own text. */
export const SHARH_SECTION_PREFIXES = ["شرح", "حاشية", "تعليق"] as const;

/** Openings that name the commentator as the speaker of the passage. */
export const SHARH_OPENINGS = ["قال الشارح", "قال المحشي", "قال المعلق"] as const;

/** The layer a section heading names, before any passage is read. */
export function classifySectionLayer(section: string): TextLayer {
  const label = section.trim();
  return SHARH_SECTION_PREFIXES.some((prefix) => label.startsWith(prefix)) ? "sharh" : "matn";
}

/**
 * Decide a passage's text layer from its section heading and its own opening.
 * A section heading is the strongest signal (a commentary is printed under the
 * commentary's own heading); an opening that names the commentator decides a
 * passage whose heading does not say. Everything else is the work's own matn,
 * including the transmission frame that carries it.
 */
export function classifyTextLayer(input: { text: string; section: string }): TextLayer {
  if (classifySectionLayer(input.section) === "sharh") return "sharh";
  const opening = input.text.trimStart();
  if (SHARH_OPENINGS.some((prefix) => opening.startsWith(prefix))) return "sharh";
  return "matn";
}

/** True when the work declares this layer; a layer it does not carry is quarantined. */
export function layerCarriedBy(work: KitabWork, layer: TextLayer): boolean {
  return work.textLayers.includes(layer);
}
