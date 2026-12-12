import type { CitationGrammar } from "./harness-types";

/**
 * The engine's grammar contract, enforced at its own entry.
 *
 * `CitationGrammar.addressesNamedBy` is what lets the scorer compare a required
 * citation and the answer's evidence as the **sets of addresses they name**
 * rather than as strings — without it a question requiring `QS. 2:255` and an
 * answer citing the grounded range `QS. 2:255-256` scores 0 on the frame path
 * while the same evidence through the trace's `grounded` list scores 1.
 *
 * A type alone cannot hold that line, because the production injector is
 * JavaScript: `packages/eval/scripts/staging-harness.mjs` builds the grammar as
 * an object literal, so deleting one property there compiles, passes every
 * test, and silently restores the defect. The engine therefore refuses to score
 * with a grammar that cannot answer what a label names — loudly, at the
 * comparison that asks it, instead of falling back to a comparison the injected
 * grammar never agreed to.
 *
 * A grammar with no list-valued citation form declares that honestly as
 * `(label) => [label]` (see {@link CitationGrammar.addressesNamedBy}), so the
 * injector is always obliged to say what a label names.
 */

/** The ways an injected grammar can fail its declarations: a member is absent, or
 * one returns a state the contract does not allow. */
export type CitationGrammarErrorKind =
  | "citation_grammar_missing_naming"
  | "citation_grammar_invalid_naming"
  | "citation_grammar_invalid_normalization";

/** Thrown when an injected grammar breaks a declaration of its own: it cannot say
 * what a label names, or it does not answer a label with a normalized string. */
export class CitationGrammarError extends Error {
  readonly kind: CitationGrammarErrorKind;
  constructor(msg: string, kind: CitationGrammarErrorKind = "citation_grammar_missing_naming") {
    super(msg);
    this.name = "CitationGrammarError";
    this.kind = kind;
  }
}

/**
 * Pass a grammar through if it carries the naming declaration, or throw a
 * {@link CitationGrammarError} naming the missing member. The declaration must
 * be a function; what it returns is validated per call by
 * {@link declaredAddresses}, because the answer is a function of the label and
 * cannot be observed without one.
 *
 * The grammar is returned unchanged, never copied: an implementation may be a
 * class instance whose members live on its prototype and whose `addressesNamedBy`
 * reads its own state.
 */
export function requireCitationGrammar(grammar: CitationGrammar): CitationGrammar {
  if (typeof grammar.addressesNamedBy !== "function") {
    throw new CitationGrammarError(
      "injected citation grammar has no `addressesNamedBy`: the scorer cannot tell " +
        "which addresses a label names, so a grounded range would silently score 0. " +
        "A grammar with no list-valued citation form must declare `(label) => [label]`.",
    );
  }
  return grammar;
}

/**
 * The addresses one `addressesNamedBy` answer declares, or a
 * {@link CitationGrammarError} naming the label and what came back instead. The
 * accepted states are the contract's: `null` for a declared list the grammar
 * cannot enumerate, or an array whose every element is a string address (`[]`
 * when the label names none). Called at the engine's one comparison that asks a
 * label, so every grammar-consuming entry is covered and a non-string element
 * cannot reach `normalizeLabel` as a bare `TypeError`.
 */
export function declaredAddresses(label: string, returned: unknown): readonly string[] | null {
  if (returned === null) return null;
  if (Array.isArray(returned)) {
    const offending = returned.findIndex((address) => typeof address !== "string");
    if (offending === -1) return returned;
    throw new CitationGrammarError(
      `injected citation grammar's \`addressesNamedBy\` returned an array whose element ` +
        `${offending} is ${describeReturn(returned[offending])} for \`${label}\`: every element ` +
        "must be a string address, so a list it cannot enumerate must be `null`.",
      "citation_grammar_invalid_naming",
    );
  }
  throw new CitationGrammarError(
    `injected citation grammar's \`addressesNamedBy\` returned ${describeReturn(returned)} ` +
      `for \`${label}\`: it must return every address the label names as a \`string[]\` ` +
      "(`[]` when it names none), or `null` when a declared list cannot be enumerated. " +
      "A missing `return` answers `undefined`; a bare string is the label, not its list.",
    "citation_grammar_invalid_naming",
  );
}

/** The rejected value, in the words that tell the injector which slip it made.
 * Only a rejected value reaches this, so no accepted state is described here. */
function describeReturn(value: unknown): string {
  if (value === undefined) return "`undefined`";
  if (value === null) return "`null`";
  if (typeof value === "string") return "a bare string";
  return `a value of type ${typeof value}`;
}

/**
 * The comparison form of one label, from the injected grammar, or a
 * {@link CitationGrammarError} naming the label and what came back instead.
 *
 * The engine keys a `Set` on this form — the comparison of a required citation
 * against the answer's evidence — so a value that is not a string makes `has()`
 * answer true for every requirement, which is why the declared return is checked
 * here at the engine's one read of the member rather than trusted. The production
 * injectors are `.mjs` composition roots, where a declared type holds nothing.
 *
 * An empty string is a string and is returned as-is; the comparison gives it its
 * meaning (see `comparedAddressesOf`), because "names nothing" is a fact about the
 * label, not a contract violation.
 *
 * The member is called through the grammar, so a class instance keeps its `this`.
 */
export function normalizedLabel(grammar: CitationGrammar, label: string): string {
  const returned: unknown = grammar.normalizeLabel(label);
  if (typeof returned === "string") return returned;
  throw new CitationGrammarError(
    `injected citation grammar's \`normalizeLabel\` returned ${describeReturn(returned)} ` +
      `for \`${label}\`: it must return the label's normalized form as a string. ` +
      "The engine keys its citation comparison on this value, so anything else makes every " +
      "label compare equal to every other. A missing `return` answers `undefined`.",
    "citation_grammar_invalid_normalization",
  );
}

/**
 * {@link requireCitationGrammar} for the optional seam: `undefined` passes
 * through as the documented no-grammar degradation, and an injected grammar is
 * checked for the naming declaration. The grammar is returned unchanged.
 */
export function guardCitationGrammar(
  grammar: CitationGrammar | undefined,
): CitationGrammar | undefined {
  return grammar === undefined ? undefined : requireCitationGrammar(grammar);
}

/** The comparison-form addresses one label names through the injected grammar;
 * `null` is "names nothing" — either the declaration was `null` (declared, and
 * unenumerable) or every declared address normalized to the empty form. With no
 * grammar the label itself is the one address. The declaration is validated by
 * `declaredAddresses` and the normalized form by `normalizedLabel` — the engine's
 * one call of each member — so every caller is covered, and both members are
 * called as methods so a class-instance grammar keeps its state.
 *
 * An empty form is dropped rather than kept as an address: a grammar that reduces a
 * label to no characters is saying that label names nothing, and keeping it would
 * make every such label one shared `Set` key — the match fabrication the typed guard
 * exists to stop, by the other route. */
export function comparedAddressesOf(
  label: string,
  grammar?: CitationGrammar,
): readonly string[] | null {
  if (grammar === undefined) return [label];
  const declared = declaredAddresses(label, grammar.addressesNamedBy(label));
  if (declared === null) return null;
  const addresses = (declared.length > 0 ? declared : [label])
    .map((address) => normalizedLabel(grammar, address))
    .filter((address) => address !== "");
  return addresses.length > 0 ? addresses : null;
}
