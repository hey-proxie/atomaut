// @ts-check
/**
 * A hold of the pressure watch (HEY-159): a stretch of looks at a host that is pressed on the disk or the CPU while a start waits. It keeps the looks' count of quiet ones, what each process of each run moved or used since the
 * hold began, and the cause named from that.
 *
 * THE FIRST LOOK TAKES THE BASELINE and adds nothing: what a process had read before the hold is not the hold's. A process born later counts all it has done.
 */
import { ticketKeyOf } from "../host-memory/words.ts";
import type { RunProcess } from "./run-processes.ts";

export type HoldResource = "io" | "cpu";

/** The share of all runs' total that a run needs to be named the cause. */
export const CAUSE_SHARE = 0.5;

/** The longest a command is kept in a message or an event. */
const COMMAND_MAX = 160;

/** `command` as it is kept in a message or an event. PURE. */
export const clip = (command: string): string => (command.length > COMMAND_MAX ? command.slice(0, COMMAND_MAX) : command);

/** What the run of `unit` is called: its ticket's key, else the unit. PURE. */
export const nameOf = (unit: string): string => ticketKeyOf({ unit }) ?? unit;

/**
 * Which figure of a process a hold adds up, in place of the one of its resource. With `reapedIntoParent` the kernel adds a child's figure to its parent's when the child is reaped, as `/proc/<pid>/io` does: what the hold had already
 * read of an ended child is then taken off the nearest ancestor that lives, so it is not counted twice and what the child did before the hold is not the hold's.
 */
export type Counting = Readonly<{ of: (process: RunProcess) => number; reapedIntoParent: boolean }>;

/** What one process has added up to in a hold: the process, the total, the reading at the previous look (so a look adds only what is new), and whether it is the pane's shell or the agent, which are never stopped. */
export type Tally = { readonly process: RunProcess; total: number; last: number; guarded: boolean };

/** A process that ended: as it was last seen, and its last reading. */
type Ended = Readonly<{ process: RunProcess; last: number }>;

/** The run named for a hold: its unit, what its processes added up to, its share of all runs', and its heaviest command (null when the share is under half, or none runs that may be stopped). */
export type Cause = Readonly<{ unit: string; figure: number; share: number; command: Tally | null }>;

export class Hold {
  readonly #resource: HoldResource;
  readonly #tallies = new Map<string, Tally>();
  #since: number;
  #starts = 0;
  #cause: Cause | null = null;
  #quiet = 0;
  #baselined = false;
  readonly #counting: Counting;
  #previous: ReadonlyMap<string, RunProcess> = new Map();

  /**
   * A hold begun at `since` on `resource`.
   *
   * THE RESOURCE'S OWN FIGURE IS CORRECTED FOR REAPED CHILDREN ON THE DISK ONLY (HEY-351): `/proc/<pid>/io` of a parent gains the bytes of each child it reaps, while `/proc/<pid>/stat` keeps a child's CPU time apart, in
   * `cutime` and `cstime`, which are not read. Correcting CPU would take a parent's own use off it.
   *
   * @param since when the hold began
   * @param resource what holds starts
   * @param counting the figure to add up, when it is not the resource's own
   */
  constructor(since: number, resource: HoldResource, counting?: Counting) {
    this.#since = since;
    this.#resource = resource;
    this.#counting = counting ?? { of: (process) => (resource === "io" ? process.diskBytes : process.cpuTicks), reapedIntoParent: resource === "io" };
  }

  get since(): number {
    return this.#since;
  }

  get resource(): HoldResource {
    return this.#resource;
  }

  get starts(): number {
    return this.#starts;
  }

  get cause(): Cause | null {
    return this.#cause;
  }

  /** Count a look with no hold, and answer how many in a row there have been. */
  countQuiet(): number {
    this.#quiet += 1;
    return this.#quiet;
  }

  /**
   * Take a look at a held host: `starts` wait, and what `processes` have moved or used since the last look is added up.
   *
   * @param processes the processes of the runs that are not frozen
   * @param starts how many starts wait on the host
   */
  record(processes: readonly RunProcess[], starts: number): void {
    this.#quiet = 0;
    this.#starts = starts;
    const guarded = guardedOf(processes);
    const alive = new Map(processes.map((process) => [keyOf(process), process]));
    const reaped = this.#reapedBy(processes, alive);
    for (const process of processes) this.#take(process, guarded, reaped.get(keyOf(process)) ?? 0);
    this.#previous = alive;
    this.#baselined = true;
  }

  /** What each of `processes` has had added to its figure by children that ended since the last look, by its key: their last readings. `alive` are the same processes by key. */
  #reapedBy(processes: readonly RunProcess[], alive: ReadonlyMap<string, RunProcess>): Map<string, number> {
    if (!this.#counting.reapedIntoParent) return new Map();
    const ended = [...this.#previous].filter(([key]) => !alive.has(key)).map(([key, process]) => ({ process, last: this.#tallies.get(key)!.last }));
    return passedUp(ended, processes);
  }

  #take(process: RunProcess, guarded: ReadonlySet<string>, reaped: number): void {
    const key = keyOf(process);
    const reading = this.#counting.of(process);
    const tally = this.#tallies.get(key) ?? this.#open(key, process, reading);
    tally.total += Math.max(0, reading - tally.last - reaped);
    tally.last = reading;
    tally.guarded = guarded.has(key);
  }

  #open(key: string, process: RunProcess, reading: number): Tally {
    const tally = { process, total: 0, last: this.#baselined ? 0 : reading, guarded: false };
    this.#tallies.set(key, tally);
    return tally;
  }

  /**
   * Name the cause at this look: the run that added up to at least {@link CAUSE_SHARE} of all runs' total (the largest, when none did), with its heaviest running command that may be stopped.
   *
   * @param processes the processes that run now, of which a command may be stopped
   * @param leftOut the units of the runs that are not compared: what they added up to is neither a figure nor a part of all runs' total
   */
  nameCause(processes: readonly RunProcess[], leftOut: ReadonlySet<string> = new Set()): void {
    const totals = new Map<string, number>();
    for (const { process, total } of this.#tallies.values()) if (!leftOut.has(process.unit)) totals.set(process.unit, (totals.get(process.unit) ?? 0) + total);
    this.#cause = causeOf(totals, this.#commandsOf(processes));
  }

  /** The tallies of those of `processes` that may be stopped, heaviest first. */
  #commandsOf(processes: readonly RunProcess[]): Tally[] {
    const alive = new Set(processes.map(keyOf));
    return [...this.#tallies.values()].filter((tally) => !tally.guarded && tally.total > 0 && alive.has(keyOf(tally.process))).sort((a, b) => b.total - a.total);
  }

  /**
   * Start the clocks again at `now`: what the processes added up to is forgotten, and each reading stays the baseline of the next look.
   *
   * @param now when the clocks start again
   */
  restartClocks(now: number): void {
    this.#since = now;
    this.#cause = null;
    for (const tally of this.#tallies.values()) tally.total = 0;
  }
}

/**
 * A process by its pid and start time, so a pid another process reused is another key. PURE.
 *
 * @param process the process, by `pid` and `started`
 * @param process.pid its pid
 * @param process.started its start time
 */
export const keyOf = ({ pid, started }: Readonly<{ pid: number; started: number }>): string => `${pid}:${started}`;

/**
 * What passed to each living process from the `ended` ones, by its key: the last reading of each ended process goes to its nearest ancestor among `processes`, and to none when it has none there. PURE.
 *
 * @param ended the processes that ended, as they were last seen, each with its last reading
 * @param processes the processes that live
 */
function passedUp(ended: readonly Ended[], processes: readonly RunProcess[]): Map<string, number> {
  const living = new Map(processes.map((process) => [process.pid, keyOf(process)]));
  const endedByPid = new Map(ended.map((each) => [each.process.pid, each]));
  const passed = new Map<string, number>();
  for (const each of ended) {
    const heir = living.get(livingAncestor(each, endedByPid));
    if (heir !== undefined) passed.set(heir, (passed.get(heir) ?? 0) + each.last);
  }
  return passed;
}

/** The pid of the first ancestor of the process of `gone` that is not itself among `ended`. PURE. */
function livingAncestor(gone: Ended, ended: ReadonlyMap<number, Ended>): number {
  let { ppid } = gone.process;
  while (ended.has(ppid)) ppid = ended.get(ppid)!.process.ppid;
  return ppid;
}

/**
 * The processes of each run that are never stopped: its pane's shell (a process of its own scopes, not a heavy command's, whose parent is outside them) and the agent (the shell's direct child). PURE.
 *
 * @param processes the processes of all runs
 */
function guardedOf(processes: readonly RunProcess[]): Set<string> {
  const own = processes.filter(({ budget }) => !budget);
  const pids = new Set(own.map(({ unit, pid }) => `${unit}:${pid}`));
  const shells = own.filter(({ unit, ppid }) => !pids.has(`${unit}:${ppid}`));
  const shellPids = new Set(shells.map(({ unit, pid }) => `${unit}:${pid}`));
  const agents = own.filter(({ unit, ppid }) => shellPids.has(`${unit}:${ppid}`));
  return new Set([...shells, ...agents].map(keyOf));
}

/**
 * The cause of a hold, from what each run added up to (`totals`, by unit) and the `commands` that may be stopped, heaviest first. PURE.
 *
 * @param totals what each run's processes added up to, by its unit
 * @param commands the processes that may be stopped
 */
function causeOf(totals: ReadonlyMap<string, number>, commands: readonly Tally[]): Cause | null {
  const all = [...totals.values()].reduce((sum, each) => sum + each, 0);
  const [largest] = [...totals].sort((a, b) => b[1] - a[1]);
  if (largest === undefined || all === 0) return null;
  const [unit, figure] = largest;
  const share = figure / all;
  const command = share < CAUSE_SHARE ? null : (commands.find((tally) => tally.process.unit === unit) ?? null);
  return { unit, figure, share, command };
}
