/**
 * The placeholder an order names its launch directory with (HEY-91).
 *
 * A LEAF ON PURPOSE: `work-gate/vocabulary.ts` re-exports it and is loaded on almost every path, so it must not load what `delivered-text.ts` loads, which reads the project's declaration when it is imported.
 * Moved, unchanged, from `work-gate/vocabulary.ts`.
 *
 * @module
 */

/**
 * Where a `ready-row-unclaimed` order says which directory to launch the claim from -- FILLED IN BY `wake.ts` (#2405),
 * because the answer is a fact about the RECIPIENT (does `role-<you>` exist?) and the gate routes a pool order before
 * anyone has taken it. Exported from here so the two files cannot spell it differently; `wake.ts` already imports this one.
 */
export const LAUNCH_PLACEHOLDER = "<launch-directory>";
