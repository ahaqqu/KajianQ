import {
  addressesInsideLabel,
  addressesNamedBy,
  declaresAddressList,
  resolveNamedSurahAddress,
} from "./chat-citation-addresses";
import { citationSpansIn, normalizeCitationLabel } from "./chat-citation-normalize";
import { canonicalizeCitationSpelling } from "./chat-citation-spelling";
import { isKitabAddress, resolveWorkPrefix, writtenWorkBefore } from "./chat-citation-work";
import type { KitabWorkId } from "./kitab-source";

/**
 * **Which retrieved labels ground one citation-shaped span** — the single
 * implementation of the gate's rule, returned rather than decided so every
 * consumer of "grounded" reads the same answer.
 *
 * The gate's two directions, the reviewer pre-gate's passage selection and the
 * user-visible citations frame all call this. A third consumer cannot be written
 * by accident: the rule has one owner, and its result is the accepted label(s)
 * rather than a boolean — the frame needs the label to find the display row, and
 * the eval's frame path matches on exactly those labels.
 *
 * `candidate` is a normalized span (the grammar scan's output); `known` is the
 * retrieved set's normalized labels, built by `knownCitationLabels` — it carries
 * a label's embedded address, and leaves out an address more than one retrieved
 * work claims. `writtenBefore` is the draft's own text before the span, read by
 * the work lookup; every caller that decides grounding passes the text its
 * draft wrote there, so a kitab span is never decided by its address alone. An
 * address-rule test may pass the empty string, which reads as "no work written"
 * — never as "skip the work read".
 *
 * **A kitab citation also names a work.** When the span is a kitab address, the
 * work token ending at the address decides:
 *
 * - one work — the address grounds only to a retrieved label of that work. The
 *   address alone grounds when that work is the one claimant; an address two
 *   works print grounds to the named work's own printed label, so the draft's
 *   attribution resolves the ambiguity instead of being refused for it.
 * - no work — a bare address keeps the ambiguity rule below (one claimant
 *   grounds, more than one refuses).
 * - several works, an unresolved label-shaped token, or two works named in the
 *   printed form's two slots — refuse. A token resolving to nothing is never
 *   treated as bare: that would ground by elimination.
 *
 * The retrieval side cannot be widened by a written work: a work with no
 * retrieved label carrying the address grounds nothing, so a fabricated address
 * still refuses, and a work the retrieval does not carry cannot be invented into
 * existence.
 *
 * **The address-only rule** runs three checks in the gate's order:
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
 * A Quran address whose surah is written by name is compared as the numeric
 * label the reviewed surah-name table maps it to (`QS. Al-Baqarah:286` →
 * `QS. 2:286`), for a single address and for every address a named range
 * declares. The comparison still requires the numeric label to be retrieved, so
 * an unknown name or an unretrieved address refuses; the reviewer records the
 * mapping on the trace. A span that exactly equals a retrieved label grounds as
 * written and applies no mapping; the record reads the comparison result below,
 * so it lists only a comparison the gate actually made.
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
  writtenBefore: string,
): readonly string[] | null {
  if (isKitabAddress(candidate)) {
    const written = writtenWorkBefore(writtenBefore);
    if (written.kind !== "none") {
      if (written.kind !== "work") return null;
      return workGrounding(candidate, known, written.workId);
    }
  }
  return compareAddress(candidate, known).grounded;
}

/**
 * The address rule's one result for a span: the labels the gate grounds it to
 * (`grounded`), and the named-surah comparison the gate applied (`resolved`).
 * `resolved` is the mapped address list only when the span's comparison form
 * changed under the surah-name table and the gate compared under it; it is
 * `null` for an as-written grounding, an already-numeric address, or a name the
 * table cannot resolve. The reviewer's resolution record reads this same result,
 * so it never reports a mapping the gate did not apply.
 */
type AddressComparison = {
  readonly grounded: readonly string[] | null;
  readonly resolved: readonly string[] | null;
};

function compareAddress(candidate: string, known: ReadonlySet<string>): AddressComparison {
  // The span is a retrieved label as written: ground it there and apply no
  // mapping, so the trace records no named-surah comparison for this span.
  if (known.has(candidate)) return { grounded: [candidate], resolved: null };
  // A declared list the grammar could not enumerate is unverifiable: refuse
  // outright, before the branch below can mistake it for a single address.
  const declared = addressesNamedBy(candidate);
  if (declared === null) return { grounded: null, resolved: null };
  // ADR-0049: every address the citation's own grammar declares it names must be
  // present — a declared list of ONE exactly like a list of two. The branch is
  // keyed to the grammar's DECLARATION (`declaresAddressList`), read from the
  // grammar's own structure, never to the shape of the addresses it named — the
  // declaration is the one owner of that fact. A grammar that declares no list
  // has no address list to decide address by address: it names the label itself
  // whole and keeps the extension rule below.
  const written = declared.map(canonicalizeCitationSpelling);
  const compared = written.map((address) => resolveNamedSurahAddress(address) ?? address);
  const resolved = compared.some((label, index) => label !== written[index]) ? compared : null;
  if (declaresAddressList(candidate)) {
    // A declared list that enumerated nothing is unverifiable too: refuse it
    // rather than grounding a citation on an empty set.
    if (compared.length === 0) return { grounded: null, resolved };
    return {
      grounded: compared.every((address) => known.has(address)) ? compared : null,
      resolved,
    };
  }
  // The extension rule matches the retrieved label as written, so it applies no
  // named-surah comparison: the extension returns the labels it found, never a
  // resolution. It can match more than one known label (a shortened label and the
  // same label carrying the grade), so all matches come back: this function's
  // result is then exactly the labels the gate records as grounded for that span.
  const extended = [...known].filter((label) => candidate.startsWith(`${label} `));
  return { grounded: extended.length > 0 ? extended : null, resolved: null };
}

/** One drafted citation label whose named-surah address the gate compares under numeric corpus labels. */
export type CitationResolution = {
  /** The drafted label, in the scan's normalized form. */
  readonly written: string;
  /** The numeric corpus labels the gate compares that label as, in declared order. */
  readonly labels: readonly string[];
};

/**
 * Each distinct named-surah citation label in a draft and the corpus labels the
 * gate compares it as, at its first appearance in citation order; a label
 * repeated in the draft is one record, matching the gate's one grounded entry
 * per distinct label. The scan, the declared address list, the name resolution
 * and the retrieved-label set are the gate's own, so the record cannot disagree
 * with the decision it explains: a label that exactly equals a retrieved label
 * grounds as written and applies no mapping (and is not listed), a label whose
 * surah name resolves to no surah maps to nothing and is not listed, and a
 * mapping the gate compared and refused on is listed.
 */
export function citationResolutionsIn(
  answer: string,
  known: ReadonlySet<string>,
): CitationResolution[] {
  const resolutions: CitationResolution[] = [];
  const recorded = new Set<string>();
  for (const span of citationSpansIn(answer)) {
    if (recorded.has(span.label)) continue;
    recorded.add(span.label);
    const resolved = compareAddress(span.label, known).resolved;
    if (resolved === null) continue;
    resolutions.push({ written: span.label, labels: resolved });
  }
  return resolutions;
}

/** The known label that carries `address` for `workId`, and the works claiming it. */
type WorkClaims = {
  /** Normalized address → every work whose known printed label carries it. */
  readonly worksByAddress: ReadonlyMap<string, ReadonlySet<KitabWorkId>>;
  /** Work + address → a known label of that work carrying that address. */
  readonly labelByWorkAddress: ReadonlyMap<string, string>;
};

function workAddressKey(workId: KitabWorkId, address: string): string {
  return `${workId}\u0000${address}`;
}

/**
 * The work each known printed label names, read from the label's own prefix by
 * the same lookup that reads a draft's token — never a second notion of the
 * work. A prefix the registry does not carry contributes no claim: the gate can
 * attribute an address to a work only when it can name that work.
 */
function claimsOf(known: ReadonlySet<string>): WorkClaims {
  const worksByAddress = new Map<string, Set<KitabWorkId>>();
  const labelByWorkAddress = new Map<string, string>();
  for (const label of known) {
    for (const { address, prefix } of addressesInsideLabel(label)) {
      const workId = resolveWorkPrefix(prefix);
      if (workId === null) continue;
      const knownAddress = normalizeCitationLabel(address);
      if (knownAddress === "") continue;
      const works = worksByAddress.get(knownAddress) ?? new Set<KitabWorkId>();
      works.add(workId);
      worksByAddress.set(knownAddress, works);
      const key = workAddressKey(workId, knownAddress);
      if (!labelByWorkAddress.has(key)) labelByWorkAddress.set(key, label);
    }
  }
  return { worksByAddress, labelByWorkAddress };
}

/**
 * Ground `address` to `workId`: when the address itself is known, the work must
 * be the one that claims it; when it is not known because two works print it,
 * the work's own printed label is the accepted form. A work whose label the
 * retrieval does not carry grounds nothing.
 */
function workGrounding(
  address: string,
  known: ReadonlySet<string>,
  workId: KitabWorkId,
): readonly string[] | null {
  const claims = claimsOf(known);
  if (known.has(address)) {
    return claims.worksByAddress.get(address)?.has(workId) === true ? [address] : null;
  }
  const label = claims.labelByWorkAddress.get(workAddressKey(workId, address));
  return label === undefined ? null : [label];
}
