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
 * AN ENDED CHILD IS OWED UNTIL IT IS REAPED (HEY-479): the kernel adds its bytes to its parent's figure when its process entry goes, not when it leaves `cgroup.procs`, so what the hold had read of it is taken off the parent only
 * once that entry has gone. What the figure has not grown by then is owed for one look more, as the child may have been reaped after the figure was read. That entry is the bound: a parent that never reaps is charged its own growth in
 * full, and one that ignores SIGCHLD, whose child goes at once and never adds its bytes, loses at most the two looks that settle it.
 * The hold reads nothing: who still stands is handed to {@link Hold.record} (`ended-children.ts`).
 *
 * AN UNREAD FIGURE IS UNKNOWN, NOT ZERO (HEY-460, `unread-processes.ts`): it adds nothing and leaves the last reading as it was, and the first reading of a process only ever seen unread is its baseline.
 */
import { present } from "../../lib/present.ts";
import { ticketKeyOf } from "../host-memory/words.ts";
import { choiceOf } from "./command-choice.ts";
import { CAUSE_SHARE, keyOf } from "./command-keys.ts";
import type { AmountOf, Cause, Choice, Counting, Ended, Family, HoldResource, Look, Owed, Passed, ProcessIdentity, Tally } from "./hold.types.ts";
import type { RunProcess } from "./run-processes.types.ts";
import { hasStat, isUnknown, unreadAtWork, withKnownStarts } from "./unread-processes.ts";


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
  #owed: readonly Owed[] = [];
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

  /** Whether the first look, which takes the baseline, is still to come and this hold takes ended children off their parents: those that had ended already are then listed for it. */
  get needsEndedBefore(): boolean {
    return !this.#baselined && this.#counting.reapedIntoParent;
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
   * The ended children that the next {@link Hold.record} of `processes` needs to know of: whether each still stands.
   *
   * @param processes the processes of all runs, as they were just read
   */
  awaited(processes: readonly RunProcess[]): ProcessIdentity[] {
    if (!this.#counting.reapedIntoParent) return [];
    const known = withKnownStarts(processes, this.#previous);
    const ended = this.#endedSince(new Map(known.map((process) => [keyOf(process), process])));
    return this.#owedAt(ended, known).map(({ child }) => child);
  }

  /**
   * Take a look at a held host: what `processes` have moved or used since the last look is added up.
   *
   * @param processes the processes of all runs, frozen ones included: a run left out here would be taken for newly born when it is seen again
   * @param look what else the look found
   */
  record(processes: readonly RunProcess[], look: Look): void {
    this.#frozen = look.frozen;
    this.#quiet = 0;
    this.#starts = look.starts;
    this.#recordKnown(this.#rekeyed(processes), look);
  }

  /** Add up what `processes`, each with its start time, have moved or used since the last look, with who is still `standing` and what had `endedBefore` the first one. */
  #recordKnown(processes: readonly RunProcess[], { standing, endedBefore }: Look): void {
    const guarded = guardedOf(processes);
    const alive = new Map(processes.map((process) => [keyOf(process), process]));
    const ended = this.#endedSince(alive);
    const reaped = this.#takeReaped(ended, processes, standing);
    for (const process of processes) this.#take(process, guarded, reaped.get(keyOf(process)) ?? 0);
    this.#keepEnded(ended, processes);
    this.#owe(endedBefore, alive);
    this.#previous = alive;
    this.#newestStart = Math.max(0, ...processes.map(({ started }) => started));
    this.#baselined = true;
  }

  /** Owe, to their parents, the children of `endedBefore` that are not among `alive`, having ended before the first look: what they moved cannot be read, so it is not bounded. */
  #owe(endedBefore: Look["endedBefore"], alive: ReadonlyMap<string, RunProcess>): void {
    const gone = endedBefore.filter(({ child }) => !alive.has(keyOf(child)));
    this.#owed = [...this.#owed, ...gone.map(({ child, parent }) => ({ child, heir: keyOf(parent), amount: Infinity }))];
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
    this.#tallies.set(keyOf(process), present(this.#tallies.get(unstarted), "the tally kept under the pid alone"));
    this.#tallies.delete(unstarted);
  }

  /** The processes of the last look that are not among `alive`, each with its tally. */
  #endedSince(alive: ReadonlyMap<string, RunProcess>): Ended[] {
    return [...this.#previous].filter(([key]) => !alive.has(key)).map(([key, process]) => ({ process, tally: present(this.#tallies.get(key), "the tally of a process that ended") }));
  }

  /**
   * What each of `processes` has had added to its figure by the children that have gone since it was last read, by its key: their last readings. It forgets what it answers: what the `ended` of this look and the ones owed before add up to stays owed only for those that are still `standing`.
   */
  #takeReaped(ended: readonly Ended[], processes: readonly RunProcess[], standing: ReadonlySet<string>): Map<string, number> {
    const reaped = new Map<string, number>();
    if (!this.#counting.reapedIntoParent) return reaped;
    const alive = new Set(processes.map(keyOf));
    const owed = this.#owedAt(ended, processes).filter(({ child }) => !alive.has(keyOf(child)));
    this.#owed = owed.filter(({ child }) => standing.has(keyOf(child)));
    for (const { child, heir, amount } of owed) if (!standing.has(keyOf(child))) reaped.set(heir, (reaped.get(heir) ?? 0) + amount);
    return reaped;
  }

  /** All that is owed to the living among `processes` once the `ended` of this look are gone from them: what was owed before, and what they owe. */
  #owedAt(ended: readonly Ended[], processes: readonly RunProcess[]): Owed[] {
    return [...this.#rehomed(ended, processes), ...this.#newlyOwed(ended, processes)];
  }

  /** What the `ended` of this look owe to the living among `processes`. */
  #newlyOwed(ended: readonly Ended[], processes: readonly RunProcess[]): Owed[] {
    const passed = passedUp(ended, processes, (tally) => (tally.last ?? 0) + tally.owed);
    return passed.filter(({ amount }) => amount > 0).map(({ child, heir, amount }) => ({ child, heir, amount }));
  }

  /**
   * What was owed before, each to a parent that still lives among `processes`. A parent that is among the `ended` may have reaped its child before it ended: the amount is then in its own figure, so it is owed to its living ancestor and
   * waits for the parent to be reaped.
   */
  #rehomed(ended: readonly Ended[], processes: readonly RunProcess[]): Owed[] {
    const family = familyOf(ended, processes);
    const gone = new Map(ended.map((each) => [keyOf(each.process), each]));
    return this.#owed.flatMap((owed) => {
      const parent = gone.get(owed.heir);
      if (parent === undefined) return owed;
      const top = topmostEnded(parent, family.ended);
      const heir = heirOf(top, family);
      return heir === undefined ? [] : { child: top.process, heir, amount: owed.amount };
    });
  }

  /** Keep, on the living ancestor among `processes` of each of the `ended`, what they added up to in the hold: the sum over its ended children, and the largest one. */
  #keepEnded(ended: readonly Ended[], processes: readonly RunProcess[]): void {
    const passed = passedUp(ended, processes, (tally) => tally.total + tally.endedSum);
    for (const each of passed) this.#keepChild(each);
  }

  #keepChild({ heir, amount }: Passed): void {
    const tally = present(this.#tallies.get(heir), "the tally of the living ancestor");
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

  /**
   * Add to `tally` what `reading` is above its last one, without what its ended children added: first what was owed before this look, then the `reaped` amounts. What the reading has not grown by of `reaped` is carried to the next look
   * only, so a child whose bytes never come does not hold its parent's count for good. A first reading is the baseline.
   */
  #add(tally: Tally, reading: number, reaped: number): void {
    const growth = tally.last === null ? 0 : reading - tally.last;
    const left = Math.max(0, growth - tally.owed - tally.carried);
    const carried = tally.last === null ? 0 : Math.max(0, reaped - left);
    Object.assign(tally, { total: tally.total + Math.max(0, left - reaped), last: reading, owed: 0, carried });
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
    const tally = { process, total: 0, last, owed: 0, carried: 0, ticks: null, ticksFrom: isBorn ? 0 : null, endedSum: 0, endedMax: 0, guarded: false };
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
    const tallyOf = (process: RunProcess): Tally => present(this.#tallies.get(keyOf(process)), "the tally of a recorded process");
    this.#unreadAtWork = unreadAtWork(this.#resource, known, tallyOf);
    this.#choice = this.#unreadAtWork.length > 0 ? null : choiceOf(this.#cause, { processes: known, tallyOf, stopped: this.#stopped, aboveStopped: this.#aboveStopped });
  }

  /**
   * Remember that the board stopped a choice of this hold, for as long as the hold lasts.
   *
   * @param stopped the {@link Hold.choice} the board stopped
   */
  markStopped(stopped: Choice): void {
    const { command, below, above } = stopped;
    for (const process of [command.process, ...below]) this.#stopped.add(keyOf(process));
    for (const key of above) this.#aboveStopped.add(key);
  }

  /**
   * Start the clocks again at `now`, and forget the reading of each process that cannot be read now: what it does before it is read again belongs to no window.
   *
   * @param now when the window starts
   */
  restartWindow(now: number): void {
    this.restartClocks(now);
    for (const tally of this.#tallies.values()) if (isUnknown(tally.process, this.#resource)) tally.last = null;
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
  const family = familyOf(ended, processes);
  const passed = new Map<Ended, Passed>();
  const add = (each: Ended): void => {
    const top = topmostEnded(each, family.ended);
    const heir = heirOf(top, family);
    if (heir !== undefined) passed.set(top, { child: top.process, heir, amount: (passed.get(top)?.amount ?? 0) + amountOf(each.tally) });
  };
  for (const each of ended) add(each);
  return passed.values().toArray();
}

/** The `ended` processes and the living `processes`, each by pid. PURE. */
function familyOf(ended: readonly Ended[], processes: readonly RunProcess[]): Family {
  return { ended: new Map(ended.map((each) => [each.process.pid, each])), living: new Map(processes.map((process) => [process.pid, keyOf(process)])) };
}

/** The key of the living parent of `top` in `family`, or undefined. PURE. */
const heirOf = (top: Ended, family: Family): string | undefined => family.living.get(top.process.ppid);

/** The highest of `gone` and its ancestors that is among `ended`. PURE. */
function topmostEnded(gone: Ended, ended: ReadonlyMap<number, Ended>): Ended {
  let top = gone;
  for (let parent = ended.get(top.process.ppid); parent !== undefined; parent = ended.get(top.process.ppid)) top = parent;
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
