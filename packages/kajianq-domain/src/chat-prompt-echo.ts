import type { ChatSystemPrompts } from "./chat-prompts";

/**
 * The system-prompt echo guard. The generator's instructions are the one text
 * the model must never ship; a draft that carries them can still hold the
 * canonical refusal sentence and a grounded example citation, which would earn
 * the hybrid-refusal shortcut. The guard reads the rule bodies out of the
 * prompts the generator can receive, so a prompt edit moves the guard with it.
 */

/** Fold case and layout so a re-wrapped or re-cased copy still reads as verbatim. */
function folded(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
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
