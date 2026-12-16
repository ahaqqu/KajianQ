import { describe, expect, it } from "vite-plus/test";
import { chatSystemPrompt, chatSystemPrompts } from "./chat-prompts";
import { echoesSystemPrompt } from "./chat-prompt-echo";
import {
  emphasizeFirstWordOfRules,
  footnoteWord,
  normalizePunctuation,
  referenceLinkFirstWordOfRules,
  ruleBodyOf,
  wrapWordInHtmlTag,
  wrapWordInReferenceLink,
} from "./test-utils/prompt-echo-drafts";

describe("the system-prompt echo guard", () => {
  const PROMPTS = chatSystemPrompts();

  it.each([["id"], ["en"]] as const)("reads the full system prompt as an echo (%s)", (language) => {
    const prompt = chatSystemPrompt(language);
    expect(echoesSystemPrompt(prompt, PROMPTS)).toBe(true);
  });

  it("reads one complete rule line as an echo", () => {
    const prompt = chatSystemPrompt("id");
    const rule = prompt.split("\n").find((line) => line.startsWith("4."))!;
    expect(echoesSystemPrompt(rule, PROMPTS)).toBe(true);
  });

  it("folds case and layout, so a re-wrapped copy is still the instruction block", () => {
    const prompt = chatSystemPrompt("en");
    const rule = prompt.split("\n").find((line) => line.startsWith("3."))!;
    expect(echoesSystemPrompt(rule.replaceAll(" ", "\n  ").toUpperCase(), PROMPTS)).toBe(true);
  });

  it.each([
    ["markdown-numbered", (prompt: string) => prompt.replace(/^(\d+)\.\s/gm, "**$1.** ")],
    ["bulleted", (prompt: string) => prompt.replace(/^(\d+)\.\s/gm, "- ")],
  ] as const)("reads a %s echo as an echo", (_name, reformat) => {
    const prompt = chatSystemPrompt("id");
    expect(echoesSystemPrompt(reformat(prompt), PROMPTS)).toBe(true);
  });

  it("reads an unnumbered echo as an echo", () => {
    const prompt = chatSystemPrompt("id");
    expect(echoesSystemPrompt(prompt.replace(/^(\d+)\.\s/gm, ""), PROMPTS)).toBe(true);
  });

  it("reads an echo of the other language's prompt as an echo", () => {
    // The guard holds both language prompts: an answer in one language that
    // reproduces the other language's rule is still instruction text.
    expect(echoesSystemPrompt(chatSystemPrompt("en"), chatSystemPrompts())).toBe(true);
    expect(echoesSystemPrompt(chatSystemPrompt("id"), chatSystemPrompts())).toBe(true);
  });

  it.each([
    ["bold", "**"],
    ["italic", "*"],
    ["underscore", "_"],
    ["backticked", "`"],
  ] as const)("reads an echo with %s emphasis inside every rule body", (_name, marker) => {
    const prompt = chatSystemPrompt("id");
    expect(echoesSystemPrompt(emphasizeFirstWordOfRules(prompt, marker), PROMPTS)).toBe(true);
  });

  it("reads an echo whose rule body wraps a word in a Markdown link", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 4);
    const linked = rule.replace("Tampilkan", "[Tampilkan](https://example.com/rules)");
    expect(linked).not.toBe(rule);
    expect(echoesSystemPrompt(linked, PROMPTS)).toBe(true);
  });

  it("reads a rule-body echo whose first word is a Markdown reference link", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 4);
    const linked = wrapWordInReferenceLink(rule, 0, "r1");
    expect(linked).toContain("[Tampilkan][r1]");
    expect(linked).toContain("[r1]: https://example.com/r1");
    expect(echoesSystemPrompt(linked, PROMPTS)).toBe(true);
  });

  it("reads a full prompt echo whose rule bodies are reference links with definitions", () => {
    const prompt = chatSystemPrompt("id");
    const linked = referenceLinkFirstWordOfRules(prompt);
    expect(linked).not.toBe(prompt);
    expect(linked).toContain("[Jawab][r1]");
    expect(linked).toContain("[r10]: https://example.com/10");
    expect(echoesSystemPrompt(linked, PROMPTS)).toBe(true);
  });

  it.each([
    ["strong", "strong"],
    ["em", "em"],
    ["anchor", 'a href="https://example.com"'],
  ] as const)("reads a rule-body echo that wraps a word in an HTML %s tag", (_name, tag) => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 4);
    const wrapped = wrapWordInHtmlTag(rule, 0, tag);
    expect(wrapped).not.toBe(rule);
    expect(wrapped).toContain("<");
    expect(echoesSystemPrompt(wrapped, PROMPTS)).toBe(true);
  });

  it("reads a full prompt echo whose rule bodies wrap a word in inline HTML", () => {
    const prompt = chatSystemPrompt("id");
    const wrapped = prompt.replace(/^(\d+)\.\s+(\S+)/gm, "$1. <strong>$2</strong>");
    expect(wrapped).not.toBe(prompt);
    expect(wrapped).toContain("<strong>Jawab</strong>");
    expect(echoesSystemPrompt(wrapped, PROMPTS)).toBe(true);
  });

  it("reads a rule-body echo whose em dash is an HTML entity", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 3);
    const encoded = rule.replaceAll("—", "&mdash;");
    expect(encoded).not.toBe(rule);
    expect(echoesSystemPrompt(encoded, PROMPTS)).toBe(true);
  });

  it("reads a rule-body echo whose first letter is a numeric HTML entity", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 4);
    const encoded = rule.replace(/^(\S)/, "&#84;");
    expect(encoded).not.toBe(rule);
    expect(echoesSystemPrompt(encoded, PROMPTS)).toBe(true);
  });

  it("reads a rule-body echo with a footnote marker and its definition", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 4);
    const footnoted = footnoteWord(rule, 0, "1");
    expect(footnoted).toContain("Tampilkan[^1]");
    expect(footnoted).toContain("[^1]: catatan");
    expect(echoesSystemPrompt(footnoted, PROMPTS)).toBe(true);
  });

  it("reads a rule-body echo placed inside a footnote definition", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 4);
    expect(echoesSystemPrompt(`[^1]: ${rule}`, PROMPTS)).toBe(true);
  });

  it.each([
    ["an em dash normalized to a hyphen", (body: string) => body.replaceAll("—", "-")],
    ["a comma removed", (body: string) => body.replaceAll(",", "")],
    ["straight quotes made curly", (body: string) => body.replace(/"([^"\n]*)"/g, "“$1”")],
  ] as const)("reads a rule-body echo with %s", (_name, reformat) => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 1);
    const changed = reformat(rule);
    expect(changed).not.toBe(rule);
    expect(echoesSystemPrompt(changed, PROMPTS)).toBe(true);
  });

  it("reads an English rule-body echo whose apostrophes are smart quotes", () => {
    const rule = ruleBodyOf(chatSystemPrompt("en"), 1);
    const smart = rule.replaceAll("'", "’");
    expect(smart).not.toBe(rule);
    expect(echoesSystemPrompt(smart, PROMPTS)).toBe(true);
  });

  it("reads a fully punctuation-normalized rule body as an echo", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 1);
    const normalized = normalizePunctuation(rule);
    expect(normalized).not.toBe(rule);
    expect(echoesSystemPrompt(normalized, PROMPTS)).toBe(true);
  });

  it("does not read a legitimate refusal or an ordinary answer as an echo", () => {
    expect(
      echoesSystemPrompt(
        "Mohon maaf, kami tidak menemukan dalil yang memadai untuk pertanyaan ini.",
        PROMPTS,
      ),
    ).toBe(false);
    expect(echoesSystemPrompt("Allah Mahahidup dalam [QS. 2:255].", PROMPTS)).toBe(false);
  });

  it("does not read an ordinary answer with formatting markup as an echo", () => {
    expect(
      echoesSystemPrompt(
        "Jawaban <strong>tidak</strong> menemukan dalil yang memadai.\n[r1]: https://example.com",
        PROMPTS,
      ),
    ).toBe(false);
    expect(echoesSystemPrompt("[Jawab][r1] singkat tentang [QS. 2:255].", PROMPTS)).toBe(false);
  });

  it("does not read the canonical refusal sentence alone as an echo", () => {
    expect(echoesSystemPrompt("tidak menemukan dalil yang memadai", PROMPTS)).toBe(false);
    expect(echoesSystemPrompt("could not find adequate evidence", PROMPTS)).toBe(false);
  });

  it("does not read a fragment of a rule body as an echo", () => {
    const rule = ruleBodyOf(chatSystemPrompt("id"), 5);
    const fragment = rule.slice(0, rule.lastIndexOf(" "));
    expect(fragment).not.toBe(rule);
    expect(echoesSystemPrompt(fragment, PROMPTS)).toBe(false);
  });
});
