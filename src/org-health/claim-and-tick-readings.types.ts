import type { ReadText } from "./index.types.ts";
import type { TickRecordState } from "../work-tick-health/tick-record-state.types.ts";
import type { TickHealth } from "../work-tick-health/tick-reading.types.ts";
import type { FlagLedger } from "../flags/flag-switch-ledger.types.ts";

/** One refused claim, as the failure ledger holds it: when, and the claim's own words for why (a line, never a path through a stack). */
export type ClaimRefusal = { at: number; reason: string };

/** The input of the claim-refusal storm reading: the time, and the refusals read (`null` for a ledger that could not be read). */
export type ClaimRefusalStormInput = { now: number; refusals: ClaimRefusal[] | null; };

/** Where a ledger file is read from: its path (the state's own entry when absent) and how its text is read (from disk when absent). */
export type LedgerFileSource = { path?: string; read?: ReadText; };

/** One API budget as a real call's answer gave it (`poolFromHeaders`, or a `rateLimit` field in a query the gate was sending anyway), NEVER `/rate_limit`, which has reported a full pool during a total outage (#1967). `account` is the login the call ran as, `null` when the answer did not name one. */
export type PoolReading = { account: string | null, resource: string, remaining: number, limit: number, resetAt: string | null };

/** The input of the flag-switch reading: the day it is keyed on, and the flag ledger read, `null` for a refused read. */
export type FlagSwitchInput = { day: string; ledger: FlagLedger | null; };

/** One shipped flag that is unset or absent from the canary state: its key, the constant that holds it, its file, when it merged, and the pull request. */
export type FlagLine = { key: string; name: string; file: string; mergedAt: string | null; pr: number | null; };

/** The flags the detail lists: those that are unset, those absent from the canary state, and how many flags the code ships. */
export type FlagSwitchDetailInput = { unset: FlagLine[]; shipped: number; absent: FlagLine[]; };

/** The input of the tick-record reading: the time, and the tick's own record state. */
export type TickRecordReadingInput = { now: number; state: TickRecordState; };

/** The input of the tick-wall reading: the day it is keyed on, and the tick health read from the cost file, `null` when not read. */
export type TickWallReadingInput = { day: string; health: TickHealth | null; };

/** What the merge-queue detector counted: the day's re-queues, and each entry that stood with no run AGAIN after its one re-queue (`why` says what that re-queue came to). */
export type QueueNoRunFact = { today: number; repeats: { pull: number; sha: string; minutes: number; why: string }[] };

/** The input of the merge-queue no-run reading: the day it is keyed on, and the fact it is made from. */
export type QueueNoRunInput = { day: string; fact: QueueNoRunFact; };

/** One line of the `checks rerun on 5xx` ledger the tick writes (agent-org#1217): when, which run, and the repository it was in. */
export type RerunOn5xx = { at: number; runId: number; repo: string };

/** The input of the required-checks-rerun reading: the time, and the reruns read (`null` for a ledger that could not be read). */
export type RequiredRedInput = { now: number; reruns: RerunOn5xx[] | null; };

/** One rerun made at attempt 2 or later, as a reader of the code host saw it: the run, when, the log's own text (`lastErrorLine` reads it), and whether a person asked for it. `byPerson`
 * is the caller's to decide from the run's triggering actor, because this file holds no tracker call (the call baseline).
 */
export type RerunSeen = { runId: number; at: number; log: string; byPerson: boolean };

/** The input of the manual-reruns reading: the time, the reruns seen on the code host (`null` when refused), and the tick's own ledger (`null` when unreadable). */
export type ManualRerunsInput = { now: number; seen: RerunSeen[] | null; ledger: RerunOn5xx[] | null; };

/** The input that finds the reruns a person made by hand: the seen reruns, the day, and the run ids the tick's own ledger holds. */
export type PersonRerunInput = { seen: RerunSeen[]; day: string; tick: Set<number> };

/** The merge queue's position-1 entry: its pull request (`null` when none is named), how long it has stood, its state, and its runs (`null` when not read). */
export type QueueHeadFact = { pull: number | null; minutes: number; state: string; runs: number | null };

/** The input of the queue-head reading: the day it is keyed on, the position-1 entry (`null` for an empty queue), and the age past which it trips. */
export type QueueHeadInput = { day: string; head: QueueHeadFact | null; limit: number; };

/** One open pull request as the approved-DIRTY reading needs it. `dirtySince` is when the caller FIRST SAW it DIRTY, kept across ticks by the caller, because GitHub gives no time for a merge state;
 * `null` when no tick has seen it DIRTY. `headPushedAt` is the push time of its head commit, `null` when that is not known.
 */
export type DirtyPr = { number: number | string, approved: boolean, mergeStateStatus: string, dirtySince: number | null, headPushedAt: number | null };
