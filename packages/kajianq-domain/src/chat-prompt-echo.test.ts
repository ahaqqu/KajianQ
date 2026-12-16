import { describe, expect, it } from "vite-plus/test";
import { chatSystemPrompt, chatSystemPrompts } from "./chat-prompts";
import { echoesSystemPrompt } from "./chat-prompt-echo";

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

  it("does not read a legitimate refusal or an ordinary answer as an echo", () => {
    expect(
      echoesSystemPrompt(
        "Mohon maaf, kami tidak menemukan dalil yang memadai untuk pertanyaan ini.",
        PROMPTS,
      ),
    ).toBe(false);
    expect(echoesSystemPrompt("Allah Mahahidup dalam [QS. 2:255].", PROMPTS)).toBe(false);
  });
});
