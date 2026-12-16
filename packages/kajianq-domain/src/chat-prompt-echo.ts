import type { ChatSystemPrompts } from "./chat-prompts";

/**
 * The system-prompt echo guard. The generator's instructions are the one text
 * the model must never ship; a draft that carries them can still hold the
 * canonical refusal sentence and a grounded example citation, which would earn
 * the hybrid-refusal shortcut. The guard reads the rule bodies out of the
 * prompts the generator can receive, so a prompt edit moves the guard with it.
 */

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
 * Fold a text to the letters and digits it carries: case-folded, Unicode
 * normalized, with Markdown markup, punctuation, symbols and layout dropped.
 * A rule body echoed with inline emphasis, normalized dashes, quotes or commas,
 * or re-wrapped lines then compares as the same run of characters. The fold is
 * compared whole-body, so a fragment of a rule body is not an echo and the
 * canonical refusal sentence alone, which is shorter than any rule body, is not
 * one either.
 */
function folded(text: string): string {
  return stripLinkDestinations(text)
    .normalize("NFKC")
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
 * system prompt. A rule body is long enough that an answer using the prompt's
 * vocabulary cannot match it, and the canonical refusal sentence alone is
 * shorter than any rule body, so a legitimate refusal is not an echo.
 */
export function echoesSystemPrompt(text: string, systemPrompts: ChatSystemPrompts): boolean {
  const draft = folded(text);
  return Object.values(systemPrompts)
    .flatMap(ruleBodies)
    .some((body) => body !== "" && draft.includes(body));
}
