/**
 * The deferral history kept across ticks beside the ledger, the ages it gives each deferred order, and the orders a tick has waiting on a busy session.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DEFERRAL_LOG_FILE, recordEndedDeferrals } from "../../queue/deferral-log.ts";
import { handoffBacklog } from "../fyi-queue.ts";
import { readLedgerDeliveries, readTextOrNull } from "./ledger-deliveries-reading.ts";

/**
 * When each currently-deferred causeKey was FIRST deferred, remembered across ticks in `path` (`key<TAB>ms`, one per line, beside the ledger).
 *
 * A derived order has no queue time to read an age from (the gate re-derives it every tick), so the age of a busy-seat wait is the time since
 * this file first saw it. A key no longer deferred is DROPPED, so an order that was delivered and later deferred again starts a new wait rather
 * than inheriting the old one. A missing file is no history; an unreadable or malformed one is NOT (`endedRuns`' rule): a wrong age would either
 * hide a stuck order or accuse a healthy one.
 * A span that ended is appended to the durable log first, and a caller with no ledger keeps no log, since it cannot say the order was delivered.
 *
 * @param path the deferral history file the ages are remembered in
 * @param tick what this tick saw
 * @param tick.keys the causeKeys deferred THIS tick
 * @param tick.now the current time, epoch ms
 * @param [io] the seams the history is read and written through, and the ledger an ended deferral is checked against
 * @param io.read reads the history file
 * @param io.write writes the history file
 * @param io.ledgerPath `ledgerPath` is the delivery ledger an ended deferral is checked against (#3510)
 * @returns each of `keys` to how long (ms) it has been deferred, 0 for one first seen now
 */
export function deferralAges(path: string, { keys, now }: { keys: string[]; now: number; }, { read = readFileSync, write = writeFileSync, ledgerPath = undefined }: { read?: typeof readFileSync; write?: typeof writeFileSync; ledgerPath?: string; } = {}): Map<string, number> {
  const since = readDeferralHistory(path, read);
  const kept = new Map(keys.map((key) => [key, since.get(key) ?? now]));
  mkdirSync(dirname(path), { recursive: true });
  if (ledgerPath) recordEndedDeferrals({ logPath: `${dirname(path)}/${DEFERRAL_LOG_FILE}`, previous: since, current: kept, deliveries: () => readLedgerDeliveries(ledgerPath, read), now });
  write(path, [...kept].map(([key, at]) => `${key}\t${at}\n`).join(""));
  return new Map(keys.map((key) => [key, now - (kept.get(key) as number)]));
}

/**
 * The file {@link deferralAges} keeps, read and not written: each causeKey to the epoch ms it was FIRST deferred. A missing file is no history; a malformed
 * one THROWS, for the reason {@link deferralAges} gives.
 * @param path the file the history is read from.
 * @param read the reader, `readFileSync` by default.
 */
export function readDeferralHistory(path: string, read: typeof readFileSync = readFileSync): Map<string, number> {
  const since: Map<string, number> = new Map();
  const text = readTextOrNull(path, read);
  if (text !== null) text.split("\n").forEach((line) => readHistoryLine({ line, path, since }));
  return since;
}

function readHistoryLine({ line, path, since }: { line: string; path: string; since: Map<string, number>; }): void {
  if (line.trim() === "") return;
  const [key, at] = line.split("\t");
  if (!/^\d+$/.test(at ?? "")) throw new Error(`wake: ${path} has a line that is not "<causeKey>\\t<ms>": ${line.slice(0, 120)}`);
  since.set(key, Number(at));
}

/**
 * #3448: THE ORDERS A TICK HAS WAITING ON A BUSY SESSION, AS THE STALL SIGNAL READS THEM -- the deferred derived orders and the standing seats' queues. PURE.
 *
 * A DEFERRED KEY COUNTS ONLY IF THE GATE EMITTED IT THIS TICK (`emitted`): `wake-deferred` is rewritten by the tick that reaches `finishTick`, and a tick with
 * nothing to deliver exits first and leaves the last file behind, so an order delivered since would otherwise be read as still waiting and its age as a stall.
 * NOT `org-health` ORDERS, whose own deferral would otherwise name the signal in the signal about it and mint a new key (so a new delivery) every tick.
 * NOT `engineers/...`, a ready row waiting for a free seat: it has its own, measured bound ({@link CAPACITY_WAIT_LIMIT_MS}, #3266) and "no engineer is idle" is
 * `ceo`'s question about capacity, not a stall.
 *
 * A QUEUE COUNTS ONLY FOR A STANDING SEAT (`standing`): a spawned instance mid-turn on its row for an hour is working, and its inbox is read when it finishes.
 * A standing seat is never between tasks while it works, which is what makes its oldest queued order a stall and not a wait (#3448: `ceo` held three, oldest 28 min).
 *
 * @param given what the stall signal reads from the tick.
 * @param given.deferredSince each deferred causeKey to the epoch ms it was first deferred.
 * @param given.emitted the causeKeys the gate emitted this tick.
 * @param given.backlog the handoff backlog, by session.
 * @param given.standing the sessions that are standing seats.
 * @param given.now the current time, epoch ms.
 */
export function stalledOrdersOf({ deferredSince, emitted, backlog, standing, now }: { deferredSince: Map<string, number>; emitted: Set<string>; backlog: ReturnType<typeof handoffBacklog>; standing: Set<string>; now: number; }): import("../../org-health/overdue-readings.types.ts").StalledOrder[] {
  const deferred = [...deferredSince]
    .filter(([key]) => emitted.has(key) && !key.includes("/org-health/") && !key.startsWith("engineers/"))
    .map(([key, since]) => ({ kind: ("deferred" as const), name: key, since }));
  const queued = backlog.filter((b) => standing.has(b.session))
    .map((b) => ({ kind: ("queue" as const), name: b.session, since: now - b.oldestMs }));
  return [...deferred, ...queued];
}
