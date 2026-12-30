/**
 * The restart the board reads: this boot's id and herdr's service start, against the record `restarts.json` in the state folder, which also keeps the runs a restart still owes a resume until each is settled, and the reviewer look it owes until that look ends.
 */
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { writeFileAtomic } from "../../crash-recover/crash-recover-program.ts";
import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { readBootId } from "../../install/update/reboot-hold.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";
import { realExecAsync } from "../../plugins/programs/real-seams.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, runMembers } from "../pool/pool-state.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { isTriedAgain, owedAfter, without } from "./owed-runs.ts";
import type { OwedRun, OwedRuns, Restart, RestartRead } from "./owed-runs.types.ts";
import type { RestartReads, RestartRecord, RestartRequest, RestartValues } from "./restart-reading.types.ts";

/** The file in the state folder that holds what the board last read of a restart. */
export const RESTARTS_FILE = "restarts.json";




/**
 * When `atomaut-herdr.service` last started, on the monotonic clock of this boot; null when it is not running under systemd, or the service manager cannot be asked. It is asked on every watch pass, and a
 * synchronous `systemctl` held the board thread for as long as the service manager took, 100 ms and more on a loaded host; it is asked beside the loop now (A11-282).
 */
async function readHerdrStart(): Promise<string | null> {
  if (process.platform !== "linux") return null;
  const answer = await realExecAsync("systemctl", ["--user", "show", HERDR_UNIT.systemd, "-p", "ExecMainStartTimestampMonotonic", "--value"], { timeoutMs: 5000 });
  const started = answer.status === 0 ? answer.stdout.trim() : "";
  return started === "" || started === "0" ? null : started;
}

/** The machine's own reads: the kernel's boot id and the service manager's record of herdr's start. Both only read. */
export const LIVE_RESTART_READS: RestartReads = { bootId: readBootId, herdrStart: readHerdrStart };

const isPromise = <T>(value: T | Promise<T>): value is Promise<T> => value instanceof Promise;

export const restartsPath = (context: PoolContext): string => join(context.settings.stateDir, "tickets", RESTARTS_FILE);

/**
 * Whether this pass comes after a restart, and which: {@link readRestartOwed} without the runs still owed.
 * @param context The pool context.
 */
export function readRestart(context: PoolContext): Restart | null | Promise<Restart | null> {
  const read = readRestartOwed(context);
  return isPromise(read) ? restartOf(read) : read.restart;
}

async function restartOf(read: Promise<RestartRead>): Promise<Restart | null> {
  const { restart } = await read;
  return restart;
}

/**
 * Whether this pass comes after a restart, and which: the boot id or herdr's start differs from the record, or this is the instance's first pass. The record is written whenever it changes, so each
 * restart is seen once, and the runs a boot or a herdr start owes a resume are written with it, in one write (HEY-357), as is the reviewer look it owes (HEY-382). A value that cannot be read this pass (the service manager timed out) keeps the one on record,
 * so the next good read is no restart, except herdr's start on a new boot ({@link valuesNow}). A record that cannot be written is said, and the next pass reads the restart again. A read that answers at once (the kernel's boot id, a test's) is worked on in this turn,
 * as it was before the service manager was asked beside the loop: the pass adds no turn for it (A11-282).
 * @param context The pool context.
 */
export function readRestartOwed(context: PoolContext): RestartRead | Promise<RestartRead> {
  const reads = context.deps.restartReads ?? LIVE_RESTART_READS;
  const bootId = reads.bootId();
  const herdrStartedAt = reads.herdrStart();
  if (!isPromise(bootId) && !isPromise(herdrStartedAt)) return recordRestart({ ctx: context, bootId, herdrStartedAt });
  return recordOnceRead(context, bootId, herdrStartedAt);
}

/** Records the restart of `context` once its boot id `booting` and herdr's start `starting` are read. */
async function recordOnceRead(context: PoolContext, booting: ReturnType<RestartReads["bootId"]>, starting: ReturnType<RestartReads["herdrStart"]>): Promise<RestartRead> {
  const [bootId, herdrStartedAt] = await Promise.all([booting, starting]);
  return recordRestart({ ctx: context, bootId, herdrStartedAt });
}

/**
 * The restart the bootId and herdrStartedAt of the request say against the record, written as the new record when it changed.
 * @param request The context, with the values this pass read.
 */
function recordRestart(request: Readonly<RestartRequest>): RestartRead {
  const { ctx: context } = request;
  const path = restartsPath(context);
  const before = readRestartRecord(path);
  const now = valuesNow(request, before);
  const seen = restartSeen(context, before, now);
  const owed = owedAfter(before?.owed ?? {}, { restart: seen, entries: context.store.get().entries, at: context.now() });
  const reviewers = seen === "boot" || seen === "herdr" ? { restart: seen, at: context.now() } : before?.reviewers;
  const next = recordOf({ ...now, reviewers }, owed);
  if (JSON.stringify(before) !== JSON.stringify(next)) writeRestartRecord(path, next);
  return { restart: seen, owed, reviewers };
}

/** Which restart this pass of `context` comes after, by the record `before` and the values `now`: the instance's first pass is one when nothing else is. */
function restartSeen(context: PoolContext, before: RestartRecord | null, now: RestartRecord): Restart | null {
  const first = context.restart.isFirst();
  context.restart.pass();
  return restartBetween(before, now) ?? (first ? "instance" : null);
}

/**
 * The values of this pass: the `bootId` and `herdrStartedAt` read, each else the one the record `before` holds. PURE. A herdr start that cannot be read on a new boot is left unknown: the one on record belongs to the
 * boot before, and the next good read would pass for a herdr restart, which prompts the runs the boot left on their waits (HEY-357).
 */
function valuesNow({ bootId, herdrStartedAt }: Readonly<RestartValues>, before: RestartRecord | null): RestartRecord {
  const isBooted = bootId !== null && before !== null && bootId !== before.bootId;
  return { bootId: bootId ?? before?.bootId ?? null, herdrStartedAt: herdrStartedAt ?? (isBooted ? null : before?.herdrStartedAt ?? null) };
}

/** The record of the `bootId`, the `herdrStartedAt`, the `owed` runs and the owed look at the `reviewers`; the last two are left out when nothing is owed. PURE. */
const recordOf = ({ bootId, herdrStartedAt, reviewers }: RestartRecord, owed: OwedRuns): RestartRecord => ({
  bootId,
  herdrStartedAt,
  ...(Object.keys(owed).length > 0 && { owed }),
  ...(reviewers !== undefined && { reviewers }),
});

/**
 * The run of `entry`, with every ticket of its batch, is owed nothing more.
 * @param context The pool context.
 * @param entry The run's queue entry.
 */
export const settleRun = (context: PoolContext, entry: Entry): void => settleOwed(context, runMembers(context, entry).map((member) => member.ticket.key));

/**
 * The run of `key` was prompted or started again, or the start failed: it is owed nothing more, unless herdr refused a prompt that is tried again ({@link isTriedAgain}).
 * @param context The pool context.
 * @param key The ticket's key.
 */
export function settleResumed(context: PoolContext, key: string): void {
  const owed = readRestartRecord(restartsPath(context))?.owed?.[key];
  const entry = context.store.get().entries.find((error) => error.ticket.key === key);
  if (owed === undefined || entry === undefined || isTriedAgain(entry.resume, owed)) return;
  settleRun(context, entry);
}

/**
 * The runs of `keys` are owed nothing more: taken off the record, which is written only when it held one of them.
 * @param context The pool context.
 * @param keys The ticket keys that are settled.
 */
export function settleOwed(context: PoolContext, keys: readonly string[]): void {
  const path = restartsPath(context);
  const held = readRestartRecord(path);
  if (held === null || keys.every((key) => held.owed?.[key] === undefined)) return;
  writeRestartRecord(path, recordOf(held, without(held.owed ?? {}, keys)));
}

/**
 * The reviewer look `ended` is over: taken off the record, unless a later restart has put its own there since.
 * @param context The pool context.
 * @param ended The debt the look was made for.
 */
export function settleReviewerLook(context: PoolContext, ended: OwedRun): void {
  const path = restartsPath(context);
  const held = readRestartRecord(path);
  if (held?.reviewers?.restart !== ended.restart || held.reviewers.at !== ended.at) return;
  writeRestartRecord(path, recordOf({ ...held, reviewers: undefined }, held.owed ?? {}));
}

/**
 * Write `restarts.json` whole, saying so when it cannot be written: a crash leaves the old record or the new one, never half of one, which would read as no record.
 * @param path The file's path.
 * @param record The record to write.
 */
function writeRestartRecord(path: string, record: RestartRecord): void {
  const written = attempt(() => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileAtomic(path, `${JSON.stringify(record)}\n`);
  });
  if (!written.ok) log(`${path} could not be written, so what it holds of the last restart is out of date (${messageOf(written.error)})`);
}

/**
 * Which restart a change in the record says, or null for none: a new boot id first, since a boot starts herdr too. A value that cannot be read now says nothing. PURE.
 * @param before The record before this pass.
 * @param now The pass's clock, in milliseconds.
 */
function restartBetween(before: RestartRecord | null, now: RestartRecord): Restart | null {
  if (before === null) return null;
  if (now.bootId !== null && now.bootId !== before.bootId) return "boot";
  const isKnown = before.herdrStartedAt !== null && now.herdrStartedAt !== null;
  return isKnown && now.herdrStartedAt !== before.herdrStartedAt ? "herdr" : null;
}

/**
 * What `restarts.json` held, or nothing when there is no readable record yet.
 * @param path The file's path.
 */
export function readRestartRecord(path: string): RestartRecord | null {
  try {
    const held = JSON.parse(readFileSync(path, "utf8")) as Partial<RestartRecord>;
    return recordOf({ bootId: held.bootId ?? null, herdrStartedAt: held.herdrStartedAt ?? null, reviewers: held.reviewers }, held.owed ?? {});
  } catch {
    return null;
  }
}
