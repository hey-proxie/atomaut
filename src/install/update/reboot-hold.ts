// @ts-check
/**
 * The record that holds the board's starts while a drained kernel reboot waits (HEY-344). `host-kernel.ts --reboot` writes it and the pool reads it. It ends by itself, at `until` or at the next boot, so
 * a killed reboot process cannot hold the board for long. It is not `update-drain.json`: the update clears that one on its own timer, and its deadline stops live runs, which a reboot never does.
 */
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeAtomic } from "../write-atomic.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";

/** `since` and `until` are epoch ms; `bootId` is the boot the hold was written in. */
export type RebootHold = Readonly<{ since: number; until: number; bootId: string }>;
export type RebootHoldRead = Readonly<{ kind: "none" }> | Readonly<{ kind: "held"; hold: RebootHold }> | Readonly<{ kind: "unreadable"; why: string }>;
/** What the reboot holds the board's starts with: `write` THROWS when the hold cannot be written. */
export type HoldStore = Readonly<{ write: (since: number, until: number) => void; clear: () => void }>;

export const rebootHoldPath = (stateDir: string): string => join(stateDir, "tickets", "reboot-hold.json");

/** This boot's id, from the kernel; null off Linux. */
export function readBootId(): string | null {
  try { return readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim() || null; } catch { return null; }
}

export function readRebootHold(path: string): RebootHoldRead {
  const parsed = attempt((): unknown => JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.ok) {
    if ((parsed.error as NodeJS.ErrnoException).code === "ENOENT") return { kind: "none" };
    return { kind: "unreadable", why: `${path} cannot be read: ${messageOf(parsed.error)}` };
  }
  const { since, until, bootId } = (parsed.value ?? {}) as Partial<RebootHold>;
  if (typeof since !== "number" || typeof until !== "number" || typeof bootId !== "string") return { kind: "unreadable", why: `${path} does not hold a start, an end and a boot id` };
  return { kind: "held", hold: { since, until, bootId } };
}

/** Whether `hold` still stands at `now` in the boot `bootId`. PURE. */
export const holdStands = (hold: RebootHold, now: number, bootId: string | null): boolean => now < hold.until && hold.bootId === bootId;

/**
 * The hold in the state directory `stateDir` names, written for the boot `bootId` names. A write with either unknown throws: a hold nothing would honour is no hold.
 */
export function rebootHoldStore({ stateDir, bootId }: Readonly<{ stateDir: () => string | null; bootId: () => string | null }>): HoldStore {
  const path = (): string => holdPathIn(stateDir());
  return {
    write: (since, until) => writeHold(path(), { since, until, bootId: bootId() }),
    clear: () => rmSync(path(), { force: true }),
  };
}

function holdPathIn(stateDir: string | null): string {
  if (stateDir === null) throw new Error("the host file's ticket settings cannot be read, so the state directory is unknown");
  return rebootHoldPath(stateDir);
}

function writeHold(path: string, { since, until, bootId }: Readonly<{ since: number; until: number; bootId: string | null }>): void {
  if (bootId === null) throw new Error("this boot's id cannot be read");
  writeAtomic(path, `${JSON.stringify({ since, until, bootId })}\n`, 0o644);
}
