import { addressesNamedBy, declaresAddressList } from "./chat-citation-addresses";
import type { WorkClaims } from "./chat-citation-labels";
import { canonicalizeCitationSpelling } from "./chat-citation-spelling";
import type { CitedWork } from "./chat-citation-work";

/**
 * The gate's grounding rule: which retrieved labels ground one citation-shaped
 * span, and the draft-side half that decides a kitab address two works print.
 *
 * Split from `chat-citation-validator` for the file-size cap, on the same terms
 * as the rest of the citation family: internal to the domain pack, its public
 * surface re-exported through `chat-citation-validator`. The caller supplies the
 * retrieved set's known labels and, when it holds the draft, the span's own
 * work attribution; the rule returns the accepted comparison-form labels and
 * their carriers rather than a boolean, so every consumer reads one decision.
 */

/**
 * The draft's own attribution of one citation span, read beside the retrieved
 * claims: the work text immediately before the address (`cited`), and the works
 * that claim each address (`workClaims`).
 *
 * A caller that omits it keeps the set-level rule; a caller holding the draft
 * passes it so the kitab attribution rule can run. The frame and the gate both
 * pass it, from the same two reads, so they cannot decide an attributed address
 * differently.
 */
export interface CitationAttribution {
  readonly cited: CitedWork;
  readonly workClaims: WorkClaims;
}

/**
 * **Which retrieved labels ground one citation-shaped span** — the single
 * implementation of the gate's rule, returned rather than decided so every
 * consumer of "grounded" reads the same answer.
 *
 * The gate's two directions and the user-visible citations frame
 * (`deriveCitationsFrame`) all call this. A third consumer cannot be written by
 * accident: the rule has one owner, and its result is the accepted label(s)
 * rather than a boolean — the frame needs the label to find the display row, and
 * the eval's frame path matches on exactly those labels.
 *
 * `candidate` is a normalized span (the grammar scan's output); `known` is the
 * retrieved set's normalized labels, built by {@link knownCitationLabels} — it
 * carries a label's embedded address, and leaves out an address more than one
 * retrieved work claims. All three rules run in the gate's order:
 *
 * 1. the span **is** a retrieved label (the ordinary case, and the address a
 *    single printed label embeds);
 * 2. the span **names addresses of its own** — a grammar that declares a list,
 *    the Quran range, of any width — and every one of them is retrieved —
 *    strict-whole, the interior included (ADR-0049);
 * 3. the span **extends** a retrieved label with a grade the chunk did not
 *    carry (`HR. Bukhari no. 573 (Sahih)`), which is the answer's provenance,
 *    not a second address.
 *
 * **A kitab address is decided by the draft's own attribution first.** When
 * `attribution` is given and the candidate is a kitab address a retrieved label
 * carries, the work text the draft writes before it decides: a work that claims
 * the address grounds it **to that work only** (rule 1's label is the address,
 * and `groundingCarriersFor` names that work's printed labels); a work no
 * retrieved label claims, an unrecognisable work form, or a named work that
 * contradicts the claimant refuses. A draft that names no work falls through to
 * the set-level rule above, where an address two retrieved works claim still
 * refuses.
 *
 * The attribution branch runs **before** the known-label check on purpose: an
 * address one retrieved work carries is known, but a draft that attributes it to
 * a different work must still refuse, and a fall-through would ground it.
 * Quran and hadith spans are never in `workClaims`, so their labels and verdicts
 * are untouched.
 *
 * **A declared list of ONE is a list too, and the branch reads the declaration
 * itself.** Rule 2 decides a declared list of any width: a range whose endpoints
 * are equal (`QS. 1:1–1`) names exactly the address its two endpoints spell, so
 * it grounds exactly when that address is retrieved. A length test cannot see
 * such a list at all — it reads as the ordinary case rule 1 already covers.
 *
 * That branch is taken **exactly when the grammar declares an address list**
 * (`declaresAddressList`), read from the grammar's own structure rather than
 * inferred from the shape of what the declaration named; the reason lives once on
 * that declaration, the one owner of the mechanism, so this site points there
 * rather than keeping a copy that can drift. A plain span's own address is the
 * list of one its grammar declares, so it grounds on that address and on nothing
 * else; a grammar that declares no list has no per-address reading to take and
 * keeps the extension rule whole. A range of one the surah cannot hold
 * (`QS. 2:0-0`, `QS. 2:999–999`) stays unenumerable and refuses above, like any
 * other list that cannot be verified.
 *
 * The list rule runs **before** the extension rule, and a declared list that is
 * not fully retrieved returns `null` rather than falling through: a spaced range
 * (`QS. 2:255 - 256`) *does* extend the retrieved head with a space, so the
 * extension rule alone would ground it on the head. A grammar that declares no
 * list (the hadith number) keeps the extension rule as its only reading.
 *
 * A declared list the grammar **cannot enumerate** refuses too, and that refusal
 * is read from a distinct state rather than guessed from the list's length:
 * `addressesNamedBy` returns `null` for it, never a one-element list — the shape
 * a single-address declaration has. Without that state the spaced spelling is
 * weaker than its glued twin at exactly the address ADR-0049 names as the
 * refusal case.
 *
 * No rule here can ground a label the retrieved set does not carry. `null`
 * means nothing retrieved grounds the span; every returned label is in `known`
 * by construction, so a caller can look each one up directly.
 */
export function groundingLabelsFor(
  candidate: string,
  known: ReadonlySet<string>,
  attribution?: CitationAttribution,
): readonly string[] | null {
  return groundingEvidenceFor(candidate, known, attribution)?.map((entry) => entry.label) ?? null;
}

/**
 * The kitab attribution rule: a claimed kitab address is decided by the work the
 * draft writes before it, never by the set's ambiguity count alone.
 *
 * A named work grounds the address only when it is one of the address's
 * claimants — the claim list the label side built. A work that claims no such
 * address, an unrecognisable work-shaped form, and a named work the address does
 * not belong to all refuse: the draft's own words contradict the evidence, and a
 * fall-through would deliver the wrong attribution. No name at all is the state
 * the set already decides (`known`), which for a bare address one label carries
 * is a ground and for an address two works print is a refusal.
 */
function attributableLabelsFor(
  candidate: string,
  known: ReadonlySet<string>,
  claims: ReadonlyMap<string, readonly string[]>,
  cited: CitedWork,
): readonly string[] | null {
  if (cited.kind === "unrecognised") return null;
  if (cited.kind === "named") return claims.has(cited.work) ? [candidate] : null;
  return known.has(candidate) ? [candidate] : null;
}

/** One grounded span and the retrieved labels its passage is resolved through. */
export interface GroundingEvidence {
  /** The comparison-form label the span grounds (what the trace records). */
  readonly label: string;
  /** The retrieved label(s) to look the passage up by — the label itself, or the
   * named work's printed labels when the draft attributed an ambiguous address. */
  readonly carriers: readonly string[];
}

/**
 * The full grounding decision for one span: the accepted comparison-form label(s)
 * **and** the retrieved labels that carry them.
 *
 * This is {@link groundingLabelsFor}'s rule with its second half exposed, so a
 * consumer that must resolve a grounded span to the passage behind it — the
 * citations frame and the reviewer pre-gate — reads the same decision rather
 * than re-deriving which work an attributed address belongs to. A span that
 * grounds on its own label carries itself; a kitab address the draft attributes
 * to a named claimant carries that work's printed labels, so the frame backs the
 * work the answer named and never the other claimant.
 */
export function groundingEvidenceFor(
  candidate: string,
  known: ReadonlySet<string>,
  attribution?: CitationAttribution,
): readonly GroundingEvidence[] | null {
  const labels = groundingDecisionFor(candidate, known, attribution);
  if (labels === null) return null;
  const named = attribution?.cited.kind === "named" ? attribution.cited.work : null;
  return labels.map((label) => {
    if (named === null || known.has(label)) return { label, carriers: [label] };
    const carrying = attribution?.workClaims.get(label)?.get(named);
    return {
      label,
      carriers: carrying !== undefined && carrying.length > 0 ? carrying : [label],
    };
  });
}

/** The accepted labels alone — the gate's rule, returned rather than decided. */
function groundingDecisionFor(
  candidate: string,
  known: ReadonlySet<string>,
  attribution?: CitationAttribution,
): readonly string[] | null {
  if (attribution !== undefined) {
    const claimed = attribution.workClaims.get(candidate);
    if (claimed !== undefined) {
      return attributableLabelsFor(candidate, known, claimed, attribution.cited);
    }
  }
  if (known.has(candidate)) return [candidate];
  // A declared list the grammar could not enumerate is unverifiable: refuse
  // outright, before the branch below can mistake it for a single address.
  const declared = addressesNamedBy(candidate);
  if (declared === null) return null;
  // ADR-0049: every address the citation's own grammar declares it names must be
  // present — a declared list of ONE exactly like a list of two. The branch is
  // keyed to the grammar's DECLARATION (`declaresAddressList`), read from the
  // grammar's own structure, never to the shape of the addresses it named — the
  // declaration is the one owner of that fact. A grammar that declares no list
  // has no address list to decide address by address: it names the label itself
  // whole and keeps the extension rule below.
  const named = declared.map(canonicalizeCitationSpelling);
  if (declaresAddressList(candidate)) {
    // A declared list that enumerated nothing is unverifiable too: refuse it
    // rather than grounding a citation on an empty set.
    if (named.length === 0) return null;
    return named.every((address) => known.has(address)) ? named : null;
  }
  // The extension rule can match more than one known label (a shortened label
  // and the same label carrying the grade), so all matches come back: this
  // function's result is then exactly the labels the gate records as grounded
  // for that span.
  const extended = [...known].filter((label) => candidate.startsWith(`${label} `));
  if (extended.length > 0) return extended;
  return null;
}
