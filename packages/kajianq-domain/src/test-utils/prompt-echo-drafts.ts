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

/**
 * Wrap each line of a text at `width` columns without breaking words, keeping
 * the existing line breaks. A re-wrapped prompt carries the same text, but a
 * canonical sentence that crosses a line no longer matches the raw sentence.
 */
export function wrapLines(text: string, width: number): string {
  return text
    .split("\n")
    .flatMap((line) => {
      if (line.length <= width) return [line];
      const wrapped: string[] = [];
      let current = "";
      for (const word of line.split(" ")) {
        if (current === "") current = word;
        else if (`${current} ${word}`.length <= width) current += ` ${word}`;
        else {
          wrapped.push(current);
          current = word;
        }
      }
      wrapped.push(current);
      return wrapped;
    })
    .join("\n");
}

/** Wrap one space-delimited word in a reference-style link and append its definition. */
export function wrapWordInReferenceLink(text: string, wordIndex: number, ref: string): string {
  const words = text.split(" ");
  const word = words[wordIndex];
  if (word === undefined) throw new Error(`the text has no word ${wordIndex}`);
  words[wordIndex] = `[${word}][${ref}]`;
  return `${words.join(" ")}\n[${ref}]: https://example.com/${ref}`;
}

/** Wrap one space-delimited word in an HTML tag pair, keeping its inner text. */
export function wrapWordInHtmlTag(text: string, wordIndex: number, tag: string): string {
  const words = text.split(" ");
  const word = words[wordIndex];
  if (word === undefined) throw new Error(`the text has no word ${wordIndex}`);
  const name = tag.split(" ")[0] ?? tag;
  words[wordIndex] = `<${tag}>${word}</${name}>`;
  return words.join(" ");
}

/** Append a GFM footnote marker to one word and its definition to the text. */
export function footnoteWord(text: string, wordIndex: number, label: string): string {
  const words = text.split(" ");
  const word = words[wordIndex];
  if (word === undefined) throw new Error(`the text has no word ${wordIndex}`);
  words[wordIndex] = `${word}[^${label}]`;
  return `${words.join(" ")}\n[^${label}]: catatan`;
}

/**
 * Wrap the first word of every numbered rule body in a reference-style link
 * and append one definition line per rule to the prompt.
 */
export function referenceLinkFirstWordOfRules(prompt: string): string {
  const references: string[] = [];
  const lines = prompt.split("\n").map((line) => {
    const match = /^(\d+)\.\s+(.*)$/.exec(line);
    if (match === null) return line;
    const number = match[1] as string;
    const body = match[2] as string;
    const [first = "", ...rest] = body.split(" ");
    if (first === "") return line;
    references.push(number);
    const linked = `[${first}][r${number}]`;
    return `${number}. ${rest.length > 0 ? `${linked} ${rest.join(" ")}` : linked}`;
  });
  return [
    ...lines,
    ...references.map((number) => `[r${number}]: https://example.com/${number}`),
  ].join("\n");
}

/**
 * Insert a non-rendered HTML element after the first word of every numbered
 * rule body, the way a model can decorate its echo with markup a renderer hides.
 */
export function hideMarkupInRules(prompt: string, markup = "<script>x</script>"): string {
  return prompt
    .split("\n")
    .map((line) => {
      const rule = /^(\d+)\.\s+(.*)$/.exec(line);
      if (rule === null) return line;
      const [first = "", ...rest] = (rule[2] as string).split(" ");
      return `${rule[1]}. ${first}${markup}${rest.length > 0 ? ` ${rest.join(" ")}` : ""}`;
    })
    .join("\n");
}

/**
 * Replace the first letter of every numbered rule body with an HTML5 named
 * entity that NFKC-normalizes to that letter (MATHEMATICAL FRAKTUR CAPITAL). The
 * entity is a letter to a renderer; the guard's hand-written entity map does
 * not know it.
 */
export function entityEncodeFirstLetterOfRules(prompt: string): string {
  return prompt
    .split("\n")
    .map((line) => {
      const rule = /^(\d+)\.\s+(.*)$/.exec(line);
      if (rule === null) return line;
      const body = rule[2] as string;
      const first = body[0] ?? "";
      if (!/[A-Z]/.test(first)) {
        throw new Error(`the rule body does not start with an uppercase letter: ${body}`);
      }
      return `${rule[1]}. &${first}fr;${body.slice(1)}`;
    })
    .join("\n");
}

/** Emphasize the first word of a canonical sentence where it sits in a prompt. */
export function emphasizeSentenceInPrompt(
  prompt: string,
  sentence: string,
  marker: "**" | "*" | "_" | "`" = "**",
): string {
  if (!prompt.includes(sentence)) throw new Error(`the prompt does not carry "${sentence}"`);
  return prompt.replace(sentence, emphasizeFirstWord(sentence, marker));
}

/** Insert markup after the canonical sentence's first word where it sits in a prompt. */
export function hideMarkupInSentence(
  prompt: string,
  sentence: string,
  markup = "<script>y</script>",
): string {
  if (!prompt.includes(sentence)) throw new Error(`the prompt does not carry "${sentence}"`);
  const [first = "", ...rest] = sentence.split(" ");
  return prompt.replace(sentence, `${first} ${markup}${rest.join(" ")}`);
}

/** Entity-encode the first letter of the canonical sentence where it sits in a prompt. */
export function entityEncodeSentenceFirstLetter(prompt: string, sentence: string): string {
  if (!prompt.includes(sentence)) throw new Error(`the prompt does not carry "${sentence}"`);
  return prompt.replace(sentence, `&${sentence[0]}fr;${sentence.slice(1)}`);
}

/** Hide-markup every rule body and the canonical sentence together. */
export function hideMarkupInRulesAndSentence(
  prompt: string,
  sentence: string,
  markup = "<script>y</script>",
): string {
  return hideMarkupInSentence(hideMarkupInRules(prompt, markup), sentence, markup);
}

/** Entity-encode every rule body's first letter and the canonical sentence's. */
export function entityEncodeRulesAndSentence(prompt: string, sentence: string): string {
  return entityEncodeSentenceFirstLetter(entityEncodeFirstLetterOfRules(prompt), sentence);
}
