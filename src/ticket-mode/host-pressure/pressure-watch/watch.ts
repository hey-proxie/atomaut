// @ts-check
/**
 * The pressure watch (HEY-159): when the disk or the CPU holds starts for long, the board names the run that causes it and then stops that run's one heavy command. Memory is `Relief`'s (HEY-143) and is left alone.
 *
 * A HOLD is a stretch of looks at a host that is pressed on the disk (io full at the `pressure` mark) or the CPU (cpu some at the `busy` mark, judged as `state.ts` judges it, HEY-451, less the waiting a quota explains, `quota-wait.ts`, HEY-624), while at least one start waits on the host, and memory is not what presses. It ends
 * after {@link QUIET_LOOKS} looks in a row without one, so a dip of one look does not reset the clocks. While it lasts, each look adds up what each process moved on the disk (or used of the CPU) since the hold began.
 *
 * AT 5 MIN THE CAUSE IS NAMED, in a board signal: the run whose processes add up to at least half of all runs' total. When no run has half, the signal says so and nothing is stopped: stopping one of several equal runs would not end
 * the hold. AT 10 MIN THE RUN'S HEAVIEST COMMAND IS STOPPED: SIGTERM, and SIGKILL after {@link KILL_AFTER_MS} if it lives. A command is a process that is neither the pane's shell (the scope process whose parent is outside the run's scopes)
 * nor the agent (its direct child): they are protected by their place in the process tree, not by their name, so the rule holds for any agent. Each process is read again by pid and start time before each signal, so a pid another process
 * has reused is never signalled. The run goes on: its agent's tool call fails, and the worker is told why.
 *
 * WHAT THE BOARD MAY NOT READ IS UNKNOWN (HEY-460): on a disk hold with an unread process at work, and on a CPU hold with a process whose `stat` is refused, no run is named and nothing is stopped, and the signal says why. An unread
 * process is never the command stopped.
 *
 * A LOOP IS STOPPED WITH WHAT RUNS BELOW IT (HEY-381): when no one process moved the bytes but the successive children of one did, or the board already stopped a command below it in this hold, that parent gets SIGTERM first, so it
 * starts no more, then each process below it. Otherwise the one command is stopped alone. `Hold.choose` says which it is.
 *
 * A FROZEN RUN IS READ AND NOT ACTED ON (HEY-464): its processes are recorded at each look, so a thawed one adds only what is new, and no command of it is named or stopped while it is frozen.
 *
 * A STALL THE BOARD CAUSES ITSELF IS NO HOLD (HEY-274): nothing waits for it, and no run's command is stopped for it. `board-load` lists it.
 *
 * BEFORE ANY OF THAT, AT 20 s, AND WHETHER OR NOT A START WAITS, the run that reads most of a pressed disk is told (HEY-326, `read-notice.ts`). Nothing is stopped for that.
 *
 * THE WATCH KEEPS NO FILE: a restarted instance starts the clocks again, so at worst it waits 10 min more. A stopped command leaves nothing to undo, unlike a freeze.
 */
import { attempt, attemptAsync, messageOf } from "../../../lib/attempt.ts";
import { forgetIfLost } from "../../../lib/state-files/kept-writes.ts";
import { boardSignalsPath, setSignals } from "../../board-signals/store.ts";
import type { BoardSignal } from "../../board-signals/store.types.ts";
import { ticketKeyOf } from "../../host-memory/words.ts";
import { gigabytes } from "../../jobserver/budget.ts";
import { shownCommand } from "../../stalled-commands/commands.ts";
import type { RunProcess } from "../host-readings/run-processes.types.ts";
import type { HostSample, Sample } from "../sample.types.ts";
import { CPU_SOME_MARK, IO_FULL_MARK, isMemoryPressed } from "../state.ts";
import type { SetAside } from "../state.types.ts";
import { CAUSE_SHARE, Hold } from "./hold.ts";
import type { Choice, HoldResource, ProcessIdentity } from "./hold.types.ts";
import { nameOf } from "./hold/message-words.ts";
import { stallBeyondQuota } from "./quota-wait.ts";
import { NOTICE_AFTER_MS, ReadNotice } from "./read-notice.ts";
import { recordLook } from "./record-look.ts";
import type { CommandStopped, KillTarget, Part, WatchOptions, WatchSeams } from "./watch.types.ts";

/** The looks without pressure in a row that end a hold (15 s at one look in 5 s): the rule `state.ts` leaves `pressure` by. */
export const QUIET_LOOKS = 3;

const MINUTE_MS = 60_000;
export const NAME_AFTER_MS = 5 * MINUTE_MS;
export const STOP_AFTER_MS = 10 * MINUTE_MS;
export const KILL_AFTER_MS = 10_000;

/** The kernel's clock ticks per second, which `/proc/<pid>/stat` counts CPU time in. */
const TICKS_PER_SECOND = 100;




const DEFAULT_OPTIONS: WatchOptions = { noticeAfterMs: NOTICE_AFTER_MS, nameAfterMs: NAME_AFTER_MS, stopAfterMs: STOP_AFTER_MS, killAfterMs: KILL_AFTER_MS, ioFullAtLeast: IO_FULL_MARK, cpuSomeAtLeast: CPU_SOME_MARK, quietLooks: QUIET_LOOKS };

export class PressureWatch {
  readonly #seams: WatchSeams;
  readonly #options: WatchOptions;
  readonly #notice: ReadNotice;
  #hold: Hold | null = null;
  #kill: Readonly<KillTarget> | null = null;
  #signalled: string | null = null;
  readonly #said = new Set<string>();

  /**
   * A watch that acts through `seams`, with `options` in place of the default windows and marks.
   *
   * @param seams what the watch reads and does
   * @param options the windows and marks a test shortens
   */
  constructor(seams: WatchSeams, options: Partial<WatchOptions> = {}) {
    this.#seams = seams;
    this.#options = { ...DEFAULT_OPTIONS, ...options };
    this.#notice = new ReadNotice(seams, this.#options);
  }

  /**
   * Act on one look at the host. Never rejects: a look that fails is said once and costs nothing else.
   *
   * @param sample the look at the host
   * @param setAside what of it the board causes itself
   */
  async onSample(sample: Sample, setAside: readonly SetAside[] = []): Promise<void> {
    if (this.#signalled === null) this.#writeSignals([]);
    await this.#guarded(() => this.#notice.onSample(sample, setAside));
    await this.#guarded(() => this.#look(sample, setAside));
  }

  /** Do one `part` of a look, and say its failure once: the other part is done whatever it comes to. */
  async #guarded(part: Part): Promise<void> {
    const done = await attemptAsync(part);
    if (!done.ok) this.#sayOnce(`the pressure watch could not read the runs' processes: ${messageOf(done.error).split("\n", 1)[0]}`);
  }

  async #look(sample: Sample, setAside: readonly SetAside[]): Promise<void> {
    await this.#finishKill(sample.at);
    const resource = this.#resourceOf(sample, setAside);
    const isHeldByBoard = this.#hold !== null && setAside.includes(this.#hold.resource);
    if (resource === null || isHeldByBoard || "unavailable" in sample) return this.#quietLook();
    await this.#holdLook(sample, resource);
  }

  /** The resource that holds starts at `sample`, or null: the sample is unread, no start waits, memory presses, or neither mark is reached by more than what is `setAside`. */
  #resourceOf(sample: Sample, setAside: readonly SetAside[]): HoldResource | null {
    if ("unavailable" in sample || this.#seams.held() === 0 || isMemoryPressed(sample)) return null;
    if (!setAside.includes("io") && sample.psi.io.full.avg10 >= this.#options.ioFullAtLeast) return "io";
    return !setAside.includes("cpu") && stallBeyondQuota(sample) >= this.#options.cpuSomeAtLeast ? "cpu" : null;
  }

  /** Count a look with no hold, and end the hold after enough of them: its signals are emptied and its clocks forgotten. */
  #quietLook(): void {
    const quiet = this.#hold?.countQuiet() ?? 0;
    if (quiet < this.#options.quietLooks) return;
    this.#hold = null;
    this.#writeSignals([]);
  }

  /** Take a look at a host that holds starts, `sample` on `resource`: add up what the processes did, and name or stop at the windows. */
  async #holdLook(sample: HostSample, resource: HoldResource): Promise<void> {
    const hold = this.#hold ?? this.#begin(sample.at, resource);
    const { startOf, endedChildren } = this.#seams;
    const read = () => this.#seams.processes(sample.scopes.map(({ scope }) => scope));
    const processes = await recordLook(hold, { processes: read, startOf, endedChildren }, { starts: this.#seams.held(), frozen: this.#seams.frozen });
    const frozen = new Set(this.#seams.frozen());
    const elapsed = sample.at - hold.since;
    if (elapsed >= this.#options.nameAfterMs) this.#name(hold, processes.filter(({ unit }) => !frozen.has(unit)), sample.at);
    if (elapsed >= this.#options.stopAfterMs) await this.#stop(hold, sample.at);
  }

  #begin(at: number, resource: HoldResource): Hold {
    this.#hold = new Hold(at, resource);
    return this.#hold;
  }

  /** Name the cause of `hold` in a signal, at `now`, from `processes`: the run with at least half of all runs' total, and its heaviest command, or that no run is. */
  #name(hold: Hold, processes: readonly RunProcess[], now: number): void {
    hold.nameCause(processes);
    hold.choose(processes);
    this.#writeSignals([signalOf(hold, now, this.#options.stopAfterMs)]);
  }

  /** Stop what `hold` chose at `now`, if it chose anything and its command is the process that was named, then tell its run and start the clocks again. */
  async #stop(hold: Hold, now: number): Promise<void> {
    const { choice } = hold;
    if (choice === null) return;
    const { process } = choice.command;
    if (!(await this.#signalIfSame(process, "SIGTERM"))) return;
    for (const each of choice.below) await this.#signalIfSame(each, "SIGTERM");
    this.#kill = { processes: [process, ...choice.below], at: now + this.#options.killAfterMs };
    this.#tellOfStop(process.unit, stoppedOf(hold, choice.command, now - hold.since));
    this.#writeSignals([stoppedSignal(hold, now, this.#options.stopAfterMs)]);
    hold.markStopped(choice);
    hold.restartClocks(now);
  }

  /** Send `signal` to the process of `pid` when it is still the one that started at `started`, and say whether it was. */
  async #signalIfSame({ pid, started }: Readonly<ProcessIdentity>, signal: "SIGTERM" | "SIGKILL"): Promise<boolean> {
    if ((await this.#seams.startOf(pid)) !== started) return false;
    this.#seams.signal(pid, signal);
    return true;
  }

  /** Log the `stopped` event to the run of `unit`, tell its worker, and say it in the board's log. */
  #tellOfStop(unit: string, stopped: CommandStopped): void {
    this.#seams.stopped(unit, stopped);
    this.#seams.tell(unit, toldWorker(stopped));
    this.#seams.log(`host pressure: stopped ${nameOf(unit)}'s command \`${stopped.command}\` (pid ${stopped.pid}) after ${Math.round(stopped.heldMs / MINUTE_MS)} min of a held ${stopped.resource}`);
  }

  /** Send SIGKILL to each process SIGTERM went to, when {@link WatchOptions.killAfterMs} has passed at `now` and it is still the same process. */
  async #finishKill(now: number): Promise<void> {
    const kill = this.#kill;
    if (kill === null || now < kill.at) return;
    this.#kill = null;
    for (const each of kill.processes) await this.#signalIfSame(each, "SIGKILL");
  }

  /** Write `signals`, when they are not what was last written. */
  #writeSignals(signals: readonly BoardSignal[]): void {
    const text = JSON.stringify(signals);
    if (this.#unchanged(text)) return;
    const written = attempt(() => setSignals(this.#seams.stateDir, "pressure-watch", signals));
    if (written.ok) this.#noteSignalled(text);
    else this.#sayOnce(`the pressure cause cannot be written: ${messageOf(written.error).split("\n", 1)[0]}`);
  }

  /** Hold `text` as written until its write proves lost, so that the next look writes it again. */
  #noteSignalled(text: string): void {
    this.#signalled = text;
    forgetIfLost(boardSignalsPath(this.#seams.stateDir), () => { this.#signalled = null; });
  }

  /** Whether writing the signals that are `text` would change nothing: they are what was last written. The first look writes none, so a list an instance that died left is emptied. */
  #unchanged(text: string): boolean {
    return text === this.#signalled;
  }

  #sayOnce(line: string): void {
    if (this.#said.has(line)) return;
    this.#said.add(line);
    this.#seams.log(`host pressure: ${line}`);
  }
}

/**
 * The signal that says the command of the cause of `hold` was stopped at `now`. PURE.
 *
 * @param hold the hold whose command was stopped
 * @param now the time of the stop
 * @param stopAfterMs when the board stops a command
 */
function stoppedSignal(hold: Hold, now: number, stopAfterMs: number): BoardSignal {
  return { ...signalOf(hold, now, stopAfterMs), reason: reasonOf(hold, now, "stopped"), act: "the board stopped the command; the run goes on" };
}

/**
 * The signal that names the cause of `hold` at `now`, with the board stopping its command at `stopAfterMs`. PURE.
 *
 * @param hold the hold whose cause is named
 * @param now the time it is named
 * @param stopAfterMs when the board stops a command
 */
function signalOf(hold: Hold, now: number, stopAfterMs: number): BoardSignal {
  const { cause } = hold;
  const isNamed = hold.unreadAtWork.length === 0 && cause !== null && cause.share >= CAUSE_SHARE;
  const act = hold.choice === null ? "the board stops nothing; look at what runs on the host" : `the board stops the command at ${Math.round(stopAfterMs / MINUTE_MS)} min; to end it now, stop the run's command in its pane`;
  return { kind: "pressure-cause", key: isNamed ? ticketKeyOf({ unit: cause.unit }) : null, since: hold.since, reason: reasonOf(hold, now, stopAfterMs), act };
}

/**
 * Why the board names the cause of `hold` at `now`, in its words; `ending` is when the board stops the command (ms), or "stopped" once it has. PURE.
 *
 * @param hold the hold whose cause is named
 * @param now the time it is named
 * @param ending when the board stops the command, or "stopped"
 */
function reasonOf(hold: Hold, now: number, ending: number | "stopped"): string {
  const { cause } = hold;
  const minutes = Math.floor((now - hold.since) / MINUTE_MS);
  const held = `${hold.resource === "io" ? "io full" : "cpu some"} held ${hold.starts} start${hold.starts === 1 ? "" : "s"}`;
  if (hold.unreadAtWork.length > 0) return `${held} for ${minutes} min, and the board may not read what ${unreadPhrase(hold.unreadAtWork)} did: nothing is stopped`;
  if (cause === null) return `${held} for ${minutes} min, and no run's processes show what moved: nothing is stopped`;
  if (cause.share < CAUSE_SHARE) return `${held} for ${minutes} min: no single run causes it (the largest, ${nameOf(cause.unit)}, has ${Math.round(cause.share * 100)}%)`;
  if (hold.choice === null) return `${nameOf(cause.unit)} caused it (${figureOf(hold.resource, cause.figure)} in ${minutes} min while ${held}), and no command of it runs that may be stopped`;
  return `${commandPhrase(hold, hold.choice.command, minutes)} while ${held}; ${ending === "stopped" ? "the board stopped it" : `the board stops it at ${Math.round(ending / MINUTE_MS)} min`}`;
}

/** How many processes `unread` are, and of which runs. PURE. */
function unreadPhrase(unread: readonly RunProcess[]): string {
  const runs = [...new Set(unread.map(({ unit }) => nameOf(unit)))].toSorted((a, b) => a.localeCompare(b));
  return `${unread.length} process${unread.length === 1 ? "" : "es"} of ${runs.join(", ")}`;
}

/**
 * `command`'s part of the reason: whose command it is, its pid, and what it moved or used in `minutes`. PURE.
 *
 * @param hold the hold whose command it is
 * @param command the command, with its figure
 * @param minutes how long the hold has lasted
 */
function commandPhrase(hold: Hold, command: Choice["command"], minutes: number): string {
  const verb = hold.resource === "io" ? "moved" : "used";
  return `${nameOf(command.process.unit)}'s command \`${shownCommand(command.process.command)}\` (pid ${command.process.pid}) ${verb} ${figureOf(hold.resource, command.total)} in ${minutes} min`;
}

/** `amount` as the figure of a hold on `resource`: gigabytes moved, or CPU minutes used. PURE. */
const figureOf = (resource: HoldResource, amount: number): string => (resource === "io" ? gigabytes(amount) : `${(amount / TICKS_PER_SECOND / 60).toFixed(1)} CPU min`);

/**
 * The event of a stop of `command` of `hold` after `heldMs`. PURE.
 *
 * @param hold the hold whose command was stopped
 * @param command the command stopped, with its figure
 * @param heldMs how long the hold had lasted
 */
function stoppedOf(hold: Hold, command: Choice["command"], heldMs: number): CommandStopped {
  const { process } = command;
  return { kind: "command-stopped", command: shownCommand(process.command), pid: process.pid, resource: hold.resource, heldMs, figure: figureOf(hold.resource, command.total) };
}

/**
 * What the worker is told after its command was stopped: what the board did, why, and what to do instead. PURE.
 *
 * @param stopped the event of the stop
 */
function toldWorker(stopped: CommandStopped): string {
  const minutes = Math.round(stopped.heldMs / MINUTE_MS);
  return `The board stopped your command \`${stopped.command}\` (pid ${stopped.pid}): it held the host's ${stopped.resource === "io" ? "disk" : "CPU"} for ${minutes} minutes while other runs waited to start. Search inside your own worktree, and run heavy reads through \`atomaut budget run\`.`;
}
