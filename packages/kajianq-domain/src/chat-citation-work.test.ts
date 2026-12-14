import { describe, expect, it } from "vite-plus/test";
import { KITAB_WORKS } from "./kitab-source";
import {
  CITATION_WORK_FORMS,
  normalizeWorkName,
  resolveWorkName,
  resolveWorkPrefix,
  writtenWorkBefore,
  type CitationWorkForm,
} from "./chat-citation-work";

/**
 * The work lookup a kitab citation's attribution goes through. The subject is
 * the **closed vocabulary** `KITAB_WORKS` declares: a name either is one of a
 * work's citation names or it resolves to nothing. No test here spells a name
 * the registry does not carry and expects a guess, and every positive name is
 * derived from the registry entry rather than typed beside it.
 */

const ALL_FORMS = Object.values(KITAB_WORKS).flatMap((work) => {
  const forms = [work.title, work.author, `${work.title}, ${work.author}`];
  if (work.shortTitle !== null) forms.push(work.shortTitle);
  return forms.map((form) => ({ form, workId: work.id }));
});

describe("the work vocabulary", () => {
  it("resolves every citation name the registry declares to exactly its work", () => {
    expect(CITATION_WORK_FORMS.length).toBeGreaterThanOrEqual(ALL_FORMS.length);
    for (const { form, workId } of ALL_FORMS) {
      expect(resolveWorkName(form), `${workId}: ${form}`).toEqual([workId]);
    }
  });

  it("folds the spellings a draft writes, and only spelling", () => {
    expect(normalizeWorkName("  IMAM   SYAFI’I ")).toBe("imam syafi'i");
    expect(resolveWorkName("imam syafi’i")).toEqual(["al-umm"]);
    expect(resolveWorkName("AL-UMM")).toEqual(["al-umm"]);
    expect(resolveWorkName("Ihya Ulumuddin,  Imam al-Ghazali")).toEqual(["ihya"]);
    // A name the registry does not carry is not a near-miss: it resolves to
    // nothing, never to the work whose title shares a word with it.
    expect(resolveWorkName("Ghazali")).toEqual([]);
    expect(resolveWorkName("Umm")).toEqual([]);
    expect(resolveWorkName("Ihya Ulumuddin al-Ghazali")).toEqual([]);
  });

  it("resolves a printed label's own prefix, or none", () => {
    expect(resolveWorkPrefix("Al-Umm, Imam Syafi'i, ")).toBe("al-umm");
    expect(resolveWorkPrefix("Al-Umm, ")).toBe("al-umm");
    expect(resolveWorkPrefix("Ihya, ")).toBe("ihya");
    expect(resolveWorkPrefix("al-umm, imam syafi’i, ")).toBe("al-umm");
    expect(resolveWorkPrefix("Al-Mudawwana al-Kubra, ")).toBeNull();
    expect(resolveWorkPrefix("الأم, ")).toBeNull();
  });
});

describe("the token immediately before an address", () => {
  it("resolves the printed form's slots and the shortened citation forms", () => {
    const cases: readonly [string, string][] = [
      ["Al-Umm, Imam Syafi'i, ", "al-umm"],
      ["Menurut Al-Umm, Imam Syafi'i, ", "al-umm"],
      ["Al-Umm, ", "al-umm"],
      ["Imam Sahnun, ", "mudawwana"],
      ["Al-Mudawwana [Imam Sahnun, ", "mudawwana"],
      ["Ihya, ", "ihya"],
      ["Ihya Ulumuddin, ", "ihya"],
      ["Sunan al-Darimi, ", "darimi"],
      ["Menurut Al-Mudawwana ", "mudawwana"],
    ];
    for (const [before, workId] of cases) {
      expect(writtenWorkBefore(before), before).toEqual({ kind: "work", workId });
    }
  });

  it("keeps a bare address bare — the existing ambiguity rule decides it", () => {
    for (const before of ["", "; ", "dan ", "Hal. 313, ", "…; Jilid 1, Hal. 313, "]) {
      expect(writtenWorkBefore(before), before).toEqual({ kind: "none" });
    }
    // A work named earlier in the same list is not the token before this address.
    expect(writtenWorkBefore("[Ihya, Jilid 1, Hal. 313; ")).toEqual({ kind: "none" });
  });

  it("refuses a label-shaped token the registry does not carry", () => {
    for (const before of [
      "Al-Mudawwana al-Kubra, ",
      "الأم, ",
      "kitab yang tidak diketahui, ",
      "XAl-Umm, ",
      "Al-Umm lain, ",
    ]) {
      expect(writtenWorkBefore(before), before).toEqual({ kind: "unresolved" });
    }
  });

  it("names a conflict when a title in front of the author belongs to another work", () => {
    expect(writtenWorkBefore("Al-Umm, Imam Sahnun, ")).toEqual({
      kind: "conflict",
      workId: "mudawwana",
      otherWorkId: "al-umm",
    });
    expect(writtenWorkBefore("Al-Mudawwana [Imam Syafi’i, ")).toEqual({
      kind: "conflict",
      workId: "al-umm",
      otherWorkId: "mudawwana",
    });
    // The same work in both slots is the printed form, not a conflict.
    expect(writtenWorkBefore("Al-Umm, Imam Syafi'i, ")).toEqual({
      kind: "work",
      workId: "al-umm",
    });
  });

  it("reads through formatting the citation scan also drops", () => {
    expect(writtenWorkBefore("**Al-Umm**, Imam Syafi'i, ")).toEqual({
      kind: "work",
      workId: "al-umm",
    });
    expect(writtenWorkBefore("_Ihya_, ")).toEqual({ kind: "work", workId: "ihya" });
  });

  it("reads only the token that ends where the address begins", () => {
    // A work named earlier and then followed by prose is not the token before
    // this address; the work still resolves when the same prose precedes it and
    // the name ends the window.
    expect(writtenWorkBefore(`Al-Umm, ${"z".repeat(200)}`)).toEqual({ kind: "none" });
    expect(writtenWorkBefore(`${"z".repeat(200)} Al-Umm, `)).toEqual({
      kind: "work",
      workId: "al-umm",
    });
  });

  it("refuses more than one work when the vocabulary says a name is shared", () => {
    const shared: readonly CitationWorkForm[] = [
      { form: "shared title", workId: "al-umm", kind: "title" },
      { form: "shared title", workId: "mudawwana", kind: "title" },
    ];
    expect(resolveWorkName("Shared Title", shared)).toEqual(["al-umm", "mudawwana"]);
    expect(writtenWorkBefore("Shared Title, ", shared)).toEqual({
      kind: "ambiguous",
      workIds: ["al-umm", "mudawwana"],
    });
  });
});
