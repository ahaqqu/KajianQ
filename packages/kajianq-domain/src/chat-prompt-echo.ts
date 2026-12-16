import type { ChatSystemPrompts } from "./chat-prompts";

/**
 * The system-prompt echo guard. The generator's instructions are the one text
 * the model must never ship; a draft that carries them can still hold the
 * canonical refusal sentence and a grounded example citation, which would make
 * it answer content on the hybrid path. The guard reads the rule bodies out of
 * the prompts the generator can receive, so a prompt edit moves the guard with
 * it.
 *
 * This is a cheap deterministic backstop, not the delivery guarantee: it catches
 * a rule body modulo ordinary formatting (the forms folded below). Arbitrary
 * markup or a word-level paraphrase is not a fold the guard can enumerate. A
 * hybrid draft that slips past it reaches the paid reviewer (and is refused
 * when no reviewer is wired); an ordinary draft that slips past it keeps the
 * existing pre-gate/no-provider path, which can deliver without a reviewer.
 */

/**
 * HTML entities the fold maps to the character a reader sees. Punctuation and
 * spacing entities matter because their names would otherwise read as letters;
 * unknown names drop, and numeric entities are decoded below.
 */
const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: "\u00a0",
  quot: '"',
  mdash: "—",
  ndash: "–",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
};

/** A numeric entity's character, or empty when the code point is not one. */
function characterOf(codePoint: number): string {
  return Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
    ? String.fromCodePoint(codePoint)
    : "";
}

/**
 * Decode HTML entities before markup is read: `&mdash;` becomes the em dash
 * the fold already drops, a numeric entity can restore a letter, and an
 * entity-encoded tag or link must not smuggle its name into the comparison.
 */
function decodeHtmlEntities(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|([A-Za-z][A-Za-z0-9]+));/g,
    (
      _entity: string,
      decimal: string | undefined,
      hex: string | undefined,
      name: string | undefined,
    ) => {
      if (decimal !== undefined) return characterOf(Number.parseInt(decimal, 10));
      if (hex !== undefined) return characterOf(Number.parseInt(hex, 16));
      return NAMED_ENTITIES[(name ?? "").toLowerCase()] ?? "";
    },
  );
}

const REFERENCE_DEFINITION = /^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S/;

/**
 * Remove link-reference definition lines, which Markdown renders out of the
 * text: the label and its destination are not visible answer text. Footnote
 * definition lines stay, because their note is rendered content; the
 * `[^label]` syntax is dropped by `stripFootnoteMarkers`.
 */
function stripReferenceDefinitionLines(text: string): string {
  return text
    .split("\n")
    .filter((line) => !REFERENCE_DEFINITION.test(line))
    .join("\n");
}

/** Drop footnote markers (`[^label]`), whose notes render separately. */
function stripFootnoteMarkers(text: string): string {
  return text.replace(/\[\^[^\]\n]+\]/g, "");
}

/**
 * Drop a Markdown link's destination while keeping its label: a model wrapping a
 * rule body's words as links would otherwise feed the destination's letters
 * into the comparison between the body's words. The scan is linear, and an
 * unclosed destination is kept verbatim so nothing after it is lost.
 */
function stripLinkDestinations(text: string): string {
  let out = "";
  let from = 0;
  while (from < text.length) {
    const opening = text.indexOf("](", from);
    if (opening === -1) {
      out += text.slice(from);
      break;
    }
    out += text.slice(from, opening + 1);
    let depth = 1;
    let at = opening + 2;
    while (at < text.length && depth > 0) {
      if (text[at] === "(") depth += 1;
      else if (text[at] === ")") depth -= 1;
      at += 1;
    }
    if (depth === 0) {
      from = at;
    } else {
      out += text.slice(opening + 1);
      break;
    }
  }
  return out;
}

/**
 * Rewrite reference-style links (`[text][ref]`) and collapsed references
 * (`[text][]`) to their visible label, so the reference label cannot enter
 * the comparison as extra characters.
 */
function stripReferenceLinkLabels(text: string): string {
  return text.replace(/\[([^[\]\n]*)\]\[[^[\]\n]*\]/g, "$1");
}

/**
 * Remove HTML comments and tags while keeping the text they wrap: tag and
 * attribute names never render, but the inner text does. This is a formatting
 * fold, not an HTML parser; markup it does not understand stays in the folded
 * text, and an echo surviving that is caught by the reviewer gate rather than
 * trusted to this scan.
 */
function stripHtmlTags(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, "").replace(/<\/?[A-Za-z][^>]*>/g, "");
}

/**
 * The fold's comparison text: entities decoded and the markup forms above
 * removed, visible labels and inner text kept. Reference labels and footnote
 * markers are hidden by their renderers, so their letters must not join a rule
 * body; footnote note text stays because it is rendered content. Markup forms
 * this fold does not understand remain — the guard is a backstop, not a
 * renderer.
 */
function visibleText(text: string): string {
  let out = decodeHtmlEntities(text.normalize("NFKC")).normalize("NFKC");
  out = stripReferenceDefinitionLines(out);
  out = stripHtmlTags(out);
  out = stripReferenceDefinitionLines(out);
  out = stripFootnoteMarkers(out);
  out = stripLinkDestinations(out);
  out = stripReferenceLinkLabels(out);
  return stripFootnoteMarkers(out);
}

/**
 * Fold a text to the letters and digits the comparison keeps: Unicode
 * normalized, case-folded, with the markup forms the fold knows removed (link
 * destinations and reference labels/definitions, inline HTML tags and
 * comments, entities, footnote markers) and punctuation, symbols and layout
 * dropped. Footnote note text is kept because it renders as content. A rule
 * body echoed with inline emphasis, normalized dashes, quotes or commas, or
 * re-wrapped lines then compares as the same run of characters. The fold is
 * compared whole-body, so a fragment of a rule body is not an echo and the
 * canonical refusal sentence alone, which is shorter than any rule body, is not
 * one either.
 */
function folded(text: string): string {
  return visibleText(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/**
 * One prompt's rule bodies with the rendered numbering stripped: the text an
 * echo carries, whether the model keeps `N. `, rewrites it to markdown, or drops
 * it. Only numbered lines are rules, so the title and heading never become one.
 */
function ruleBodies(systemPrompt: string): string[] {
  return systemPrompt
    .split("\n")
    .filter((line) => /^\d+\.\s/.test(line))
    .map((line) => folded(line.replace(/^\d+\.\s+/, "")));
}

/**
 * True when the draft reproduces a complete rule body of either language's
 * system prompt, modulo the ordinary formatting the fold above understands. A
 * rule body is long enough that an answer using the prompt's vocabulary cannot
 * match it, and the canonical refusal sentence alone is shorter than any rule
 * body, so a legitimate refusal is not an echo. A decorated or paraphrased echo
 * the fold cannot follow is the reviewer gate's to refuse.
 */
export function echoesSystemPrompt(text: string, systemPrompts: ChatSystemPrompts): boolean {
  const draft = folded(text);
  return Object.values(systemPrompts)
    .flatMap(ruleBodies)
    .some((body) => body !== "" && draft.includes(body));
}
