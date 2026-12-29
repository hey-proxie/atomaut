// @ts-check

import type { FailingCheck, PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { FixReads } from "../main-red/fix-owners.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ForeignRedsRead } from "./pool-foreign-checks.types.ts";

/** A held check as the watch reads it: the ticket a `Blocked-by:` line or its refusal names as its owner, or null, and, when the log was read, its last error lines (A11-428), else null. */
export type HeldRead = Readonly<{ owner: string | null; lines: readonly string[] | null }>;

/** What the held checks read: the owner of each outside check, and the error lines of those no ticket owns, when the board files fixes. */
export type HeldOwners = Readonly<{ owners: Record<string, string | null>; unowned: Record<string, readonly string[]>; }>;

/** What the held owners read runs over: the pool, the ticket's key, the pull request's body, the outside checks, the record at this head that answers a check again, and the board's fix tickets. */
export type HeldOwnersPr = Readonly<{ ctx: PoolContext; key: string; body: string; outside: readonly FailingCheck[]; previous: CheckHead | undefined; reads: FixReads | undefined; }>;

/** What the not-ours record runs over: the pull request and its head, the outside checks, the record at this head, the readings of red on main, what the held checks read, and the board's fix tickets. */
export type NotOursHeadPr = Readonly<{ url: string; head: string; outside: readonly FailingCheck[]; known: CheckHead | undefined; reds: ForeignRedsRead; owners: Record<string, string | null>; unowned: Record<string, readonly string[]>; reads: FixReads | undefined; sameHead: boolean; }>;

/** What the answer for a pull request whose checks are not ours is read with. */
export type NotOursAnswerInput = { ctx: PoolContext; entry: Entry; pull: Readonly<{ url: string; read: PullFeedback }>; head: string; outside: readonly FailingCheck[]; known: CheckHead | undefined; reds: ForeignRedsRead; };

/** What the held checks of a pull request are read with. */
export type HeldReadsInput = { ctx: PoolContext; key: string; body: string; outside: readonly FailingCheck[]; previous: CheckHead | undefined; };

/** A check, by its name. */
export type NamedCheck = { name: string };

/** The fix reads and applied fixes that name the owner of an unowned check. */
export type OwnersFixInput = { reads: FixReads | undefined; url: string; unowned: readonly string[]; applied: readonly string[]; };

/** A held check of a pull request, with the body and previous answer it is read with. */
export type HeldCheckInput = { ctx: PoolContext; key: string; body: string; check: FailingCheck; previous: CheckHead | undefined; };
