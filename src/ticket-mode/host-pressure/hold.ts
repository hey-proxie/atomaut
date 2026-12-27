// @ts-check
/**
 * A hold of the pressure watch (HEY-159): a stretch of looks at a host that is pressed on the disk or the CPU while a start waits. It keeps the looks' count of quiet ones, what each process of each run moved or used since the
 * hold began, and the cause named from that.
 *
 * A COMMAND THAT STARTS ONE CHILD AFTER ANOTHER (a loop, `xargs`, `make`) moves little itself (HEY-381): what an ended process added up to, with what its own ended children had, goes to its nearest living ancestor, which {@link Hold.choose}
 * reads. It is kept apart from the ancestor's own total, so a run's figure has it once.
 *
 * THE FIRST LOOK TAKES THE BASELINE and adds nothing: what a process had read before the hold is not the hold's. A process born later counts all it has done.
 *
 * AN UNREAD FIGURE IS UNKNOWN, NOT ZERO (HEY-460, `unread-processes.ts`): it adds nothing and leaves the last reading as it was, and the first reading of a process only ever seen unread is its baseline.
 */
import { ticketKeyOf } from "../host-memory/words.ts";
import { choiceOf } from "./command-choice.ts";
import { CAUSE_SHARE, keyOf } from "./command-keys.ts";
import { hasStat, isUnknown, unreadAtWork, withKnownStarts } from "./unread-processes.ts";
import type { RunProcess } from "./run-processes.types.ts";
import type { HoldResource, Counting, Tally, Ended, Cause, Choice, Passed, AmountOf } from "./hold.types.ts";


export { CAUSE_SHARE, keyOf } from "./command-keys.ts";

/** The longest a command is kept in a message or an event. */
const COMMAND_MAX = 160;

/** `command` as it is kept in a message or an event. PURE. */
export const clip = (command: string): string => (command.length > COMMAND_MAX ? command.slice(0, COMMAND_MAX) : command);

/** What the run of `unit` is called: its ticket's key, else the unit. PURE. */
export const nameOf = (unit: string): string => ticketKeyOf({ unit }) ?? unit;





export class Hold {
  readonly #resource: HoldResource;
  readonly #tallies = new Map<string, Tally>();
  #since: number;
  #starts = 0;
  #cause: Cause | null = null;
  #choice: Choice | null = null;
  #unreadAtWork: readonly RunProcess[] = [];
  readonly #stopped = new Set<string>();
  readonly #aboveStopped = new Set<string>();
  #quiet = 0;
  #baselined = false;
  #newestStart = 0;
  #frozen: ReadonlySet<string> = new Set();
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

  get choice(): Choice | null {
    return this.#choice;
  }

  /** The unread processes at work that kept the last {@link Hold.choose} from choosing. */
  get unreadAtWork(): readonly RunProcess[] {
    return this.#unreadAtWork;
  }

  /** Count a look with no hold, and answer how many in a row there have been. */
  countQuiet(): number {
    this.#quiet += 1;
    return this.#quiet;
  }

  /**
   * Take a look at a held host: `starts` wait, and what `processes` have moved or used since the last look is added up.
   *
   * @param processes the processes of all runs, frozen ones included: a run left out here would be taken for newly born when it is seen again
   * @param starts how many starts wait on the host
   * @param frozen the units of the frozen runs: a parent among them has reaped nothing yet, so what its ended children added is owed until it is thawed
   */
  record(processes: readonly RunProcess[], starts: number, frozen: ReadonlySet<string> = new Set()): void {
    this.#frozen = frozen;
    this.#quiet = 0;
    this.#starts = starts;
    this.#recordKnown(this.#rekeyed(processes));
  }

  /** Add up what `processes`, each with its start time, have moved or used since the last look. */
  #recordKnown(processes: readonly RunProcess[]): void {
    const guarded = guardedOf(processes);
    const alive = new Map(processes.map((process) => [keyOf(process), process]));
    const ended = this.#endedSince(alive);
    const reaped = this.#reapedBy(ended, processes);
    for (const process of processes) this.#take(process, guarded, reaped.get(keyOf(process)) ?? 0);
    this.#keepEnded(ended, processes);
    this.#previous = alive;
    this.#newestStart = Math.max(0, ...processes.map(({ started }) => started));
    this.#baselined = true;
  }

  /** `processes` with their start times, what is kept of one whose start time was not known at the last look moved to its key. */
  #rekeyed(processes: readonly RunProcess[]): RunProcess[] {
    const known = withKnownStarts(processes, this.#previous);
    const previous = new Map(this.#previous);
    for (const process of known) this.#moveUnstarted(previous, process);
    this.#previous = previous;
    return known;
  }

  /** Move the tally kept of `process` under its pid alone to its key, now that its start time is known, and take that entry out of the `previous` look's processes, so it does not count as ended. */
  #moveUnstarted(previous: Map<string, RunProcess>, process: RunProcess): void {
    const unstarted = keyOf({ pid: process.pid, started: 0 });
    if (process.started === 0 || !previous.has(unstarted)) return;
    previous.delete(unstarted);
    this.#tallies.set(keyOf(process), this.#tallies.get(unstarted)!);
    this.#tallies.delete(unstarted);
  }

  /** The processes of the last look that are not among `alive`, each with its tally. */
  #endedSince(alive: ReadonlyMap<string, RunProcess>): Ended[] {
    return [...this.#previous].filter(([key]) => !alive.has(key)).map(([key, process]) => ({ process, tally: this.#tallies.get(key)! }));
  }

  /** What each of `processes` has had added to its figure by the `ended` children, by its key: their last readings. */
  #reapedBy(ended: readonly Ended[], processes: readonly RunProcess[]): Map<string, number> {
    const reaped = new Map<string, number>();
    if (!this.#counting.reapedIntoParent) return reaped;
    const passed = passedUp(ended, processes, (tally) => (tally.last ?? 0) + tally.owed);
    for (const { heir, amount } of passed) reaped.set(heir, (reaped.get(heir) ?? 0) + amount);
    return reaped;
  }

  /** Keep, on the living ancestor among `processes` of each of the `ended`, what they added up to in the hold: the sum over its ended children, and the largest one. */
  #keepEnded(ended: readonly Ended[], processes: readonly RunProcess[]): void {
    const passed = passedUp(ended, processes, (tally) => tally.total + tally.endedSum);
    for (const each of passed) this.#keepChild(each);
  }

  #keepChild({ heir, amount }: Passed): void {
    const tally = this.#tallies.get(heir)!;
    tally.endedSum += amount;
    tally.endedMax = Math.max(tally.endedMax, amount);
  }

  #take(process: RunProcess, guarded: ReadonlySet<string>, reaped: number): void {
    const key = keyOf(process);
    const tally = this.#tallies.get(key) ?? this.#open(key, process);
    if (tally.process.unread !== process.unread) tally.process = process;
    if (isUnknown(process, this.#resource) || this.#isYetToReap(process, tally.owed + reaped)) tally.owed += reaped;
    else this.#add(tally, this.#counting.of(process), reaped);
    this.#keepTicks(tally, process);
    tally.guarded = guarded.has(key);
  }

  /** Whether `process` is frozen with `amount` of its ended children's still to come into its figure. */
  #isYetToReap(process: RunProcess, amount: number): boolean {
    return amount > 0 && this.#frozen.has(process.unit);
  }

  /** Add to `tally` what `reading` is above its last one, without the `reaped` amounts its ended children added. A first reading is the baseline. */
  #add(tally: Tally, reading: number, reaped: number): void {
    const added = tally.last === null ? 0 : Math.max(0, reading - tally.last - reaped - tally.owed);
    Object.assign(tally, { total: tally.total + added, last: reading, owed: 0 });
  }

  /** Keep on `tally` the CPU ticks of `process`, when its `stat` was read. */
  #keepTicks(tally: Tally, process: RunProcess): void {
    if (!hasStat(process)) return;
    const ticks = process.cpuTicks + process.reapedTicks;
    Object.assign(tally, { ticks, ticksFrom: tally.ticksFrom ?? ticks });
  }

  /**
   * A tally under `key` for `process`, first seen. After the first look, its figure counts from nothing when it can be read. Its CPU ticks do so only when it was born since the last look, that is, started after all of that look: an
   * older one, as one that look could not read, has its ticks taken from here.
   */
  #open(key: string, process: RunProcess): Tally {
    const isAfterFirstLook = this.#baselined;
    const isBorn = isAfterFirstLook && process.started > this.#newestStart;
    const last = isAfterFirstLook && !isUnknown(process, this.#resource) ? 0 : null;
    const tally = { process, total: 0, last, owed: 0, ticks: null, ticksFrom: isBorn ? 0 : null, endedSum: 0, endedMax: 0, guarded: false };
    this.#tallies.set(key, tally);
    return tally;
  }

  /**
   * Name the cause at this look: the run that added up to at least {@link CAUSE_SHARE} of all runs' total (the largest, when none did), with its heaviest running command that may be stopped, and none when that one is unread: the board's signal to it would be refused.
   *
   * @param processes the processes that run now, of which a command may be stopped
   * @param leftOut the units of the runs that are not compared: what they added up to is neither a figure nor a part of all runs' total
   */
  nameCause(processes: readonly RunProcess[], leftOut: ReadonlySet<string> = new Set()): void {
    const totals = new Map<string, number>();
    for (const { process, total } of this.#tallies.values()) if (!leftOut.has(process.unit)) totals.set(process.unit, (totals.get(process.unit) ?? 0) + total);
    this.#cause = causeOf(totals, this.#commandsOf(withKnownStarts(processes, this.#previous)));
  }

  /** The tallies of those of `processes` that may be stopped, heaviest first. */
  #commandsOf(processes: readonly RunProcess[]): Tally[] {
    const alive = new Set(processes.map(keyOf));
    return this.#tallies.values().filter((tally) => !tally.guarded && tally.total > 0 && alive.has(keyOf(tally.process))).toArray().toSorted((a, b) => b.total - a.total);
  }

  /**
   * Choose what to stop for the cause {@link Hold.nameCause} named (see `command-choice.ts`): nothing while an unread process is at work, since what it did is not known.
   *
   * @param processes the processes that run now
   */
  choose(processes: readonly RunProcess[]): void {
    const known = withKnownStarts(processes, this.#previous);
    const tallyOf = (process: RunProcess): Tally => this.#tallies.get(keyOf(process))!;
    this.#unreadAtWork = unreadAtWork(this.#resource, known, tallyOf);
    this.#choice = this.#unreadAtWork.length > 0 ? null : choiceOf(this.#cause, { processes: known, tallyOf, stopped: this.#stopped, aboveStopped: this.#aboveStopped });
  }

  /** Remember that the board stopped the {@link Hold.choice}, for as long as the hold lasts. */
  markStopped(): void {
    const { command, below, above } = this.#choice!;
    for (const process of [command.process, ...below]) this.#stopped.add(keyOf(process));
    for (const key of above) this.#aboveStopped.add(key);
  }

  /**
   * Start the clocks again at `now`: what the processes added up to is forgotten, and each reading stays the baseline of the next look.
   *
   * @param now when the clocks start again
   */
  restartClocks(now: number): void {
    this.#since = now;
    this.#cause = null;
    this.#choice = null;
    this.#unreadAtWork = [];
    for (const tally of this.#tallies.values()) Object.assign(tally, { total: 0, endedSum: 0, endedMax: 0, ticksFrom: tally.ticks });
  }
}

/**
 * What passes to the living from the `ended` processes: those that ended below one another are one child, the topmost, of its nearest ancestor among `processes`, and pass to none when it has none there. PURE.
 *
 * @param ended the processes that ended, as they were last seen, each with its tally
 * @param processes the processes that live
 * @param amountOf what of an ended process's tally passes
 */
function passedUp(ended: readonly Ended[], processes: readonly RunProcess[], amountOf: AmountOf): Passed[] {
  const living = new Map(processes.map((process) => [process.pid, keyOf(process)]));
  const endedByPid = new Map(ended.map((each) => [each.process.pid, each]));
  const passed = new Map<Ended, Passed>();
  const add = (each: Ended): void => {
    const top = topmostEnded(each, endedByPid);
    const heir = living.get(top.process.ppid);
    if (heir !== undefined) passed.set(top, { heir, amount: (passed.get(top)?.amount ?? 0) + amountOf(each.tally) });
  };
  for (const each of ended) add(each);
  return passed.values().toArray();
}

/** The highest of `gone` and its ancestors that is among `ended`. PURE. */
function topmostEnded(gone: Ended, ended: ReadonlyMap<number, Ended>): Ended {
  let top = gone;
  while (ended.has(top.process.ppid)) top = ended.get(top.process.ppid)!;
  return top;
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
  const all = totals.values().reduce((sum, each) => sum + each, 0);
  const [largest] = totals.entries().toArray().toSorted((a, b) => b[1] - a[1]);
  if (largest === undefined || all === 0) return null;
  const [unit, figure] = largest;
  const share = figure / all;
  const heaviest = commands.find((tally) => tally.process.unit === unit);
  const command = share < CAUSE_SHARE || heaviest?.process.unread === true ? null : (heaviest ?? null);
  return { unit, figure, share, command };
}
