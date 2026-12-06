import fc from "fast-check";
import { test } from "@fast-check/vitest";
import { expect } from "vite-plus/test";
import type { Chunk } from "@app/rag-core";
import { validateCitations } from "./chat-citation-validator";
import { planCitationPregate, unattestedLabels } from "./chat-reviewer-pregate";

/**
 * The pre-gate's passage invariant, on generated drafts and contexts.
 *
 * The screen exists to attest that a citation is grounded in retrieved text, so
 * the passages it hands the vendor are the text the citation **stands on**: the
 * passage of every address a range declares, each carried with its address, and
 * never a grounded citation left with nothing to judge. The second law is the
 * equivalence — the citations the gate found ungrounded are exactly the ones the
 * plan cannot attest — and the third is the blank-text case that equivalence
 * excludes: a chunk grounds by label, but blank text is not evidence.
 *
 * The generated space is the shape the screen must judge: a citation written
 * plain, as a range over a contiguous window of retrieved addresses, as a
 * degenerate range (both endpoints equal), and with air around the joiner — over
 * contexts that do and do not hold every address, so both sides of each law are
 * exercised.
 */

/** The ayah numbers generated: one surah, so a range's tail is a verse of it. */
const AYAHS = [255, 256, 257] as const;

const ayah = fc.constantFrom(...AYAHS);

/** The retrieved context: a non-empty subset of the addresses, in any order. */
const retrievedAddresses = fc.uniqueArray(ayah, { minLength: 1, maxLength: AYAHS.length });

/**
 * A contiguous window of addresses and a citation spelling that names it. The
 * window is drawn first and the form built from its endpoints, so the expected
 * passages are computed from the same value rather than re-parsed out of the form.
 * A window of one is written as the plain span or as the degenerate range; a
 * wider window is always the range spelling, whose endpoints bound it.
 */
const citation = fc
  .tuple(ayah, ayah, fc.boolean(), fc.constantFrom("-", " - ", "—"))
  .map(([first, second, degenerate, joiner]) => {
    const low = Math.min(first, second);
    const high = Math.max(first, second);
    const addresses = Array.from({ length: high - low + 1 }, (_, step) => low + step);
    const text =
      addresses.length === 1 && !degenerate ? `QS. 2:${low}` : `QS. 2:${low}${joiner}${high}`;
    return { addresses, text };
  });

const chunkFor = (ayahNumber: number): Chunk => ({
  id: `c-QS. 2:${ayahNumber}`,
  text: `text of QS. 2:${ayahNumber}`,
  metadata: { citation: `QS. 2:${ayahNumber}` },
});

/** A passage whose trimmed text is empty: the chunk carries no evidence. */
const blankText = fc.constantFrom("", "   ", "\n", "\t ");

const draftFor = (form: string): string => `Dalilnya ${form} tentang hal ini.`;

test.prop([retrievedAddresses, citation])(
  "carries exactly the text of the addresses the citation declares, in address order",
  (retrieved, { addresses, text }) => {
    const chunks = retrieved.map(chunkFor);
    const plan = planCitationPregate({ draft: draftFor(text), chunks });
    const item = plan?.items[0];
    expect(item?.label).toBe(text);
    const grounded = addresses.every((ayahNumber) => retrieved.some((held) => held === ayahNumber));
    const expected = addresses.map((ayahNumber) => ({
      address: `QS. 2:${ayahNumber}`,
      text: `text of QS. 2:${ayahNumber}`,
    }));
    expect(item?.passages, text).toEqual(grounded ? expected : []);
  },
);

test.prop([retrievedAddresses, fc.array(citation, { minLength: 1, maxLength: 3 })])(
  "cannot attest exactly the citations the deterministic gate left ungrounded",
  (retrieved, citations) => {
    const chunks = retrieved.map(chunkFor);
    const draft = citations.map(({ text }) => draftFor(text)).join(" ");
    const { ungrounded } = validateCitations(draft, chunks);
    const unattested = unattestedLabels(planCitationPregate({ draft, chunks })?.items ?? []);
    expect([...unattested].sort()).toEqual([...ungrounded].sort());
  },
);

test.prop([retrievedAddresses, blankText, citation])(
  "attests nothing when every retrieved passage carries blank text",
  (retrieved, blank, { text }) => {
    const chunks = retrieved.map((ayahNumber) => ({ ...chunkFor(ayahNumber), text: blank }));
    const plan = planCitationPregate({ draft: draftFor(text), chunks });
    expect(plan?.items[0]?.passages, text).toEqual([]);
    expect(unattestedLabels(plan?.items ?? []), text).toEqual([text]);
  },
);
