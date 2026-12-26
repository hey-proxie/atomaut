/** The file as it reads at the common base, on main, and on the branch. */
export type ThreeCopies = { base: string; main: string; branch: string; };

/** The result of a three-way merge: the merged text, and the hunks that could not be applied cleanly. */
export type MergeResult = { merged: string; conflicts: number; };

/** What a rescue was asked to do: the branch, the file, and whether to write the merged copy. */
export type RescueRequest = { from: string; file: string; apply: boolean; };

/** The inputs of the verdict: the conflict count and the override reason from the environment, if any. */
export type VerdictInput = { conflicts: number; reason: string | undefined; };

/** Whether a rescue may be applied, and the sentence that says why. */
export type Verdict = { apply: boolean; why: string; };

/** The error `git merge-file` throws: its exit status, and the merge it printed before exiting. */
export type MergeFileFailure = { status?: number; stdout: string; };
