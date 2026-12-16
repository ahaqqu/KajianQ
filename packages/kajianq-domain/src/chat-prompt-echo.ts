/**
 * The system-prompt echo guard. The generator's instructions are the one text
 * the model must never ship; a draft that carries them can still hold the
 * canonical refusal sentence and a grounded example citation, which would earn
 * the hybrid-refusal shortcut. The guard reads the instruction block out of the
 * prompt the generator was given, so a prompt edit moves the guard with it.
 */

/** Fold case and layout so a re-wrapped or re-cased copy still reads as verbatim. */
function folded(text: string): string {
  return text.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * True when the draft reproduces a complete numbered rule of the system prompt.
 * A rule line is long enough that an answer using the prompt's vocabulary cannot
 * match it, and the canonical refusal sentence alone is shorter than any rule,
 * so a legitimate refusal carrying only that sentence is not an echo.
 */
export function echoesSystemPrompt(text: string, systemPrompt: string): boolean {
  const draft = folded(text);
  return systemPrompt
    .split("\n")
    .filter((line) => /^\d+\.\s/.test(line))
    .some((line) => draft.includes(folded(line)));
}
