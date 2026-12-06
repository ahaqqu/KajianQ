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
 * grammar-consuming entry, instead of falling back to a comparison the injected
 * grammar never agreed to.
 *
 * A grammar with no list-valued citation form declares that honestly as
 * `(label) => [label]` (see {@link CitationGrammar.addressesNamedBy}), so the
 * injector is always obliged to say what a label names.
 */

/** The ways an injected grammar can fail its naming declaration: the member is
 * absent, or it returns a state the contract does not allow. */
export type CitationGrammarErrorKind =
  | "citation_grammar_missing_naming"
  | "citation_grammar_invalid_naming";

/** Thrown when an injected grammar cannot say what a label names. */
export class CitationGrammarError extends Error {
  readonly kind: CitationGrammarErrorKind;
  constructor(msg: string, kind: CitationGrammarErrorKind = "citation_grammar_missing_naming") {
    super(msg);
    this.name = "CitationGrammarError";
    this.kind = kind;
  }
}

/**
 * Pass a grammar through if the scorer can ask it what a label names, or throw
 * a {@link CitationGrammarError} naming the defect. Both halves of the
 * declaration are enforced: the member must be a function, and every call must
 * answer with the contract's tri-state — the addresses the label names, or
 * `null` for a declared list it cannot enumerate. A presence-only check would
 * let a JavaScript injector's `undefined` (a dropped `return`) or bare string
 * reach the comparison and raise a bare `TypeError` where the injector cannot
 * tell what it got wrong.
 *
 * The **returned** grammar is the guarded one and is what the caller must use:
 * the shape check lives on its `addressesNamedBy`, so a discarded return is an
 * unguarded grammar. Called at the top of the engine's grammar-consuming
 * entries, so no scoring path can reach a silent string-only comparison or an
 * untyped crash.
 */
export function requireCitationGrammar(grammar: CitationGrammar): CitationGrammar {
  const addressesNamedBy = grammar.addressesNamedBy;
  if (typeof addressesNamedBy !== "function") {
    throw new CitationGrammarError(
      "injected citation grammar has no `addressesNamedBy`: the scorer cannot tell " +
        "which addresses a label names, so a grounded range would silently score 0. " +
        "A grammar with no list-valued citation form must declare `(label) => [label]`.",
    );
  }
  return {
    ...grammar,
    addressesNamedBy: (label: string) => {
      const declared = addressesNamedBy.call(grammar, label);
      if (declared !== null && !Array.isArray(declared)) {
        throw new CitationGrammarError(
          `injected citation grammar's \`addressesNamedBy\` returned ${returnedShape(declared)} ` +
            `for \`${label}\`: it must return every address the label names as a \`string[]\` ` +
            "(`[]` when it names none), or `null` when a declared list cannot be enumerated. " +
            "A missing `return` answers `undefined`; a bare string is the label, not its list.",
          "citation_grammar_invalid_naming",
        );
      }
      return declared;
    },
  };
}

/** The returned state, in the words that tell the injector which slip it made. */
function returnedShape(value: unknown): string {
  if (typeof value === "undefined") return "undefined";
  if (typeof value === "string") return "a bare string";
  if (Array.isArray(value)) return "an array";
  return `a value of type ${typeof value}`;
}

/**
 * {@link requireCitationGrammar} for the optional seam: `undefined` passes
 * through as the documented no-grammar degradation, and an injected grammar is
 * guarded. The returned value is the guarded grammar, as with the required form.
 */
export function guardCitationGrammar(
  grammar: CitationGrammar | undefined,
): CitationGrammar | undefined {
  return grammar === undefined ? undefined : requireCitationGrammar(grammar);
}
