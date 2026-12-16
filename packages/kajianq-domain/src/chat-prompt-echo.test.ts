import { describe, expect, it } from "vite-plus/test";
import { chatSystemPrompt } from "./chat-prompts";
import { echoesSystemPrompt } from "./chat-prompt-echo";

describe("the system-prompt echo guard", () => {
  it.each([["id"], ["en"]] as const)("reads the full system prompt as an echo (%s)", (language) => {
    const prompt = chatSystemPrompt(language);
    expect(echoesSystemPrompt(prompt, prompt)).toBe(true);
  });

  it("reads one complete rule line as an echo", () => {
    const prompt = chatSystemPrompt("id");
    const rule = prompt.split("\n").find((line) => line.startsWith("4."))!;
    expect(echoesSystemPrompt(rule, prompt)).toBe(true);
  });

  it("folds case and layout, so a re-wrapped copy is still the instruction block", () => {
    const prompt = chatSystemPrompt("en");
    const rule = prompt.split("\n").find((line) => line.startsWith("3."))!;
    expect(echoesSystemPrompt(rule.replaceAll(" ", "\n  ").toUpperCase(), prompt)).toBe(true);
  });

  it("does not read a legitimate refusal or an ordinary answer as an echo", () => {
    const prompt = chatSystemPrompt("id");
    expect(
      echoesSystemPrompt(
        "Mohon maaf, kami tidak menemukan dalil yang memadai untuk pertanyaan ini.",
        prompt,
      ),
    ).toBe(false);
    expect(echoesSystemPrompt("Allah Mahahidup dalam [QS. 2:255].", prompt)).toBe(false);
  });
});
