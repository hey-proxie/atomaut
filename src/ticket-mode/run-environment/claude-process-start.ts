/**
 * @file A leaf of ticket mode: when the Claude process in a run's pane started, read from `/proc`. Background work ends with its process, so the board gives
 * this time to `liveBackgroundWork` and work launched before it is not live (HEY-182). Only reads.
 */
import { readFile } from "node:fs/promises";

import { parseStat } from "../host-pressure/host-readings/run-processes.ts";
import type { HerdrAsync } from "../pool/pool-herdr.types.ts";
import type { PidTerminals } from "../terminals/index.types.ts";
import { terminalsOf } from "../terminals/terminals-of.ts";
import type { PaneClaudeStart, TextReader } from "./claude-process-start.types.ts";

/** Clock ticks a second on Linux (`getconf CLK_TCK`), as `/proc/<pid>/stat` counts a process's start. */
const TICKS_PER_SECOND = 100;

/**
 * {@link claudeStartOn} herdr, asked over `herdr` in the `herdrSession`; `read` is the seam for `/proc`.
 */
export function livePaneClaudeStart(herdr: HerdrAsync, herdrSession: string, read?: TextReader): PaneClaudeStart {
  const terminals = terminalsOf({ herdrCall: herdr, settings: { herdrSession } });
  return claudeStartOn(() => terminals, read);
}

/**
 * The machine's own read of when a pane's Claude process started: herdr names the pane's foreground `claude` process (`pane process-info`, asked once for a process: `pane-process.ts`), and `/proc` holds its start. Any failure is null.
 * `terminals` gives the run's terminals, asked at each read, and `read` is the seam for `/proc`.
 */
export function claudeStartOn(terminals: PidTerminals, read: TextReader = (path) => readFile(path, "utf8")): PaneClaudeStart {
  return async (pane) => {
    try {
      const pid = await terminals().claudePid(pane, read);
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
