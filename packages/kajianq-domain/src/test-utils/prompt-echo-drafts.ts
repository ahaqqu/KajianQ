/**
 * The ways a model can reformat an echoed system prompt. Each transform takes
 * the prompt the generator received (`chatSystemPrompt`, the producer) or a
 * rule body taken from it, never a hand-written copy, so a prompt edit moves
 * the fixture and the guard together.
 */

/** The body of one numbered rule, with its rendered `N. ` prefix stripped. */
export function ruleBodyOf(prompt: string, ruleNumber: number): string {
  const prefix = `${ruleNumber}. `;
  const line = prompt.split("\n").find((candidate) => candidate.startsWith(prefix));
  if (line === undefined) throw new Error(`the prompt has no rule number ${ruleNumber}`);
  return line.slice(prefix.length);
}

/** Rewrite every numbered rule prefix as markdown bold numbering (`**1.** `). */
export function markdownNumbering(prompt: string): string {
  return prompt.replace(/^(\d+)\.\s/gm, "**$1.** ");
}

/** Wrap the first word of one text in the given inline Markdown emphasis marker. */
export function emphasizeFirstWord(text: string, marker: "**" | "*" | "_" | "`"): string {
  const [first = "", ...rest] = text.split(" ");
  return [`${marker}${first}${marker}`, ...rest].join(" ");
}

/** Wrap the first word of every numbered rule body in inline Markdown emphasis. */
export function emphasizeFirstWordOfRules(prompt: string, marker: "**" | "*" | "_" | "`"): string {
  return prompt
    .split("\n")
    .map((line) => {
      const rule = /^(\d+)\.\s+(.*)$/.exec(line);
      if (rule === null) return line;
      return `${rule[1]}. ${emphasizeFirstWord(rule[2] as string, marker)}`;
    })
    .join("\n");
}

/**
 * Normalize punctuation the way a model cleaning up its echo can: an em dash
 * becomes a hyphen, commas drop, straight double quotes become curly, and
 * straight apostrophes become curly.
 */
export function normalizePunctuation(text: string): string {
  return text
    .replaceAll("—", "-")
    .replaceAll(",", "")
    .replace(/"([^"\n]*)"/g, "“$1”")
    .replaceAll("'", "’");
}
