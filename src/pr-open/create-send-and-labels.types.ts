import type { attachFollowUps } from "../gh-ledger/retry-queue.ts";
import type { CommandRead, ErrorLine, GhRun } from "./index.types.ts";

/** A queue entry a held create is kept as: its directory, its id, and the epoch second the queue resets at. */
export type QueuedEntry = { dir: string; id: string; resetAt: number };

/** A queue entry as the attach step names it: its directory and its id. */
export type QueuedRef = { dir: string; id: string };

/** The id and reset of a held entry, as the line that reports it names them. */
export type HeldEntryLabel = { id: string; resetAt: number };

/** Reads one git fact: the output of a git command, or the fallback when git fails. */
export type GitFactRead = (commandArguments: string[], fallback: string) => string;

/** Answers whether the repository has a label, by its name and, when given, the repository. */
export type LabelExists = (name: string, repository?: string) => boolean;

/** Reads the queue entry the wrapper left for a held call, if there is one. */
export type QueuedEntryRead = () => QueuedEntry | null;

/** The seams of a create and its send: the runner, the git reader, the output, the owner, the label reader, the hold's reader and attacher, and whether it arms. */
export type SendDependencies = {
  run?: GhRun;
  git?: CommandRead;
  err?: ErrorLine;
  owner?: () => string | null;
  labelExists?: LabelExists;
  queued?: QueuedEntryRead;
  attach?: typeof attachFollowUps;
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

/** The seams of a refused create: its mode and arguments, the throw, the tree's reads, and the seams the hold's steps ask. */
export type SendFailureDependencies = {
  mode: string;
  rest: string[];
  error: unknown;
  fact: GitFactRead;
  head: () => string;
  branch: () => string | null;
  owner: () => string | null;
  labelExists?: LabelExists;
  queued: QueuedEntryRead;
  attach: typeof attachFollowUps;
  arm: boolean;
  err: ErrorLine;
};

/** The queue hold's seams: the create's mode and arguments, the hold's seams, and the tree's reads. */
export type HeldInQueueDependencies = {
  mode: string;
  rest: string[];
  arm: boolean;
  branch: () => string | null;
  owner: () => string | null;
  labelExists?: LabelExists;
  queued: QueuedEntryRead;
  attach: typeof attachFollowUps;
  fact: GitFactRead;
  head: () => string;
  err: ErrorLine;
};

/** A landed create whose following step failed: the branch, head, the step's arguments, the error's message, and the printer. */
export type LandedFailureInput = { mode: string; branch: string; head: string; step: string[]; message: string; err: ErrorLine };

/** A landed create's failed step, as the line reports it: the mode, branch, head, the step's arguments and the error's message. */
export type LandedThenFailedInput = { mode: string; branch: string; head: string; step: string[]; message: string };

/** The line a held create is reported with: its mode, branch, head, the entry it was held as, the attach result, and whether it arms. */
export type HeldLineInput = { mode: string; branch: string; head: string; entry: HeldEntryLabel | null; attached: string | null; arm: boolean };

/** The label steps after a create: the owner, the label reader and the branch. */
export type LabelStepsInput = { owner: string | null; labelExists?: LabelExists; branch: string | null };

/** The label a create's owner is given, and the seams that make it when the repository lacks it. */
export type LabelWarnInput = { run: GhRun; err: ErrorLine; owner: string | null; labelExists?: LabelExists; rest: string[] };

/** The seams of a label made for a create: its runner and reader, and the repository it is made in. */
export type EnsureLabelSeams = { run: GhRun; labelExists?: LabelExists; repo?: string | null };

/** The owner a label is made for, and the reader that says whether the repository has it. */
export type LabelOwnerInput = { owner: string | null; labelExists?: LabelExists };

/** The owner and the branch a label is made after a create for. */
export type LabelAfterCreateInput = { owner: string | null; branch?: string | null };

/** The seams of a label made after a create: the runner, the printer, the owner, the label reader and the branch. */
export type LabelCreatedInput = { run: GhRun; err: ErrorLine; owner: string | null; labelExists?: LabelExists; branch: string | null };

/** The input of the line a refused send is printed with: the mode, the branch, the head and the message. */
export type SendFailureLineInput = { mode: string; branch: string; head: string; message: string };

/** The branch a create is made from: read once, and null for a detached checkout. */
export type BranchRead = () => string | null;

/** The branch value a create read, or null when the checkout has none. */
export type BranchReadState = { value: string | null };

/** The head a ready create is reported at: the short commit it was opened at. */
export type CiPendingInput = { head: string };

/** An error that may carry the exit status of the command that threw it. */
export type ExitStatusError = { status?: number };

/** The entry and the attach function the follow-up steps of a held create are attached with. */
export type AttachStepsInput = { entry: QueuedRef | null; attach: typeof attachFollowUps };

/** A step that may throw and is run once. */
export type Attempt = () => void;

/** Answers the number a failed attempt exits with, given the error it threw. */
export type OnThrow = (error: unknown) => number;
