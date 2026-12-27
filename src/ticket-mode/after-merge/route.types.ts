// @ts-check
import type { Json } from "../board-routes/local-http.types.ts";
import type { AfterMergeCheck, TicketCheck } from "../queue-view/board-view.types.ts";
import type { CheckRecord, CheckResult, ChecksFile, Runner } from "./checks.ts";
import type { Transition } from "./checks.types.ts";

/** What the routes need of the board: where its state is, and its clock. */
export type CheckRouteBoard = Readonly<{ stateDir: string; now: () => number }>;

/** What a close and a follow-up answer: the check as it now is, and a failed check's follow-up request pre-filled while its follow-up is undecided. */
export type CheckAnswer = Readonly<{ check: CheckRecord; followUpText: string | null }>;

/** What a request to the routes asks: its method, its path and its parsed JSON body. */
export type CheckRouteRequest = { method: string; path: string; body: Json };

/** A change to the checks in a file, which answers the transition to write back. */
export type CheckTransition = (file: ChecksFile) => Transition;

/** What a close request asks: the result, the evidence in one line, and who closes the check. */
export type CloseRequest = { result: CheckResult; evidence: string; by: Exclude<Runner, "ticket"> };

/** What `GET /api/queue` carries of the After-merge checks: the person's list (`afterMergeChecks`), the org's count for the pool bar (`afterMergeOrg`), or, when the file cannot be read, `afterMergeUnreadable` and neither: the sweep logs why and writes nothing over it. */
export type AfterMergeQueueView = Readonly<{ afterMergeChecks?: AfterMergeCheck[]; afterMergeOrg?: Readonly<{ open: number; stale: number }>; afterMergeUnreadable?: string }>;

/** What a ticket's Run detail carries of its After-merge checks (A11-302): every check of any runner, or `afterMergeUnreadable` when the file cannot be read. */
export type AfterMergeTicketView = Readonly<{ afterMergeChecks?: TicketCheck[]; afterMergeUnreadable?: string }>;

