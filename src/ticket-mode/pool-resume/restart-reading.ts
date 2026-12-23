/**
 * The restart the board reads: this boot's id and herdr's service start, against the record `restarts.json` in the state folder.
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { realExecAsync } from "../../plugins/real-seams.ts";
import { HERDR_UNIT } from "../../install/herdr-place.ts";
import { type PoolContext } from "../pool-context.ts";
import { log } from "../pool-state.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";

/** The file in the state folder that holds what the board last read of a restart. */
export const RESTARTS_FILE = "restarts.json";

/** What the board reads a restart from: this boot's id, and when herdr's service last started on it. Either is null where it cannot be read (no `/proc`, launchd, a hand-run herdr). */
export type RestartReads = Readonly<{ bootId: () => string | null | Promise<string | null>; herdrStart: () => string | null | Promise<string | null> }>;

/** What `restarts.json` holds. */
type RestartRecord = Readonly<{ bootId: string | null; herdrStartedAt: string | null }>;

/** Why this pass is a restart: the host booted, herdr's service started again, or this instance started. */
export type Restart = "boot" | "herdr" | "instance";

/** This boot's id, from the kernel; null off Linux. */
function readBootId(): string | null {
  try {
    return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || null;
  } catch {
    return null;
  }
}

/**
 * When `atomaut-herdr.service` last started, on the monotonic clock of this boot; null when it is not running under systemd, or the service manager cannot be asked. It is asked on every watch pass, and a
 * synchronous `systemctl` held the board thread for as long as the service manager took, 100 ms and more on a loaded host; it is asked beside the loop now (A11-282).
 */
async function readHerdrStart(): Promise<string | null> {
  if (process.platform !== "linux") return null;
  const answer = await realExecAsync("systemctl", ["--user", "show", HERDR_UNIT.systemd, "-p", "ExecMainStartTimestampMonotonic", "--value"], { timeoutMs: 5_000 });
  const started = answer.status === 0 ? answer.stdout.trim() : "";
  return started === "" || started === "0" ? null : started;
}

/** The machine's own reads: the kernel's boot id and the service manager's record of herdr's start. Both only read. */
export const LIVE_RESTART_READS: RestartReads = { bootId: readBootId, herdrStart: readHerdrStart };

const isPromise = <T>(value: T | Promise<T>): value is Promise<T> => value instanceof Promise;

export const restartsPath = (ctx: PoolContext): string => join(ctx.settings.stateDir, "tickets", RESTARTS_FILE);

/**
 * Whether this pass comes after a restart, and which: the boot id or herdr's start differs from the record, or this is the instance's first pass. The record is written whenever it changes, so each
 * restart is seen once. A value that cannot be read this pass (the service manager timed out) keeps the one on record, so the next good read is no restart. A record that cannot be written is said, and the
 * next pass reads the restart again. A read that answers at once (the kernel's boot id, a test's) is worked on in this turn, as it was before the service manager was asked beside the loop: the pass adds no turn for it (A11-282).
 * @param ctx The pool context.
 */
export function readRestart(ctx: PoolContext): Restart | null | Promise<Restart | null> {
  const reads = ctx.deps.restartReads ?? LIVE_RESTART_READS;
  const path = restartsPath(ctx);
  const before = readRestartRecord(path);
  const bootId = reads.bootId();
  const herdrStartedAt = reads.herdrStart();
  if (!isPromise(bootId) && !isPromise(herdrStartedAt)) return recordRestart({ ctx, path, before, bootId, herdrStartedAt });
  return Promise.all([bootId, herdrStartedAt]).then(([boot, herdr]) => recordRestart({ ctx, path, before, bootId: boot, herdrStartedAt: herdr }));
}

/**
 * The restart the bootId and herdrStartedAt of the request say against its record `before`, written as the new record when it changed.
 * @param request The context, the record's path and what the record holds, with the values this pass read.
 */
function recordRestart(request: Readonly<{ ctx: PoolContext; path: string; before: RestartRecord | null; bootId: string | null; herdrStartedAt: string | null }>): Restart | null {
  const { ctx, path, before, bootId, herdrStartedAt } = request;
  const now: RestartRecord = { bootId: bootId ?? before?.bootId ?? null, herdrStartedAt: herdrStartedAt ?? before?.herdrStartedAt ?? null };
  const first = ctx.restart.isFirst();
  ctx.restart.pass();
  const seen = restartBetween(before, now) ?? (first ? "instance" : null);
  if (JSON.stringify(before) !== JSON.stringify(now)) writeRestartRecord(path, now);
  return seen;
}

/**
 * Write `restarts.json`, saying so when it cannot be written.
 * @param path The file's path.
 * @param record The record to write.
 */
function writeRestartRecord(path: string, record: RestartRecord): void {
  const written = attempt(() => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, `${JSON.stringify(record)}\n`);
  });
  if (!written.ok) log(`${path} could not be written, so the next pass reads the same restart again (${messageOf(written.error)})`);
}

/**
 * Which restart a change in the record says, or null for none: a new boot id first, since a boot starts herdr too. A value that cannot be read now says nothing. PURE.
 * @param before The record before this pass.
 * @param now The pass's clock, in milliseconds.
 */
function restartBetween(before: RestartRecord | null, now: RestartRecord): Restart | null {
  if (before === null) return null;
  if (now.bootId !== null && now.bootId !== before.bootId) return "boot";
  return now.herdrStartedAt !== null && now.herdrStartedAt !== before.herdrStartedAt ? "herdr" : null;
}

/**
 * What `restarts.json` held, or nothing when there is no readable record yet.
 * @param path The file's path.
 */
export function readRestartRecord(path: string): RestartRecord | null {
  try {
    const held = JSON.parse(readFileSync(path, "utf8")) as Partial<RestartRecord>;
    return { bootId: held.bootId ?? null, herdrStartedAt: held.herdrStartedAt ?? null };
  } catch {
    return null;
  }
}
