import { describe, expect, it } from "vite-plus/test";
import * as kitabPass from "../../packages/kajianq-domain/scripts/kitab-pass.mjs";
import {
  kitabArchiveObjectKey,
  parseKitabArgs,
  requireSnapshot,
  resolveKitabSummarizer,
} from "../../packages/kajianq-domain/scripts/kitab-pass.mjs";

/**
 * The rules an operator's own memory must not be trusted for: a paid kitab pass
 * starts only behind a verified snapshot, and a pass that would attach a
 * machine translation is refused by name rather than ignored (ADR-0073).
 */

describe("ingest:kitab snapshot gate", () => {
  it("refuses to run without a snapshot label", () => {
    expect(() => requireSnapshot("")).toThrow(/verified pre-ingest snapshot is required/u);
  });

  it("refuses a label the snapshot CLI does not verify, naming it", () => {
    const seen = [];
    expect(() =>
      requireSnapshot("pre-ingest-unverified", (label) => {
        seen.push(label);
        return { status: 1 };
      }),
    ).toThrow(/"pre-ingest-unverified" is not verified/u);
    expect(seen).toEqual(["pre-ingest-unverified"]);
  });

  it("lets a verified label through", () => {
    const result = requireSnapshot("pre-ingest-20260101t0000z", () => ({ status: 0 }));
    expect(result).toBeUndefined();
  });
});

describe("ingest:kitab arguments", () => {
  it("reads a free report of a named work", () => {
    expect(parseKitabArgs(["--work", "ihya", "--source", "/staged/ihya.txt", "--check"])).toEqual({
      source: "/staged/ihya.txt",
      workId: "ihya",
      snapshot: "",
      noSummaries: false,
      mode: "check",
    });
  });

  it("accepts --no-summaries and leaves it off by default", () => {
    expect(parseKitabArgs(["--source", "x"]).noSummaries).toBe(false);
    expect(parseKitabArgs(["--source", "x", "--no-summaries"]).noSummaries).toBe(true);
  });

  it("defaults to the tracer title and the paid mode, which the snapshot gate stops", () => {
    const parsed = parseKitabArgs(["--source", "/staged/al-umm"]);
    expect(parsed.workId).toBe("al-umm");
    expect(parsed.mode).toBe("paid");
    expect(() => requireSnapshot(parsed.snapshot)).toThrow(/verified pre-ingest snapshot/u);
  });

  it("refuses --translations by name: the corpus holds no machine translation", () => {
    expect(() => parseKitabArgs(["--source", "x", "--translations", "teks.json"])).toThrow(
      /ADR-0073/u,
    );
  });

  it("has no translation loader left to call", () => {
    expect("loadTranslations" in kitabPass).toBe(false);
  });

  it("refuses a flag it does not own instead of ignoring it", () => {
    expect(() => parseKitabArgs(["--source", "x", "--snapshott", "label"])).toThrow(
      /unknown flag "--snapshott"/u,
    );
  });

  it("requires a source and one mode, and a value for every value flag", () => {
    expect(() => parseKitabArgs([])).toThrow(/--source <path> is required/u);
    expect(() => parseKitabArgs(["--source", "x", "--check", "--estimate"])).toThrow(
      /separate modes/u,
    );
    expect(() => parseKitabArgs(["--source"])).toThrow(/--source needs a value/u);
  });

  it("never resolves the summarizer role when summaries are off", () => {
    let calls = 0;
    const throwingProvider = {
      generate() {
        throw new Error("summarizer provider must not be invoked");
      },
    };
    const result = resolveKitabSummarizer({
      config: {},
      env: {},
      retrySchedule: [],
      noSummaries: true,
      resolveRole: () => {
        calls += 1;
        return { provider: throwingProvider, missingKeys: [] };
      },
    });
    expect(result).toBeNull();
    expect(calls).toBe(0);
  });

  it("runs without a summarizer key when summaries are off", () => {
    const result = resolveKitabSummarizer({
      config: {},
      env: {},
      retrySchedule: [],
      noSummaries: true,
      resolveRole: () => ({
        provider: {
          generate() {
            throw new Error("summarizer provider must not be invoked");
          },
        },
        missingKeys: ["SUMMARIZER_API_KEY"],
      }),
    });
    expect(result).toBeNull();
  });

  it("still refuses a missing summarizer key when summaries are on", () => {
    expect(() =>
      resolveKitabSummarizer({
        config: {},
        env: {},
        retrySchedule: [],
        noSummaries: false,
        resolveRole: () => ({
          provider: {
            generate() {
              throw new Error("summarizer provider must not be invoked");
            },
          },
          missingKeys: ["SUMMARIZER_API_KEY"],
        }),
      }),
    ).toThrow(/no API key for the summarizer role: SUMMARIZER_API_KEY/u);
  });

  it("returns the summarizer provider when summaries are on and the key exists", () => {
    const provider = { generate: () => null };
    expect(
      resolveKitabSummarizer({
        config: {},
        env: {},
        retrySchedule: [],
        noSummaries: false,
        resolveRole: () => ({ provider, missingKeys: [] }),
      }),
    ).toBe(provider);
  });

  it("archives one object per transcription fingerprint", () => {
    expect(kitabArchiveObjectKey("kitab/openiti/al-umm", "abc123")).toBe(
      "kitab/openiti/al-umm/abc123/transcription.md",
    );
  });
});
