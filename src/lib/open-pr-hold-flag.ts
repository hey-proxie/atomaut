/**
 * A LEAF THAT IMPORTS NOTHING, because `machinery-flag.ts` reads it and `prune-worktrees.ts` reaches ticket mode (HEY-80).
 *
 * #1167: the flag that holds a removable tree while an OPEN PR of its branch, or of its session's label, exists. Shipped OFF:
 * with it off the prune is exactly what it was. `main()` reads it (`openPrHoldOn`); `pruneWorktrees` takes it as a dep.
 *
 * @module
 */

export const OPEN_PR_HOLD_FLAG = "prune.holdOpenPr";
