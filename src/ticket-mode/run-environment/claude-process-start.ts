/**
 * @file A leaf of ticket mode: when the Claude process in a run's pane started, read from `/proc`. Background work ends with its process, so the board gives
 * this time to `liveBackgroundWork` and work launched before it is not live (HEY-182). Only reads.
 */
import { readFile } from "node:fs/promises";
import { parseStat } from "../host-pressure/run-processes.ts";
import { HERDR_CALL_MS } from "../pool/pool-herdr.ts";
import type { HerdrAsync } from "../pool/pool-herdr.types.ts";
import { claudePidOf } from "./run-env.ts";

/** The epoch ms the Claude process in a pane started, or null when it cannot be read: a read that fails says nothing about the work. */
export type PaneClaudeStart = (pane: string) => number | null | Promise<number | null>;

/** Clock ticks a second on Linux (`getconf CLK_TCK`), as `/proc/<pid>/stat` counts a process's start. */
const TICKS_PER_SECOND = 100;

/**
 * The machine's own read of when a pane's Claude process started: herdr names the pane's foreground `claude` process (`pane process-info`), and `/proc` holds its start. Any failure is null.
 * `herdr` asks herdr in the `herdrSession`, and `read` is the seam for `/proc`.
 */
export function livePaneClaudeStart(herdr: HerdrAsync, herdrSession: string, read: (path: string) => Promise<string> = (path) => readFile(path, "utf8")): PaneClaudeStart {
  return async (pane) => {
    try {
      const pid = claudePidOf(await herdr(["--session", herdrSession, "pane", "process-info", "--pane", pane], HERDR_CALL_MS));
      return pid === null ? null : claudeStartedAt(await read(`/proc/${pid}/stat`), await read("/proc/stat"));
    } catch {
      return null;
    }
  };
}

/**
 * The epoch ms a process started: the boot time `btime` of `procStat` (`/proc/stat`) plus the ticks after boot that `stat` (`/proc/<pid>/stat`) gives as its start. `ticksPerSecond` is the clock's tick rate. Null when either does not
 * parse. PURE.
 */
export function claudeStartedAt(stat: string, procStat: string, ticksPerSecond = TICKS_PER_SECOND): number | null {
  const started = parseStat(stat)?.started;
  const boot = /^btime (\d+)$/m.exec(procStat)?.[1];
  return started === undefined || boot === undefined ? null : Number(boot) * 1000 + (started * 1000) / ticksPerSecond;
}
