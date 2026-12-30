/** A command and every process it started (HEY-610): its descendants, and every process that carries the run's marker in its environment, since one whose parent has ended is no descendant any more. */
import type { ChildProcess } from "node:child_process";
import { readdirSync } from "node:fs";

import { attempt } from "../../../lib/attempt.ts";
import { descendantsOf, textOf } from "../../../suite-slots/suite-slot-record.ts";
import { parseStat } from "../../host-pressure/host-readings/run-processes.ts";
import type { Seen } from "./interrupted-command.types.ts";

const ENDED_STATE = /\) [ZX] [^)]*$/;

/** The processes of the command `child`, whose run is marked by the variable `marker`. Each look adds what has appeared, while its parent can still be asked. */
export class CommandTree {
  private readonly seen = new Map<number, Seen>();
  private readonly child: ChildProcess;
  private readonly marker: string | null;

  constructor(child: ChildProcess, marker: string | null) {
    this.child = child;
    this.marker = marker;
    this.look();
  }

  /** Whether the command, or anything it started, has not ended. */
  isLeft(): boolean {
    this.look();
    return (this.child.exitCode === null && this.child.signalCode === null) || this.alive().length > 0;
  }

  /** Send `signal` to the command and to each of its processes that is still there. */
  send(signal: NodeJS.Signals): void {
    this.child.kill(signal);
    for (const { pid } of this.alive()) {
      if (pid !== this.child.pid) attempt(() => process.kill(pid, signal));
    }
  }

  private alive(): Seen[] {
    return this.seen.values().filter(({ pid, started }) => startOf(pid) === started).toArray();
  }

  private look(): void {
    const roots = [this.child.pid, ...this.alive().map(({ pid }) => pid), ...markedBy(this.marker)].filter((pid) => pid !== undefined);
    const found = roots.flatMap((root) => [root, ...descendantsOf(root)]);
    for (const pid of found) this.note(pid);
  }

  private note(pid: number): void {
    const started = startOf(pid);
    if (started !== null && !this.seen.has(pid)) this.seen.set(pid, { pid, started });
  }
}

/** When the process `pid` started, or null when it has ended. */
function startOf(pid: number): number | null {
  const stat = textOf(`/proc/${pid}/stat`);
  return ENDED_STATE.test(stat) ? null : (parseStat(stat)?.started ?? null);
}

/** The processes, but this one, whose environment holds the variable `marker`; none with no marker, and none where there is no `/proc`. */
function markedBy(marker: string | null): number[] {
  if (marker === null) return [];
  const listed = attempt(() => readdirSync("/proc"));
  const names = listed.ok ? listed.value : [];
  const pids = names.filter((name) => /^\d+$/.test(name)).map(Number);
  return pids.filter((pid) => pid !== process.pid && textOf(`/proc/${pid}/environ`).split("\0").includes(marker));
}
