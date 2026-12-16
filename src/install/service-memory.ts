// @ts-check
/**
 * What the service manager is told so one run's memory never takes the board with it (HEY-141): the slice every run's scope is in, and the OOM settings of the board's own services
 *
 * THE SCORE IS 100 AND NOT NEGATIVE, because a user manager cannot set one below its own: `-500` was measured to read back as `100`, so writing it would only look like protection. What protects
 * the board is the order, 100 (the board) < 200 (any other user process) < 500 (the processes of every pane the board's herdr holds), and the caps: each run's own (`ticket-mode/run-scope/`) and this slice's on all of them together.
 */
import type { ServiceName } from "./service.ts";

/** The slice every run's scope is in. systemd nests it under `agent.slice/agent-org.slice` by its name. */
export const RUNS_SLICE = "agent-org-runs.slice";

/** The slice's unit: all runs together stop short of the host's memory, with no swap to thrash in, which leaves the rest to herdr, the reviewers, the instance, the ui and sshd. */
export const RUNS_SLICE_TEXT = `[Unit]
Description=agent-org's ticket runs, capped together below the host's memory

[Slice]
MemoryMax=80%
MemorySwapMax=0
`;

/** The services whose own processes the kernel is to kill after any run's. */
const MEMORY_PROTECTED: readonly ServiceName[] = Object.freeze(["herdr", "instance", "ui"]);

/**
 * The `[Service]` lines of `name`'s memory settings, or "" for a service that has none. herdr also keeps running when the kernel kills one process in its cgroup: systemd's default stops the whole unit, and every
 * pane with it. PURE.
 */
export function memoryLines(name: ServiceName): string {
  if (!MEMORY_PROTECTED.includes(name)) return "";
  return name === "herdr" ? "OOMScoreAdjust=100\nOOMPolicy=continue" : "OOMScoreAdjust=100";
}
