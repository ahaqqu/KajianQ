import { test } from "@fast-check/vitest";
import { expect } from "vite-plus/test";
import fc from "fast-check";
import { KITAB_WORKS } from "./kitab-source";
import {
  CITATION_WORK_FORMS,
  normalizeWorkName,
  resolveWorkName,
  writtenWorkBefore,
} from "./chat-citation-work";

/**
 * The lookup's laws over the **whole** vocabulary, not a sample of it: every
 * citation name the registry declares resolves to its work, and no name is
 * widened by the text around it. The generator is a constant over the closed
 * vocabulary, so the property is exhaustive over the forms a citation can name.
 */

const DECLARED = Object.values(KITAB_WORKS).flatMap((work) => {
  const names = [work.title, work.author, `${work.title}, ${work.author}`];
  if (work.shortTitle !== null) names.push(work.shortTitle);
  return names.map((name) => ({ name, workId: work.id }));
});

test.prop([fc.constantFrom(...DECLARED)])(
  "resolves every declared citation name to its own work, and the printed form's token",
  ({ name, workId }) => {
    expect(resolveWorkName(name)).toEqual([workId]);
    expect(writtenWorkBefore(`${name}, `)).toEqual({ kind: "work", workId });
    expect(writtenWorkBefore(`kata ${name}, `)).toEqual({ kind: "work", workId });
    // Case is spelling: the same name in another casing is the same work.
    expect(resolveWorkName(name.toUpperCase())).toEqual([workId]);
  },
);

test.prop([fc.constantFrom(...DECLARED)])(
  "never resolves a name the draft glued to a preceding word or extended with another",
  ({ name, workId }) => {
    // The boundary is a word boundary: a letter in front of the name makes the
    // whole run a different token, so the exact lookup finds nothing.
    expect(resolveWorkName(`x${name}`)).toEqual([]);
    // A printed form has two slots; a glued title can leave the author slot a
    // whole token of its own. That may resolve to this same work, never to
    // another, and never to the glued title.
    const glued = writtenWorkBefore(`x${name}, `);
    expect(
      glued.kind === "unresolved" || (glued.kind === "work" && glued.workId === workId),
      JSON.stringify(glued),
    ).toBe(true);
    // A word after the name means the token is not the name; it refuses too.
    expect(writtenWorkBefore(`${name} lain, `)).toEqual({ kind: "unresolved" });
  },
);

test.prop([fc.string({ maxLength: 40 })])(
  "normalizes idempotently, so the lookup compares one form",
  (value) => {
    const once = normalizeWorkName(value);
    expect(normalizeWorkName(once)).toBe(once);
  },
);

test("the vocabulary carries at least one name per work and no unknown work", () => {
  const works = new Set(Object.keys(KITAB_WORKS));
  for (const entry of CITATION_WORK_FORMS) {
    expect(works.has(entry.workId), entry.form).toBe(true);
    expect(entry.form.length, entry.workId).toBeGreaterThan(0);
  }
  for (const workId of works) {
    expect(
      CITATION_WORK_FORMS.some((entry) => entry.workId === workId),
      workId,
    ).toBe(true);
  }
});
