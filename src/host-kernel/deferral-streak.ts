/**
 * The run of nights the drained reboot has been deferred (HEY-378). A deferral exits 0, so a reboot put off night after night would only be in the journal: after {@link OVERDUE_AFTER_MS} the reboot
 * service fails instead, and the board lists it. It has a file of its own, apart from the record of the last reboot, which drives the loop guard and must not see a reboot that never happened.
 */
import { readFileSync, rmSync } from "node:fs";

import { writeAtomic } from "../install/write-atomic.ts";
import { attempt, messageOf } from "../lib/attempt.ts";
import type { KeptRead, KeptRun, RebootOutcome, Streak, StreakSeams } from "./deferral-streak.types.ts";

/** One try a night puts the second about 24 h after the first and the third about 48 h, so this falls between them. It is time and not a count, so tries by hand do not add up. */
export const OVERDUE_AFTER_MS = 36 * 60 * 60_000;

/**
 * A deferral is counted, and a reboot no longer needed ends the run; any other outcome leaves it, since the reboot is still owed. It never throws: the drain has already run.
 * @param outcome how the try ended
 * @param seams the file, the clock and the boot
 */
export function followStreak(outcome: RebootOutcome, seams: StreakSeams): Streak {
  if (outcome === "not-needed") return endStreak(seams.path);
  return outcome === "deferred" ? countDeferral(seams) : {};
}

/**
 * What the service exits with. PURE.
 * @param outcome how the try ended
 * @param streak what {@link followStreak} learnt
 */
export function rebootExitCode(outcome: RebootOutcome, streak: Streak): 0 | 1 {
  if (outcome === "deferred") return streak.overdueSince !== undefined || streak.unrecorded ? 1 : 0;
  return outcome === "not-needed" || outcome === "rebooted" ? 0 : 1;
}

function endStreak(path: string): Streak {
  const removed = attempt(() => rmSync(path, { force: true }));
  return removed.ok ? {} : { fault: `the old deferrals could not be cleared (${messageOf(removed.error)})` };
}

function countDeferral({ path, now, bootId }: StreakSeams): Streak {
  const here: KeptRun = { since: now(), bootId: bootId() };
  const { kept, fault } = readKept(path);
  if (kept === undefined || !isStillRunning(kept, here)) return begin(path, here, fault);
  return here.since - kept.since >= OVERDUE_AFTER_MS ? { overdueSince: kept.since } : {};
}

/** Whether the `kept` run goes on at the deferral `here`: same boot, and not begun later, as by a clock since set back, which would never come due. */
const isStillRunning = (kept: KeptRun, here: KeptRun): boolean => kept.bootId === here.bootId && kept.since <= here.since;

function begin(path: string, kept: KeptRun, unread: string | undefined): Streak {
  const written = attempt(() => writeAtomic(path, `${JSON.stringify(kept)}\n`, 0o644));
  if (!written.ok) return { unrecorded: true, fault: `the deferral could not be recorded (${messageOf(written.error)})` };
  return unread === undefined ? {} : { fault: `${unread}, so the count starts again` };
}

function readKept(path: string): KeptRead {
  const read = attempt((): KeptRun => parseKept(readFileSync(path, "utf8")));
  if (read.ok) return { kept: read.value };
  if ((read.error as NodeJS.ErrnoException).code === "ENOENT") return {};
  return { fault: `${path} could not be read (${messageOf(read.error)})` };
}

function parseKept(text: string): KeptRun {
  const { since, bootId } = (JSON.parse(text) ?? {}) as Partial<KeptRun>;
  const isNamesBoot = typeof bootId === "string" || bootId === null;
  if (typeof since !== "number" || !isNamesBoot) throw new Error("it does not hold a start and a boot id");
  return { since, bootId };
}
