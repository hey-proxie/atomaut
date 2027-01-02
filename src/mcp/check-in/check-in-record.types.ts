import type { Unreadable } from "../../lib/unreadable.types.ts";
import type { HeldCounts } from "../../ticket-mode/board-filing/into-ticket/into-ticket.types.ts";
import type { ListedAnswers, RunChange } from "../../ticket-mode/board-routes/run-changes-route.types.ts";
import type { RepeatedError } from "../../ticket-mode/failure-alerts/errors.types.ts";
import type { PaperworkHold } from "../../ticket-mode/paperwork/held-now.types.ts";
import type { SendBackCounts } from "../../ticket-mode/paperwork/send-backs.types.ts";
import type { ToldRepository } from "../../ticket-mode/pull-routes/unqueued-route.types.ts";
import type { TriageSeen } from "../../ticket-mode/triage/board/seen/seen.types.ts";
import type { AttentionLane } from "../attention/lanes.types.ts";
import type { LanedItem } from "../needs-attention.types.ts";
import type { HeldPullRow } from "./held-pulls.types.ts";

/** A starting or running run: how long ago it last did something (null when that is unread) and what it waits for (null for nothing). */
export type RunningRow = Readonly<{ key: string; title: string; status: string; quietMs: number | null; waitsFor: string | null }>;

/** A queued run that cannot start, and why. */
export type QueuedRow = Readonly<{ key: string; why: string }>;

/** A round on an open pull request that has waited long (HEY-450): its pull requests by label, how long, and for what. */
export type WaitingRoundRow = Readonly<{ key: string; pulls: readonly string[]; waitedMs: number; why: string }>;

/** A command's ask that the runs now live hold off (HEY-395): the ticket or batch of its run, else who holds it, the command's `name`, and why. */
export type AskRow = Readonly<{ key: string; name: string; why: string }>;

/** A run that holds a slot and has done nothing for hours, how long that is, and the queued run first in line for one (HEY-447). */
export type SlotIdleRow = Readonly<{ key: string; quietMs: number; waiting: string }>;

/** The lanes, their items and counts; null when the queue or the session asks could not be read. */
export type Attention = Readonly<{ items: readonly LanedItem[]; counts: Readonly<Record<AttentionLane, number>> }>;

/** The whole answer. `holding` is why the board holds every queued run on purpose, with how many it holds, or null. */
export type CheckIn = Readonly<{
  since: number; attention: Attention | null; changes: readonly RunChange[]; running: readonly RunningRow[]; queued: readonly QueuedRow[];
  asks: readonly AskRow[];
  /** The pull requests the board holds (HEY-679), the longest held first, null when the list was not read. */
  heldPulls: readonly HeldPullRow[] | null;
  /** How many findings are held (HEY-674), null when the filings were not read or the board gives no counts. */
  heldFindings: HeldCounts | null;
  /** What triage did (HEY-675), null when the filings were not read or the board says nothing of it. */
  triage: TriageSeen | null;
  /** The longest wait first; such a round is in no other list. */
  waitingRounds: readonly WaitingRoundRow[];
  slotIdle: readonly SlotIdleRow[];
  holding: Readonly<{ why: string; runs: number }> | null; errors: readonly RepeatedError[];
  /** The send-backs by kind and the heads held back, null when the board cannot give them. */
  sendBacks: SendBackCounts | null;
  /** The pull requests held for paperwork now, unreadable when their record cannot be read, absent when the board does not say. */
  paperworkHolds?: readonly PaperworkHold[] | Unreadable;
  /** The automatic answers since the last check-in (HEY-52), unreadable when their record cannot be read, absent when the board does not say. */
  autoAnswers?: ListedAnswers | Unreadable;
  /** The approved pull requests that are neither armed nor queued, by repository, null when the board could not list them. */
  unqueued: readonly ToldRepository[] | null;
  /** What is new to the retro or has doubled (HEY-440), none when the board has nothing to say. */
  retro: readonly string[];
}>;

/** A ticket that may carry its title, as a run's ticket is read. */
export type TitledTicket = Readonly<{ title?: string }>;
