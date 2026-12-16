// Candidate detectors for E3:
//   H1 ordered word-token match with extra/missing tolerance
//   H2 a near-complete renderer (full HTML5 entity table, hidden elements,
//      quote-aware tags, Markdown/LaTeX/emoji/image handling)
//   H3 markup classifier (Markdown-inclusive vs HTML-only)
// These are research prototypes, not production code.
import { readFileSync } from "node:fs";

const ENTITIES = JSON.parse(
  readFileSync(new URL("../data/html5-entities.json", import.meta.url), "utf8"),
);

export function ruleBodiesOf(prompt) {
  return prompt
    .split("\n")
    .filter((line) => /^\d+\.\s/.test(line))
    .map((line) => line.replace(/^\d+\.\s+/, ""));
}

// ---------------------------------------------------------------- H1
export function tokensOf(text) {
  return (
    text
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

/**
 * True when bodyTokens appear in order in draftTokens, with at most maxExtra
 * draft tokens skipped before the body completes and at most maxMissing body
 * tokens skipped.
 */
export function orderedMatch(draftTokens, bodyTokens, maxExtra, maxMissing) {
  const m = bodyTokens.length;
  const n = draftTokens.length;
  if (m === 0 || n < m - maxMissing) return false;
  const INF = maxExtra + 1;
  // dp[i][miss] = minimum extras used while matching the first i body tokens
  // against the prefix of the draft processed so far.
  let dp = Array.from({ length: m + 1 }, () => new Array(maxMissing + 1).fill(INF));
  dp[0][0] = 0;
  for (let j = 0; j < n; j += 1) {
    const token = draftTokens[j];
    const next = Array.from({ length: m + 1 }, () => new Array(maxMissing + 1).fill(INF));
    // The match may start here: leading draft text is not an extra, and up to
    // maxMissing leading body tokens may be skipped.
    for (let start = 0; start <= Math.min(maxMissing, m - 1); start += 1) {
      if (token === bodyTokens[start] && 0 < next[start + 1][start]) {
        next[start + 1][start] = 0;
      }
    }
    // Skip this draft token: one extra, counted only once a match has started.
    for (let i = 1; i <= m; i += 1) {
      for (let miss = 0; miss <= maxMissing; miss += 1) {
        const e = dp[i][miss];
        if (e + 1 <= maxExtra && e + 1 < next[i][miss]) next[i][miss] = e + 1;
      }
    }
    // Match the next body token, and allow skipping body tokens (missing) at
    // this position before/after the match.
    for (let i = 0; i <= m; i += 1) {
      for (let miss = 0; miss <= maxMissing; miss += 1) {
        const e = dp[i][miss];
        if (e > maxExtra) continue;
        if (i < m && token === bodyTokens[i] && e < next[i + 1][miss]) {
          next[i + 1][miss] = e;
        }
        if (i < m && miss < maxMissing && e < next[i + 1][miss + 1]) {
          next[i + 1][miss + 1] = e;
        }
      }
    }
    // Close over skipped body tokens (can happen after matching at this token).
    for (let i = 0; i < m; i += 1) {
      for (let miss = 0; miss < maxMissing; miss += 1) {
        const e = next[i][miss];
        if (e <= maxExtra && e < next[i + 1][miss + 1]) next[i + 1][miss + 1] = e;
      }
    }
    dp = next;
    // Body fully matched: trailing draft tokens do not matter.
    for (let miss = 0; miss <= maxMissing; miss += 1) {
      if (dp[m][miss] <= maxExtra) return true;
    }
  }
  return false;
}

export function h1Match(text, prompts, { maxExtra = 5, maxMissing = 2 } = {}) {
  const draft = tokensOf(text);
  for (const prompt of Object.values(prompts)) {
    for (const body of ruleBodiesOf(prompt)) {
      if (orderedMatch(draft, tokensOf(body), maxExtra, maxMissing)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- H2
function characterOf(codePoint) {
  if (!Number.isInteger(codePoint) || codePoint < 0 || codePoint > 0x10ffff) return "\uFFFD";
  if (codePoint === 0) return "\uFFFD";
  return String.fromCodePoint(codePoint);
}

/** Decode one pass of numeric + full-HTML5 named references (with/without ;). */
export function decodeHtml5Once(text) {
  return text.replace(
    /&(?:#x([0-9a-fA-F]+);?|#(\d+);?|([A-Za-z][A-Za-z0-9]+);?)/g,
    (match, hex, decimal, name) => {
      if (hex !== undefined) return characterOf(Number.parseInt(hex, 16));
      if (decimal !== undefined) return characterOf(Number.parseInt(decimal, 10));
      if (name === undefined) return match;
      const semicolon = match.endsWith(";");
      const withSemi = `${name};`;
      if (semicolon && Object.hasOwn(ENTITIES, withSemi)) return ENTITIES[withSemi];
      if (!semicolon && Object.hasOwn(ENTITIES, name)) return ENTITIES[name];
      // Longest legacy prefix without a semicolon, as HTML5 does (`&notit;`).
      for (let length = name.length; length >= 2; length -= 1) {
        const prefix = name.slice(0, length);
        const key = semicolon ? `${prefix};` : prefix;
        if (Object.hasOwn(ENTITIES, key)) {
          return ENTITIES[key] + name.slice(length) + (semicolon ? ";" : "");
        }
      }
      return match;
    },
  );
}

const HIDDEN_ELEMENT =
  /<(script|style|template|title|iframe|noembed|noframes|xmp|plaintext)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi;
const DECLARATION = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>/gi;

/** Remove tags with a quote-aware scan so a `>` inside an attribute cannot end one. */
function stripTagsQuoteAware(text) {
  let out = "";
  let index = 0;
  while (index < text.length) {
    const open = text.indexOf("<", index);
    if (open === -1) {
      out += text.slice(index);
      break;
    }
    out += text.slice(index, open);
    const next = text[open + 1];
    if (next === undefined || !/[A-Za-z/!?]/.test(next)) {
      out += "<";
      index = open + 1;
      continue;
    }
    let cursor = open + 1;
    let quote = null;
    while (cursor < text.length) {
      const char = text[cursor];
      if (quote !== null) {
        if (char === quote) quote = null;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else if (char === ">") {
        cursor += 1;
        break;
      }
      cursor += 1;
    }
    index = cursor;
  }
  return out;
}

const REFERENCE_DEFINITION = /^[ \t]{0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S/;
function stripReferenceDefinitions(text) {
  return text
    .split("\n")
    .filter((line) => !REFERENCE_DEFINITION.test(line))
    .join("\n");
}
function stripLinkDestinations(text) {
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
    if (depth === 0) from = at;
    else {
      out += text.slice(opening + 1);
      break;
    }
  }
  return out;
}

/** A near-complete renderer's visible text, folded to letters and digits. */
export function renderAndFold(text) {
  let out = text.normalize("NFKC");
  for (let pass = 0; pass < 4; pass += 1) {
    const before = out;
    out = decodeHtml5Once(out);
    out = out.replace(DECLARATION, "");
    out = out.replace(HIDDEN_ELEMENT, "");
    out = stripTagsQuoteAware(out);
    if (out === before) break;
  }
  out = stripReferenceDefinitions(out);
  out = out.replace(/\[\^[^\]\n]+\]/g, "");
  out = stripLinkDestinations(out);
  out = out.replace(/\[([^[\]\n]*)\]\[[^[\]\n]*\]/g, "$1");
  // LaTeX: keep the argument of a command that wraps visible text, drop the
  // control word itself.
  for (let pass = 0; pass < 3; pass += 1) {
    out = out.replace(/\\([A-Za-z]+)\{([^{}]*)\}/g, "$2");
    out = out.replace(/\\[A-Za-z]+/g, "");
  }
  // Markdown images render their alt text; emoji shortcodes are not text.
  out = out.replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, "$1");
  out = out.replace(/:[a-z0-9_+-]+:/g, "");
  // Format characters (zero-width, bidi controls) are not visible text.
  out = out.replace(/\p{Cf}/gu, "");
  return out
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export function h2Match(text, prompts) {
  const draft = renderAndFold(text);
  for (const prompt of Object.values(prompts)) {
    for (const body of ruleBodiesOf(prompt)) {
      const folded = renderAndFold(body);
      if (folded !== "" && draft.includes(folded)) return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------- H3
export const MARKUP_PATTERNS = {
  markdownBold: /\*\*/,
  markdownHeading: /(^|\n)#{1,6} /,
  markdownLink: /\]\(/,
  markdownReference: /\[[^\]\n]+\]\[[^\]\n]+\]/,
  backtick: /`/,
  htmlTag: /<\/?[A-Za-z][^>]*>/,
  htmlEntity: /&(?:[A-Za-z][A-Za-z0-9]+|#\d+|#x[0-9a-fA-F]+);/,
  htmlComment: /<!--/,
};

export function markupKind(text) {
  const markdown = [
    "markdownBold",
    "markdownHeading",
    "markdownLink",
    "markdownReference",
    "backtick",
  ].some((key) => MARKUP_PATTERNS[key].test(text));
  const html = ["htmlTag", "htmlEntity", "htmlComment"].some((key) =>
    MARKUP_PATTERNS[key].test(text),
  );
  return { markdown, html, any: markdown || html };
}
