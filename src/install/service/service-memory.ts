// @ts-check
/**
 * What the service manager is told about the board's memory (HEY-141, HEY-143): the slice every run's scope is in, and the OOM settings of the board's own services. NOTHING HERE CAPS MEMORY; the board's own instance and UI are only kept out of swap.
 *
 * THE BOARD IS NOT SWAPPED (HEY-249): on a host short of memory its pages went to disk and each request waited for them. A memory reservation (`MemoryMin`, `MemoryLow`) would do nothing, since every cgroup above reads 0 and the
 * kernel limits a child's protection to its parent's; `MemorySwapMax=0` needs no root and does reach the kernel.
 *
 * THE SCORE IS 100 AND NOT NEGATIVE, because a user manager cannot set one below its own: `-500` was measured to read back as `100`, so writing it would only look like protection. What protects
 * the board is the order, 100 (the board) < 200 (any other user process) < 500 (the processes of every pane the board's herdr holds).
 */
import type { ServiceName } from "../service.ts";

/** The slice every run's scope is in. systemd nests it under `agent.slice/agent-org.slice` by its name. */
export const RUNS_SLICE = "agent-org-runs.slice";

/** The slice's unit: it only groups the runs, so what they take together is counted in one place. */
export const RUNS_SLICE_TEXT = `[Unit]
Description=agent-org's ticket runs, accounted together

[Slice]
`;

/** The weights of everything the runs hold, against the default 100 of the board's own services (HEY-159). */
export const RUNS_CPU_WEIGHT = 25;
export const RUNS_IO_WEIGHT = 25;

/**
 * The slice that holds only what agent-org's `agent-org-*.slice` names put there: the runs' slice and the host tests' slice. THE WEIGHTS ARE ON IT AND NOT ON EACH RUN'S SCOPE: a weight only counts against siblings, and the board's
 * services are in `app.slice`, a sibling of this one, so this is the one level where a lower weight puts the runs behind the board.
 */
export const WEIGHTED_SLICE = "agent.slice";

/** The drop-in that sets the weights, in the user manager's directory for {@link WEIGHTED_SLICE}. A drop-in leaves the slice's own unit to systemd. */
export const RUNS_WEIGHTS_DROPIN = "agent.slice.d/50-agent-org-weights.conf";

export const RUNS_WEIGHTS_TEXT = `[Slice]
CPUWeight=${RUNS_CPU_WEIGHT}
IOWeight=${RUNS_IO_WEIGHT}
`;

/** The `systemctl` arguments that apply the weights to the slice while it runs, until the next boot. */
export const APPLY_WEIGHTS = ["--user", "set-property", "--runtime", WEIGHTED_SLICE, `CPUWeight=${RUNS_CPU_WEIGHT}`, `IOWeight=${RUNS_IO_WEIGHT}`];

/** What `start` and `update` print on a host whose user manager is not delegated the io controller: the weight is written and does nothing. */
export const IO_NOT_DELEGATED = `IOWeight=${RUNS_IO_WEIGHT} is written but has no effect: this host's user manager is not delegated the io controller. Until it is, the pressure watch is what stops a run's disk use.`;

/** The services whose own processes the kernel is to kill after any run's. */
const MEMORY_PROTECTED: readonly ServiceName[] = Object.freeze(["herdr", "instance", "ui"]);

/**
 * The `[Service]` lines of `name`'s memory settings, or "" for a service that has none. herdr also keeps running when the kernel kills one process in its cgroup: systemd's default stops the whole unit, and every
 * pane with it. PURE.
 */
export function memoryLines(name: ServiceName): string {
  if (!MEMORY_PROTECTED.includes(name)) return "";
  return name === "herdr" ? "OOMScoreAdjust=100\nOOMPolicy=continue" : "OOMScoreAdjust=100\nMemorySwapMax=0";
}
