import type { CommandRead, ErrorLine, GhRun } from "./index.types.ts";

/** Reads one git fact: the output of a git command, or the fallback when git fails. */
export type GitFactRead = (commandArguments: string[], fallback: string) => string;

/** Answers whether the repository has a label, by its name and, when given, the repository. */
export type LabelExists = (name: string, repository?: string) => boolean;

/** The seams of a create and its send: the runner, the git reader, the output, the owner, the label reader, and whether it arms. */
export type SendDependencies = {
  run?: GhRun;
  git?: CommandRead;
  err?: ErrorLine;
  owner?: () => string | null;
  labelExists?: LabelExists;
  arm?: boolean;
};

/** The arm steps of a create: the seams that run and print, whether it arms, and the tree's reads. */
export type ArmStepsInput = {
  run: GhRun;
  err: ErrorLine;
  arm: boolean;
  branch: () => string | null;
  fact: GitFactRead;
  head: () => string;
};

/** The branch a create is made from: read once, and null for a detached checkout. */
export type BranchRead = () => string | null;

/** The branch value a create read, or null when the checkout has none. */
export type BranchReadState = { value: string | null };

/** The head a ready create is reported at: the short commit it was opened at. */
export type CiPendingInput = { head: string };
