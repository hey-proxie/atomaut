/**
 * A LEAF THAT IMPORTS NOTHING, because `machinery-flag.ts` reads it and `prune-worktrees.ts`, which re-exports it, reaches ticket mode (HEY-80).
 *
 * @module
 */

/**
 * #1167: the flag that holds a removable tree while an OPEN PR of its branch, or of its session's label, exists. Shipped OFF: with it off the prune is
 * exactly what it was. `prune-worktrees.ts` reads it in its CLI (`openPrHoldOn`), and `pruneWorktrees` takes the answer as a dep.
 */
export const OPEN_PR_HOLD_FLAG = "prune.holdOpenPr";
