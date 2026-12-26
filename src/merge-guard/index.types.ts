/** One check run on a head, as the code host reports it: its workflow id when it has one, its name, status and conclusion. */
export type CheckRun = { id?: number; name: string; status: string; conclusion: string | null; };

/** The head commit a pull request points at, the only fact the head-tip and checks rules read from it. */
export type PullHead = { headRefOid: string; };

/** The verdict the merge guard gave: its exit code and the reasons it refused. */
export type GuardVerdict = { code: number; reasons: string[]; };

/** A `gh` runner: it takes the arguments of one `gh` call and returns its standard output. */
export type GhRunner = (arguments_: string[]) => string;

/** A check run as the lookup reads it: the run's name, status and conclusion, and when it completed. */
export type LookedUpCheckRun = { name: string; status: string; conclusion: string | null; completedAt: string | null; };
