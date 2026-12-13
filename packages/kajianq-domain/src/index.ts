/**
 * kajianq-domain — the KajianQ domain pack on top of the DARS engine.
 *
 * All Islamic-domain logic lives here (and in `apps/`), never in the engine
 * packages. This pack supplies the domain inputs the engine treats as opaque:
 * retrieval metadata filters, prompt templates (parameterized by language),
 * and the domain vocabulary of CONTEXT.md.
 *
 * This file defines nothing and publishes the pack's public surface, one
 * `./surface-*` module per area — Quran, hadith, benchmarks, chat, and the scoped
 * reads. Inside this barrel and its surfaces, `export *` appears only here, where
 * the unit is a whole reviewed surface: each surface re-exports its members by
 * name against the modules that own them, so a name never reaches the public API
 * without a line that reviews it. A member belongs to exactly one area, so the
 * review point for the public API is the surface file, not this one: a new export
 * joins its area.
 */
export * from "./surface-quran";
export * from "./surface-hadith";
export * from "./surface-bench";
export * from "./surface-chat";
export * from "./surface-scoped-reads";
export * from "./surface-kitab";
