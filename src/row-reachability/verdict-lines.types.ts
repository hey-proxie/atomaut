/** A declared path held by unmerged branches: the refs that hold it and their open PRs. */
export type HeldRegion = { path: string; refs: string[]; openPrs?: string[]; };

/** A declared path held by unmerged branches, with the refs that hold it. */
export type HeldPath = { path: string; refs: string[]; };

/** A subject the row names that is on unmerged branches and not on `main`: its name, and the refs it is on. */
export type SubjectMissing = { name: string; refs: string[]; };

/** What the checks examined for a row: the counts of paths, symbols, prose paths and refs, and the Region's state. */
export type Examined = { paths: number; symbols: number; prose?: number; refs?: number; region?: number | null; declaredNoCommit?: boolean; };

/** Whether the row declared that it has no files. */
export type NoCommitDeclaration = { declaredNoCommit?: boolean; };

/** The exit code a verdict carries, and the lines it prints. */
export type Verdict = { code: number; lines: string[]; };

/** The obstructions a row carries: whether it has the `blocked` label, the subjects not on `main`, and the held regions. */
export type ObstructionOptions = {
  blockedLabel?: boolean;
  subjectsMissing: SubjectMissing[];
  heldRegions: HeldPath[];
};
