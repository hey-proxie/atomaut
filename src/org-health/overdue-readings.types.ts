import { type brokenChecks } from "../pulls/red-pr.ts";
import type { ReadText, RedPr, ReviewGatedPr } from "./index.types.ts";

/** The inputs that date a red pull request: its labels and its check rollup, as the red check reader takes them. */
export type RedSinceInput = Parameters<typeof brokenChecks>[0];

/** Whether the hold on a pull request still excuses its red; a hold whose reason is gone dates the red it caused. */
export type HoldStandsCheck = (pr: any) => boolean;

/** The options `redSinceOf` takes: the hold check, which is the caller's. */
export type RedSinceOptions = { holdStands?: HoldStandsCheck; };

/** The input of the red-pull-request reading: the time, and the red pull requests read (`null` when they could not be read). */
export type RedPrReadingInput = { now: number; redPrs: RedPr[] | null; };

/** The input of the review-gated reading: the time, and the review-gated pull requests read (`null` when they could not be read). */
export type ReviewGatedInput = { now: number; prs: ReviewGatedPr[] | null; };

/** One Ready row the claim-refusal counter holds: the reason it was refused, and how many ticks it has been refused for. */
export type RefusedRowSeen = { reason: string; ticks: number; };

/** The input of the refused-row reading: the refused rows by ref, or `null` when the counter was not read. */
export type RefusedRowInput = { refusals: Record<string, RefusedRowSeen> | null; };

/** The primary checkout's drift from `origin/main`: commits behind and ahead, and the dirty tracked paths. */
export type PrimaryDrift = { behind: number; ahead: number; dirty: string[]; };

/** The input of the primary-checkout reading: the time, the drift (`null` when the primary could not be asked), and when the drift was first seen. */
export type PrimaryInput = { now: number; drift: PrimaryDrift | null; since: number | null; };

/** What the fleet did in the last `FLEET_IDLE_HOURS`: how many captures, and when the last one finished (`null` when none is known). */
export type FleetCaptures = { captures24h: number, lastCaptureAt: number | null };

/** What is waiting for the fleet: open `fleet-gated` rows nothing else stops, and lab jobs queued for it. */
export type FleetWaiting = { rows: (number | string)[], labJobs: string[] };

/** The input of the fleet-idle reading: the time, the captures (`null` when unread), and what waits for the fleet (`null` when unread). */
export type FleetIdleInput = { now: number; fleet: FleetCaptures | null; waiting: FleetWaiting | null; };

/** The input of the fleet-idle trip: the time, the captures, what waits for the fleet, how many things wait, and the window in ms. */
export type FleetIdleTripInput = { now: number; fleet: FleetCaptures; waiting: FleetWaiting; waits: number; windowMs: number; };

/**
 * One open item the outcome clock runs on. `since` is when it OPENED (epoch ms): a PR's `createdAt`, a row's newest claim record. It is `null` when nothing dates it, which is an unknown and never an age. `reason` is the gate's own label for the state (`stallReasonOf` for a PR) and is DISPLAYED, never a condition; `owner` is `null` when NOBODY could be named. `boundMinutes` is the item's OWN bound, set by the reader that measured one (an idle claimed row's 80 minutes, #3569) and absent for every other item, which keeps its kind's.
 */
export type OverdueCandidate = { kind: "pr" | "row", number: number | string, reason: string, owner: string | null, since: number | null, boundMinutes?: number };

/** The input of the overdue reading: the time, the open items (`null` when the pull requests were refused), and the reads that were refused. */
export type OverdueInput = { now: number; items: OverdueCandidate[] | null; unread?: string[]; };

/** The item a wait belongs to: its kind, its number, and the repository it is in when that is not the tracker's. */
export type WaitItem = { kind: string; number: number; repoKey?: string; };

/** A wait's text and its key. */
export type WaitText = { text: string; key: string; };

/** One wait whose named condition is true: its item, the wait, the setter who wrote it, and when the condition became true (`null` when nothing dated it). */
export type StaleWaitEntry = { item: WaitItem; wait: WaitText; setter: string; resolvedAt: number | null; };

/** The input of the stale-wait reading: the time, and the waits whose condition is true (`null` for a refused read). */
export type StaleWaitInput = { now: number; stale: StaleWaitEntry[] | null; };

/** One wait that names no readable condition: its item, the fields it names, when its item was last active (`null` when undated), and whether it is nameable at once. */
export type WaitWithoutReasonEntry = { item: WaitItem; fields: string[]; quietSince: number | null; atOnce?: boolean; };

/** The input of the wait-without-reason reading: the time, the bare waits (`null` for a refused read), and how many waits are `manual`. */
export type WaitWithoutReasonInput = { now: number; bare: WaitWithoutReasonEntry[] | null; manual?: number; };

/** A bare wait with the time it became nameable. */
export type QuietWait = WaitWithoutReasonEntry & { trippedAt: number; };

/** The quiet time of a bare wait, and whether it is nameable at once. */
export type BareWaitTime = { quietSince: number | null; atOnce?: boolean; };

/** One order that has not reached a seat: `deferred` is a derived order the waker refused because its seat is mid-turn, named by its causeKey and dated by the tick that FIRST deferred it; `queue` is a standing seat's inbox, named by the seat and dated by its OLDEST authored order. `since` is epoch ms. */
export type StalledOrder = { kind: "deferred" | "queue", name: string, since: number };

/** The input of the order-stall reading: the time, and the stalled orders and queues (`null` when the waker's record was refused). */
export type OrderStallInput = { now: number; stalled: StalledOrder[] | null; };

/** One pane whose visible screen is an interactive prompt: the session it belongs to, herdr's pane id, WHICH prompt it is, and the tick that FIRST saw it (`since`, epoch ms -- herdr stamps no time on a screen, so the waker keeps the first sighting). */
export type PromptPane = { session: string, pane: string, prompt: string, since: number };

/** The input of the pane-prompt reading: the time, and the panes at a prompt (`null` when herdr's panes could not be read). */
export type PanePromptInput = { now: number; panes: PromptPane[] | null; };

/** The refusal `fleet-auto-off.mjs` keeps in its state file. `at` is the LAST tick that refused (rewritten every ten seconds) and `since` is the FIRST tick of the unbroken run, `null` when the record carries none: a tick that proceeds, or has nothing to power off, writes `refusal: null`, which is what ends a run. */
export type AutoOffRefusal = { reason: string, detail: string, at: number, since: number | null };

/** What the mirror said, or WHY it could not be read. `readAt` is when `fleet-watch` read the record off the control plane (epoch ms), NOT when this tick ran. `refusal: null` is a mirror that was read and records no refusal, which is not the same as `unreadable`. */
export type AutoOffFact = { unreadable: string } | { refusal: AutoOffRefusal | null, readAt: number };

/** The input of the auto-off reading: the time, and what the mirror said. */
export type AutoOffInput = { now: number; autoOff: AutoOffFact; };

/** The input of the refusal record's reading: the time, the refusal, and when the mirror was read. */
export type AutoOffRecordInput = { now: number; refusal: AutoOffRefusal; readAt: number; };

/** Where the auto-off mirror is read from: the checkout, and how the mirror file's text is read. */
export type AutoOffSource = { root?: string; read?: ReadText; };
