import type { FailingCheck } from "../../plugins/contracts/code-host.ts";

/** A run named by its repository and id, as its job address names it. */
export type RunNamed = Readonly<{ repository: string; runId: number }>;

/** A run to look at, with the addresses of the checks of it that were read. */
export type SeenRun = Readonly<{ repository: string; runId: number; addresses: readonly string[] }>;

/** Whether a failing check is one the board hides: its run was looked at and it holds no runner's job. */
export type IsHiddenCheck = (check: FailingCheck) => boolean;
