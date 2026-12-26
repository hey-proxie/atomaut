import type { Git } from "../../worktree-ready/index.types.ts";

/** A stacked run's repository as the steps run in it: its git, its folder, and the blocker's worker's push to it. */
export type StackSide = Readonly<{ git: Git; cwd: string; moveBlocker: (file: string, text: string) => unknown }>;

/** A command, run for what it answers (`read`) or only for whether it succeeds (`run`), or a push of the blocker's worker. */
export type Step = readonly ["read" | "run", ...string[]] | readonly ["blocker", string, string];
