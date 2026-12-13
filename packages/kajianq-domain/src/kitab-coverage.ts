import type { KitabWork } from "./kitab-source";

/**
 * The citable-share floor every kitab title declares. A file below it is a gross
 * loss — a work the file carries only an eighth of cannot answer for the rest —
 * and is refused rather than cited. It is not a completeness guarantee: a file
 * that clears the floor still has its volumes checked one by one.
 */
export const KITAB_COVERAGE_FLOOR: NonNullable<KitabWork["coverage"]> = {
  minimumCitableShare: 0.5,
  unblockedBy: "a digitization whose page markers span the matn",
};
