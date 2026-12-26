/** A base branch's tip as it was read: its commit and the date of that commit. */
export type BaseTipRead = { sha: string; date: string; };

/** A re-failed check: its name, and how many earlier runs of it failed at the same head. */
export type RefailedCheck = { name: string; earlier: number };

/** The options of `failingChecksOrder`: the required check names, the base tip and whether a re-fail is its own order. */
export type FailingChecksOptions = { required?: string[] | null; baseTip?: BaseTipRead | null; sameHeadRefail?: boolean };

/** What the `pr-checks-failing` order is built from: the owner, the pull request, its short head, the blocking checks, the base tip, whether it conflicts, the re-failed checks and the re-fail count. */
export type FailingChecksOrderBound = Readonly<{ session: string; pr: any; shortHead: string; blocking: any[]; baseTip: BaseTipRead | null; conflicting: boolean; refailed: RefailedCheck[]; refails: number; }>;

/** The inputs of `failingBoundOf`: the pull request, its required checks, the base tip and the re-fail switch. */
export type FailingBoundInput = { pr: any; required: string[] | null; baseTip: BaseTipRead | null; sameHeadRefail: boolean; };

/** The inputs of `isOrderableRed`: the pull request, its required checks, its head's checks and the blocking ones. */
export type OrderableRedInput = { pr: any; required: string[] | null; onHead: any[]; blocking: any[]; };

/** The inputs of `deadOwnerPrompt`: the pull request, its short head, the session that no longer exists, and whether it conflicts. */
export type DeadOwnerPromptInput = { pr: any; head8: string; session: string; conflicting: boolean; };

/** The inputs of `failingChecksPrompt`: the pull request, what the order is built from, and the clock. */
export type FailingPromptInput = { pr: any; head8: string; blocking: any[]; baseTip: BaseTipRead | null; conflicting: boolean; nowMs: number; refailed?: RefailedCheck[]; };

/** The checks that can hold a pull request, and the clock the run's age is measured against. */
export type RedChecksClock = { blocking: any[]; nowMs: number; };
