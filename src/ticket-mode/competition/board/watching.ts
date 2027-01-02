/**
 * Reads each competition under way: what it is doing, its result once it has one, a ticket that was closed meanwhile, and a stage that was lost, which is
 * started once more.
 */
import { join } from "node:path";

import { attemptAsync, messageOf } from "../../../lib/attempt.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, update } from "../../pool/pool-state.ts";
import { withoutSettled } from "../../pool-settle/pool-settled-drop.ts";
import { isDraining, isRebootHeld } from "../../pool-start/pool-drain.ts";
import { markCompeting } from "../../queue/queue-competing.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { find } from "../../queue/queue-entries-and-outcomes.ts";
import { isAllowanceHolding } from "../../queue-store/queue/allowance-hold.ts";
import type { Result, StageRecord } from "../competition.types.ts";
import { costOf, readRecord } from "../record.ts";
import type { Competing, CompetitionSeams, Ended, Liveness, Watched } from "./board.types.ts";
import { ended } from "./ended.ts";
import { RECORD_FILE } from "./folder-files.ts";
import { isStageLive, startStage, stopStage } from "./stage-calls.ts";

/** The stage is started once more when its process is lost, and not a third time. */
const MAX_STARTS = 2;
/** How often the tracker is asked whether the ticket of a competing run is still wanted. */
const TICKET_CHECK_MS = 5 * 60_000;

/**
 * Reads each competition of the board, one after another.
 * @param context the pool
 */
export async function watchCompetitions(context: PoolContext): Promise<void> {
  const { competition: seams } = context.deps;
  if (seams === undefined) return;
  for (const entry of context.store.get().entries) await watchMarked(context, entry, seams);
}

async function watchMarked(context: PoolContext, entry: Entry, seams: CompetitionSeams): Promise<void> {
  const { competing } = entry;
  if (competing === undefined) return;
  const watched = await attemptAsync(() => watchOne({ context, entry, seams, competing }));
  if (!watched.ok) log(`${entry.ticket.key}: its competition was not read (${messageOf(watched.error)}); tried again at the next pass`);
}

async function watchOne(watched: Watched): Promise<void> {
  await dropUnwanted(watched);
  const isLive = await isStageLive(watched);
  if (isRemoved(watched)) return;
  const record = readRecord(join(watched.competing.folder, RECORD_FILE), watched.competing.since);
  if (record.result !== null) return ended(watched, { result: asResultOnTheBoard(record.result), cost: costOf(record) });
  await unfinished(watched, record, { isLive });
}

const isRemoved = ({ context, entry }: Watched): boolean => context.removing.has(entry.ticket.key) || find(context.store.get(), entry.ticket.key)?.competing === undefined;

async function dropUnwanted(watched: Watched): Promise<void> {
  const { context, entry, competing } = watched;
  const now = context.now();
  if (now - (competing.checkedAt ?? competing.since) < TICKET_CHECK_MS) return;
  remark(watched, { checkedAt: now });
  const kept = await withoutSettled(context, [entry]);
  if (kept.length === 0) await stopStage(watched);
}

function remark({ context, entry, competing }: Watched, change: Partial<Competing>): void {
  const { key } = entry.ticket;
  update(context, (queue) => markCompeting(queue, key, { ...(find(queue, key)?.competing ?? competing), ...change }));
}

/** The board signals a stage only to remove its run, so a cancelled `result` of a run still here was a signal from outside. PURE. */
function asResultOnTheBoard(result: Result): Result {
  return result.kind === "cancelled" ? { kind: "ordinary", reason: "the competition was stopped from outside the board" } : result;
}

async function unfinished(watched: Watched, record: StageRecord, { isLive }: Liveness): Promise<void> {
  const settings = await watched.seams.setting();
  if (settings?.enabled !== true) return turnedOff(watched, costOf(record));
  if (!isLive) return lost(watched, costOf(record), settings.maxMinutes);
  const now = doingOf(record.programs.map(({ key }) => key), settings.maxReviewRounds);
  if (now !== watched.competing.doing) remark(watched, { doing: now });
}

async function turnedOff(watched: Watched, cost: Ended["cost"]): Promise<void> {
  await stopStage(watched);
  ended(watched, { result: { kind: "ordinary", reason: "the competitive strategy was turned off" }, cost });
}

/**
 * What the stage is doing, from the names of the `programs` its record holds, of at most `rounds` rounds of review. PURE.
 * @param programs the names of the programs
 * @param rounds the most rounds of review
 */
export function doingOf(programs: readonly string[], rounds: number): string {
  const round = Math.max(0, ...programs.filter((name) => name.startsWith("review-")).map((name) => Number(name.split("-", 2)[1])));
  if (round > 0) return `reviewing round ${round} of ${rounds}`;
  return programs.length > 0 ? "building" : "checking";
}

async function lost(watched: Watched, cost: Ended["cost"], minutes: number): Promise<void> {
  const { context, competing } = watched;
  if (isHeldFromSpending(context)) return;
  if (competing.starts >= MAX_STARTS) return givenUp(watched, cost);
  const again = { ...competing, starts: competing.starts + 1 };
  remark(watched, again);
  await startStage({ ...watched, competing: again }, minutes);
}

async function givenUp(watched: Watched, cost: Ended["cost"]): Promise<void> {
  await stopStage(watched);
  ended(watched, { result: { kind: "ordinary", reason: "the competition was lost twice" }, cost });
}

/** Whether the board of `context` starts nothing just now, so a lost stage is not started again either. */
function isHeldFromSpending(context: PoolContext): boolean {
  const queue = context.store.get();
  return queue.paused || queue.claudeLogin !== undefined || isAllowanceHolding(queue, context.now()) || isDraining(context) || isRebootHeld(context);
}
