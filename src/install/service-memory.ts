// @ts-check
/**
 * What the service manager is told about the board's memory (HEY-141, HEY-143): the slice every run's scope is in, and the OOM settings of the board's own services. NOTHING HERE CAPS MEMORY
 *
 * THE SCORE IS 100 AND NOT NEGATIVE, because a user manager cannot set one below its own: `-500` was measured to read back as `100`, so writing it would only look like protection. What protects
 * the board is the order, 100 (the board) < 200 (any other user process) < 500 (the processes of every pane the board's herdr holds).
 */
import type { ServiceName } from "./service.ts";

/** The slice every run's scope is in. systemd nests it under `agent.slice/agent-org.slice` by its name. */
export const RUNS_SLICE = "agent-org-runs.slice";

/** The slice's unit: it only groups the runs, so what they take together is counted in one place. */
export const RUNS_SLICE_TEXT = `[Unit]
Description=agent-org's ticket runs, accounted together

[Slice]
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
