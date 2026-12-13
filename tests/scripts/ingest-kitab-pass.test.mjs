import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import {
  kitabArchiveObjectKey,
  loadTranslations,
  requireSnapshot,
} from "../../packages/kajianq-domain/scripts/kitab-pass.mjs";

/**
 * The two rules an operator's own memory must not be trusted for: a paid kitab
 * pass starts only behind a verified snapshot, and the translation map carries
 * text or nothing — an empty string is not a translation.
 */

const dir = mkdtempSync(join(tmpdir(), "kitab-pass-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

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

describe("ingest:kitab translation map", () => {
  it("is empty when no file is given", () => {
    expect(loadTranslations("").size).toBe(0);
  });

  it("takes translated text and drops everything that is not text", () => {
    const path = join(dir, "translations.json");
    writeFileSync(
      path,
      JSON.stringify({
        "kitab/al-umm/v1/s0001:0": "Teks terjemahan.",
        "kitab/al-umm/v1/s0001:1": "   ",
        "kitab/al-umm/v1/s0001:2": 42,
      }),
      "utf8",
    );
    const map = loadTranslations(path);
    expect([...map.keys()]).toEqual(["kitab/al-umm/v1/s0001:0"]);
    expect(map.get("kitab/al-umm/v1/s0001:0")).toBe("Teks terjemahan.");
  });

  it("archives one object per transcription fingerprint", () => {
    expect(kitabArchiveObjectKey("kitab/openiti/al-umm", "abc123")).toBe(
      "kitab/openiti/al-umm/abc123/transcription.md",
    );
  });
});
