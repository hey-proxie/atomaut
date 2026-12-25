import type { FixDependencies } from "./shell-command/shell-command-fix.types.ts";
import type { CommandCheck, ShellContext, ShellDependencies } from "./shell-command/shell-command.types.ts";

/** The clock a fix reads the time from. */
export type Clock = () => Date;

/** What a check reads and fixes on this machine. */
export type CheckIo = Readonly<{
  shell: ShellDependencies;
  context: ShellContext;
  fix: FixDependencies;
  /** Asks the person; true to go on, false to stop, null when there is nobody to ask. */
  confirm: () => boolean | null | Promise<boolean | null>;
}>;

/** What a run found and did. `before` is the row as the shell showed it, `after` the row once the fix was tried (the same row when nothing was fixed). */
export type CheckOutcome = Readonly<{
  before: CommandCheck;
  after: CommandCheck;
  /** One line for each change made. */
  fixed: string[];
  /** Why the fix stopped, or null. */
  refused: string | null;
  /** The person was asked and said no. */
  declined: boolean;
  /** `--ask` was given and there was nobody to ask, so the fix went ahead without asking. */
  unasked: boolean;
}>;

/** How a check runs: whether to replace what is not the installed tool, and whether to ask the person first. */
export type CheckOptions = Readonly<{ fix: boolean; ask: boolean }>;

/** What a fix has done so far: the row after it, the changes made and why it stopped. */
export type FixProgress = Pick<CheckOutcome, "after" | "fixed" | "refused">;
