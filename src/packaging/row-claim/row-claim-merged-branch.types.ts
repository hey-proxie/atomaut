/** The probe the merged-branch tests run over: a clone with four local branches, its helpers and its worktrees. */
export interface Probe { clone: string; dir: string; run: (command: string, commandArguments: string[]) => string; git: (...commandArguments: string[]) => string; heldTrees: string[] }

/** The test body that runs on one fresh probe. */
export type ProbeBody = (probe: Probe) => void;

/** A claim that went ahead, and the tip it replaced when the name already held a branch. */
export type ReplacedTipClaim = { replacedTip?: string };
