// @ts-check
import type { Json } from "../board-routes/local-http.types.ts";
import type { AfterMergeCheck, TicketCheck } from "../queue-view/board-view.types.ts";
import type { CheckRecord, CheckResult, ChecksFile, Runner } from "./checks.ts";
import type { Transition } from "./checks.types.ts";
import type { WaitsFor } from "./wait-event.types.ts";

/** What the routes need of the board: where its state is, and its clock. */
export type CheckRouteBoard = Readonly<{ stateDir: string; now: () => number }>;

/** What a close and a follow-up answer: the check as it now is, and a failed check's follow-up request pre-filled while its follow-up is undecided. */
export type CheckAnswer = Readonly<{ check: CheckRecord; followUpText: string | null }>;

/** What a request to the routes asks: its method, its path and its parsed JSON body. */
export type CheckRouteRequest = { method: string; path: string; body: Json };

/** A change to the checks in a file, which answers the transition to write back. */
export type CheckTransition = (file: ChecksFile) => Transition;

/** What a close request asks: the result, the evidence in one line, who closes the check, and their name when the request gives one. */
export type CloseRequest = { result: CheckResult; evidence: string; by: Exclude<Runner, "ticket">; who?: string };

/** What `GET /api/queue` carries of the After-merge checks: the person's list (`afterMergeChecks`), the org's count for the pool bar (`afterMergeOrg`), or, when the file cannot be read, `afterMergeUnreadable` and neither: the sweep logs why and writes nothing over it. */
export type AfterMergeQueueView = Readonly<{ afterMergeChecks?: AfterMergeCheck[]; afterMergeOrg?: Readonly<{ open: number; stale: number }>; afterMergeUnreadable?: string; afterMergePostponed?: PostponedCheck[] }>;

/** What a ticket's Run detail carries of its After-merge checks (A11-302): every check of any runner, or `afterMergeUnreadable` when the file cannot be read. */
export type AfterMergeTicketView = Readonly<{ afterMergeChecks?: TicketCheck[]; afterMergeUnreadable?: string }>;

/** What a request that acts on one check asks, and when. */
export type ActRequest = Readonly<{ body: Json; now: number }>;

/** An open check a `read-again` postponed (HEY-469): when it is read at the latest, how often it has been read again and why, and the event it waits for when the run named one. */
export type PostponedCheck = Readonly<{ id: string; dueAt: number; times: number; why: string; waitsFor?: WaitsFor }>;

/** A check a `read-again` holds: it has its count of reads and its time. */
export type PostponedRecord = CheckRecord & Readonly<{ dueAt: number; readAgain: NonNullable<CheckRecord["readAgain"]> }>;
