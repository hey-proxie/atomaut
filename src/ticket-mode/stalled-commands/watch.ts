// @ts-check
/**
 * The stalled command guard (HEY-367): a background command whose processes have used almost no CPU and whose output files have not grown for 10 minutes is told to its worker, once. Claude Code wakes a session only when its
 * background command ends, so a hung one never wakes it. It is handed the looks the jobserver already takes: no timer of its own, and no signal to any process.
 *
 * A COMMAND STANDS STILL from a baseline: the time, the CPU ticks of its tree and the size and modification time of its output files. The clock starts again when those files change, when the tree used more CPU since the
 * baseline than {@link GuardOptions.idleTicks} and {@link GuardOptions.idleShare} allow, and at every look at which it waits on purpose (`commands.ts`) or holds a process the board may not read, so those minutes are never counted against what comes after them.
 *
 * A FROZEN RUN IS FORGOTTEN while it is frozen: it uses no CPU because the board froze it. The guard keeps no file: a restarted instance starts the clocks again, and the run's log says what was already told.
 */
import { attemptAsync, messageOf } from "../../lib/attempt.ts";
import { groupBy } from "../../lib/group-by.ts";
import type { RunProcess } from "../host-pressure/run-processes.types.ts";
import type { HostSample, Sample } from "../host-pressure/sample.types.ts";
import { type Command, commandsOf, type Linked, messageFor, type Purposes, ticksOf, waitsOnPurpose } from "./commands.ts";

/** What became of one telling: `told`; `later`, the run does not wait on it now; `refused`, the pane or the transcript could not be used; `never`, there is nothing to tell of this command. */
export type Told = "told" | "later" | "refused" | "never";

/** What the guard is told to say: the background task it is about, and the line. */
export type StalledNotice = Readonly<{ task: string; text: string }>;

/** A file's size and modification time. */
export type FileState = Readonly<{ size: number; mtimeMs: number }>;

/** What the guard reads and does. `links` are the targets of a process's fd 1 and fd 2, and `fileState` is null for what is no regular file. */
export type GuardSeams = Readonly<{
  processes: (scopes: readonly string[]) => Promise<readonly RunProcess[]>;
  links: (pid: number) => Promise<readonly string[]>;
  fileState: (path: string) => Promise<FileState | null>;
  slotWaiters: () => readonly Readonly<{ pid: number; startTime: string }>[];
  fleetCommand: () => readonly string[];
  frozen: () => readonly string[];
  tell: (unit: string, notice: StalledNotice) => Promise<Told>;
  log: (line: string) => void;
}>;

/** The marks: how long still, how often looked at, the CPU that still counts as none (`idleTicks` plus `idleShare` of one core since the baseline), and how long after a refusal it asks again. A test shortens them; they are no host setting. */
export type GuardOptions = Readonly<{ stallAfterMs: number; lookEveryMs: number; idleTicks: number; idleShare: number; retryAfterMs: number }>;

const DEFAULT_OPTIONS: GuardOptions = { stallAfterMs: 10 * 60_000, lookEveryMs: 15_000, idleTicks: 60, idleShare: 0.01, retryAfterMs: 60_000 };

/** The kernel's clock ticks per second, which `/proc/<pid>/stat` counts CPU time in. */
const TICKS_PER_SECOND = 100;

/** Where a command's clock started. */
type Baseline = Readonly<{ since: number; ticks: number; files: string }>;

/** A command of a run, and where it stands. */
type Seen = Readonly<{ unit: string; command: Command; key: string; baseline: Baseline }>;

export class StalledCommands {
  readonly #seams: GuardSeams;
  readonly #options: GuardOptions;
  #baselines = new Map<string, Baseline>();
  #lookedAt = Number.NEGATIVE_INFINITY;
  readonly #done = new Set<string>();
  readonly #retryAt = new Map<string, number>();
  readonly #said = new Set<string>();
  #looking: Promise<void> | null = null;

  /** A guard that acts through `seams`, with `options` in place of the default marks. */
  constructor(seams: GuardSeams, options: Partial<GuardOptions> = {}) {
    this.#seams = seams;
    this.#options = { ...DEFAULT_OPTIONS, ...options };
  }

  /**
   * Take one look at the host, `sample`. Returns at once, so a slow `/proc`, mount or herdr holds up this guard alone and never the jobserver's look; a sample that comes while the guard still looks is left out.
   */
  onSample(sample: Sample): void {
    if (this.#looking !== null || "unavailable" in sample || sample.at - this.#lookedAt < this.#options.lookEveryMs) return;
    this.#lookedAt = sample.at;
    this.#looking = this.#guardedLook(sample).finally(() => {
      this.#looking = null;
    });
  }

  /** Settles when the look under way, if any, has ended. */
  settled(): Promise<void> {
    return this.#looking ?? Promise.resolve();
  }

  /** Look at `sample`. Never rejects: a look that fails is said once and costs nothing else. */
  async #guardedLook(sample: HostSample): Promise<void> {
    const looked = await attemptAsync(() => this.#look(sample));
    if (!looked.ok) this.#sayOnce(`could not look at the runs' commands: ${messageOf(looked.error).split("\n")[0]}`);
  }

  async #look(sample: HostSample): Promise<void> {
    const seen = await this.#read(sample);
    this.#baselines = new Map(seen.map(({ key, baseline }) => [key, baseline]));
    for (const each of seen) if (sample.at - each.baseline.since >= this.#options.stallAfterMs) await this.#tell(each, sample.at);
  }

  /** Every command of the runs of `sample` that are not frozen, with its baseline as of this look. */
  async #read(sample: HostSample): Promise<Seen[]> {
    const commands = await this.#commands(sample);
    const purposes = this.#purposes();
    return Promise.all(commands.map(async ({ unit, command }) => {
      const key = `${unit} ${command.root.pid}:${command.root.started}`;
      const now = { since: sample.at, ticks: ticksOf(command), files: await this.#filesOf(command) };
      return { unit, command, key, baseline: command.unknown || waitsOnPurpose(command, purposes) ? now : this.#baselineOf(this.#baselines.get(key), now) };
    }));
  }

  /** The commands of the runs of `sample` that are not frozen, each with its run's unit. */
  async #commands(sample: HostSample): Promise<Readonly<{ unit: string; command: Command }>[]> {
    const frozen = new Set(this.#seams.frozen());
    const scopes = sample.scopes.filter(({ unit }) => !frozen.has(unit)).map(({ scope }) => scope);
    const processes = await Promise.all((await this.#seams.processes(scopes)).map(async (process): Promise<Linked> => ({ process, links: await this.#seams.links(process.pid) })));
    return [...groupBy(processes, ({ process }) => process.unit)].flatMap(([unit, own]) => commandsOf(own).map((command) => ({ unit, command })));
  }

  /** What tells a wait that is meant from a hang, as of this look. */
  #purposes(): Purposes {
    const waiters = new Set(this.#seams.slotWaiters().map(({ pid, startTime }) => `${pid}:${startTime}`));
    return { fleetCommand: this.#seams.fleetCommand(), waitsForSlot: ({ pid, started }: RunProcess) => waiters.has(`${pid}:${started}`) };
  }

  /** `before` while nothing happened since it, else `now`. A sum of ticks that fell (a process left the tree) restarts nothing, and what is used from there is counted from the lower sum. */
  #baselineOf(before: Baseline | undefined, now: Baseline): Baseline {
    if (before === undefined || before.files !== now.files) return now;
    const allowed = this.#options.idleTicks + (this.#options.idleShare * TICKS_PER_SECOND * (now.since - before.since)) / 1_000;
    return now.ticks - before.ticks > allowed ? now : { ...before, ticks: Math.min(before.ticks, now.ticks) };
  }

  /** The regular files behind the stdout and stderr of every process of a command's `tree`, with their sizes and times, as one text. */
  async #filesOf({ tree }: Command): Promise<string> {
    const paths = [...new Set(tree.flatMap(({ links }) => links))].filter((path) => path.startsWith("/")).sort();
    const states = await Promise.all(paths.map(async (path) => ({ path, state: await this.#seams.fileState(path) })));
    return states.flatMap(({ path, state }) => (state === null ? [] : [`${path} ${state.size} ${state.mtimeMs}`])).join("\n");
  }

  /** Ask for the worker of the run of `unit` to be told of `command` at `now`, unless it was told, never can be, or a refusal is too recent: `key` names the command and `baseline` is since when it stands still. */
  async #tell({ unit, command, key, baseline }: Seen, now: number): Promise<void> {
    const task = `${unit} ${command.task}`;
    if (this.#done.has(key) || this.#done.has(task) || (this.#retryAt.get(key) ?? now) > now) return;
    const answer = await this.#seams.tell(unit, { task: command.task, text: messageFor(command, { since: baseline.since, now }) });
    if (answer === "refused") this.#retryAt.set(key, now + this.#options.retryAfterMs);
    if (answer === "told" || answer === "never") this.#done.add(key).add(task);
  }

  #sayOnce(line: string): void {
    if (this.#said.has(line)) return;
    this.#said.add(line);
    this.#seams.log(`stalled commands: ${line}`);
  }
}
