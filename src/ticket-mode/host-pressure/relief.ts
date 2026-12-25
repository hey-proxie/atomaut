// @ts-check
/**
 * Relief before the kernel acts (HEY-143): while memory pressure lasts and is not falling, the largest run that is not the board's own is frozen (`cgroup.freeze`), one at a time, and it is thawed once the host has been
 * calm. A RUN THAT DRIVES THE FLEET IS NEVER FROZEN (HEY-246, `fleet-drivers.ts`): the largest of the others is, by what it holds in memory and in swap, and a run found driving it after it was frozen is thawed at once. NOTHING IS KILLED: when every run that can be frozen is, the kernel's own OOM order is what is left, and that is said once.
 *
 * A FROZEN RUN IS NEVER LEFT WITH NOBODY TO THAW IT. What is frozen is kept in `<stateDir>/frozen-runs.json`, written before the freeze, so an instance that restarts thaws it once the host is calm. A run the board
 * moves to another phase (a person stopped it) is thawed at once, since a frozen process cannot act on being closed.
 *
 * ITS WORKER IS TOLD WHEN IT THAWS, not when it is frozen: a frozen agent cannot read.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import { isRecord } from "../../lib/is-record.ts";
import { setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { ticketKeyOf } from "../host-memory/words.ts";
import { gigabytes } from "../jobserver/budget.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { FleetWatch } from "./fleet-drivers.ts";
import { type HostSample, runUsage, type Sample } from "./sample.ts";
import { lowAvailable, memoryPressed, type PressureState } from "./state.ts";

export const FROZEN_FILE = "frozen-runs.json";

/** The samples of pressure it takes to freeze a first run (10 s), and to freeze another after it (30 s). */
export const FREEZE_AFTER_SAMPLES = 2;
export const FREEZE_AGAIN_AFTER_SAMPLES = 6;

/** The calm samples it takes to thaw one run (30 s). */
export const THAW_AFTER_SAMPLES = 6;

/** How long a run stays frozen before a person is told of it. */
export const SIGNAL_AFTER_MS = 10 * 60_000;

const MINUTE_MS = 60_000;

/** A frozen run: its unit, since when, what it used, the scopes written, and the board's phase for it then (null for a run the queue does not name). */
export type FrozenRun = Readonly<{ unit: string; since: number; bytes: number; scopes: readonly string[]; phase: string | null }>;

/** What the relief reads and does: the runs' cgroup, a write of one file, the board's phase of a run, a message to its worker, the run it is in itself, where it keeps what it froze, its log, and which runs drive the fleet (none, when absent). */
export type ReliefSeams = Readonly<{
  sliceDir: () => Promise<string | null>;
  write: (path: string, text: string) => Promise<void>;
  phaseOf: (unit: string) => string | null;
  tell: (unit: string, text: string) => void;
  ownUnit: string | null;
  stateDir: string;
  log: (line: string) => void;
  fleet?: FleetWatch;
}>;

export class Relief {
  readonly #seams: ReliefSeams;
  #frozen: FrozenRun[];
  #pressured = 0;
  #calm = 0;
  #memoryBefore = 0;
  #exhaustedSaid = false;
  #signalled: string | null = null;
  #onlyFleetSaid = false;
  readonly #said = new Set<string>();

  /** A relief that acts through `seams`, holding what an instance before it left frozen. */
  constructor(seams: ReliefSeams) {
    this.#seams = seams;
    this.#frozen = loadFrozen(seams.stateDir);
  }

  /** The runs frozen now, the first frozen first. */
  frozen(): readonly FrozenRun[] {
    return this.#frozen;
  }

  /** Act on one look at the host, `sample` at `state`. A host that cannot be read freezes nothing, and counts toward thawing what is frozen. */
  async onSample(sample: Sample, state: PressureState | null): Promise<void> {
    if (!("unavailable" in sample)) await this.#seams.fleet?.look(sample);
    if ("unavailable" in sample || state === null) this.#countCalm();
    else await this.#judge(sample, state);
    if (this.#calm >= THAW_AFTER_SAMPLES) await this.#thawLatest(sample);
    if (!("unavailable" in sample)) await this.#keepUp(sample);
    this.#signal(sample.at);
  }

  /** Count a calm look at the host. */
  #countCalm(): void {
    this.#onlyFleetSaid = false;
    this.#pressured = 0;
    this.#calm += 1;
  }

  /** Count the look at the host of `sample` at `state`, and freeze a run when pressure has lasted long enough and is not going away. */
  async #judge(sample: HostSample, state: PressureState): Promise<void> {
    const rising = sample.psi.memory.some.avg10 >= this.#memoryBefore;
    this.#memoryBefore = sample.psi.memory.some.avg10;
    if (state.state !== "pressure") return state.state === "calm" ? this.#countCalm() : this.#countBusy();
    this.#calm = 0;
    this.#pressured += 1;
    const first = this.#frozen.length === 0;
    if (!rising && !lowAvailable(sample)) return this.#holdOff();
    if (this.#pressured < (first ? FREEZE_AFTER_SAMPLES : FREEZE_AGAIN_AFTER_SAMPLES) || !memoryPressed(sample)) return;
    await this.#freezeLargest(sample);
  }

  /** Freeze nothing on a look at pressure that is going away: before a first freeze its looks still count, before another they start again. */
  #holdOff(): void {
    if (this.#frozen.length > 0) this.#pressured = 0;
  }

  /** Count a look at a host with no pressure that is not calm either: nothing is frozen, and thawing waits. */
  #countBusy(): void {
    this.#pressured = 0;
    this.#calm = 0;
  }

  /** Freeze the largest run of `sample` that may be frozen, or say once that none is left. */
  async #freezeLargest(sample: HostSample): Promise<void> {
    const candidates = this.#candidates(sample);
    const target = candidates.find(({ unit }) => !this.#drivesFleet(unit, sample.at));
    if (target === undefined) return candidates.length > 0 ? this.#sayOnlyFleet() : this.#sayExhausted();
    this.#pressured = 0;
    const scopes = scopesOf(sample, target.unit);
    const run = { ...target, scopes, since: sample.at, phase: this.#seams.phaseOf(target.unit) };
    this.#keep([...this.#frozen, run]);
    const froze = await this.#write(scopes, "1");
    if (!froze.refused) return this.#seams.log(`host pressure: froze ${nameOf(run)} (${gigabytes(run.bytes)}) while memory is under pressure`);
    await this.#putBack(run, froze.written);
  }

  /** Thaw the scopes `written` of a `run` that froze only in part. It is kept as frozen while that too is refused, so a later calm look tries again. */
  async #putBack(run: FrozenRun, written: readonly string[]): Promise<void> {
    if (!(await this.#write(written, "0")).refused) this.#keep(this.#frozen.filter((each) => each !== run));
  }

  /** The runs of `sample` that may be frozen and are not yet, the largest first. */
  #candidates(sample: HostSample): ReturnType<typeof runUsage> {
    const taken = new Set([this.#seams.ownUnit, ...this.#frozen.map(({ unit }) => unit)]);
    return runUsage(sample.scopes).filter(({ unit }) => this.#isFreezable(unit) && !taken.has(unit));
  }

  /** Whether `unit` is a run that may be frozen: a ticket's, or one the queue names, as a batch is. The board's own publish, new-ticket and reviewer runs are neither. */
  #isFreezable(unit: string): boolean {
    return ticketKeyOf({ unit }) !== null || this.#seams.phaseOf(unit) !== null;
  }

  /** Whether the run `unit` drives the fleet at `at`, and so is never frozen. */
  #drivesFleet(unit: string, at: number): boolean {
    return this.#seams.fleet?.protects(unit, at) ?? false;
  }

  /** Say once that the runs left to freeze all drive the fleet, so none is frozen and the kernel's order applies. */
  #sayOnlyFleet(): void {
    if (this.#onlyFleetSaid) return;
    this.#onlyFleetSaid = true;
    this.#seams.log("host pressure: only runs that drive the fleet are left, so none is frozen");
  }

  /** Say once, while a run is frozen, that freezing could not relieve the host. */
  #sayExhausted(): void {
    if (this.#exhaustedSaid || this.#frozen.length === 0) return;
    this.#exhaustedSaid = true;
    this.#seams.log("host pressure: every run that can be frozen is, and pressure stays: nothing is killed by the board, so the kernel's OOM order applies");
  }

  /** Thaw the run frozen last, as the host of `sample` has been calm. */
  async #thawLatest(sample: Sample): Promise<void> {
    const run = this.#frozen.at(-1);
    if (run === undefined) return;
    this.#calm = 0;
    await this.#thaw(run, sample);
  }

  /** Bring the frozen runs up to `sample`: forget those whose scopes are gone, thaw those the board has moved on, and freeze a scope a frozen run has gained. */
  async #keepUp(sample: HostSample): Promise<void> {
    for (const run of [...this.#frozen]) await this.#keepUpOne(run, sample);
  }

  /** Bring the frozen `run` up to `sample`. */
  async #keepUpOne(run: FrozenRun, sample: HostSample): Promise<void> {
    if (this.#seams.phaseOf(run.unit) !== run.phase || this.#drivesFleet(run.unit, sample.at)) return this.#thaw(run, sample);
    const scopes = scopesOf(sample, run.unit);
    if (scopes.length === 0) return this.#forgetIfGone(run);
    const gained = scopes.filter((scope) => !run.scopes.includes(scope));
    if (gained.length === 0) return;
    this.#keep(this.#frozen.map((each) => (each === run ? { ...run, scopes: [...run.scopes, ...gained] } : each)));
    await this.#write(gained, "1");
  }

  /** Forget the frozen `run`, of which a look saw no scope, only once a write says each of them is gone: a listing that failed shows none either. */
  async #forgetIfGone(run: FrozenRun): Promise<void> {
    const again = await this.#write(run.scopes, "1");
    if (!again.refused && again.written.length === 0) this.#keep(this.#frozen.filter((each) => each !== run));
  }

  /** Thaw `run`, with the scopes `sample` shows of it, and tell its worker. It stays on the list, to be tried again, while a write is refused. */
  async #thaw(run: FrozenRun, sample: Sample): Promise<void> {
    const present = "unavailable" in sample ? [] : scopesOf(sample, run.unit);
    if ((await this.#write([...new Set([...run.scopes, ...present])], "0")).refused) return;
    this.#keep(this.#frozen.filter((each) => each !== run));
    if (this.#frozen.length === 0) this.#exhaustedSaid = false;
    const minutes = Math.max(1, Math.round((sample.at - run.since) / MINUTE_MS));
    this.#seams.log(`host pressure: thawed ${nameOf(run)} after ${minutes} min`);
    this.#seams.tell(run.unit, `Your run was frozen for ${minutes} min while the host's memory was under pressure (it used ${gigabytes(run.bytes)}). Before your next batch, run atomaut budget and size it from the answer.`);
  }

  /** Write `value` to the `cgroup.freeze` of each of `scopes`: those written, and whether any was refused. A scope that is gone is neither. A slice with no directory refuses all. */
  async #write(scopes: readonly string[], value: "0" | "1"): Promise<Readonly<{ written: readonly string[]; refused: boolean }>> {
    const dir = await this.#seams.sliceDir().catch(() => null);
    if (dir === null) return { written: [], refused: scopes.length > 0 };
    const results = await Promise.all(scopes.map(async (scope) => ({ scope, result: await attemptAsync(() => this.#seams.write(join(dir, scope, "cgroup.freeze"), value)) })));
    const refused = results.flatMap(({ result }) => (result.ok || isGone(result.error) ? [] : [messageOf(result.error).split("\n")[0]!]));
    if (refused.length > 0) this.#sayOnce(`a scope could not be ${value === "1" ? "frozen" : "thawed"}: ${refused[0]}`);
    return { written: results.filter(({ result }) => result.ok).map(({ scope }) => scope), refused: refused.length > 0 };
  }

  /** Take `frozen` as what is frozen, and write it down. */
  #keep(frozen: FrozenRun[]): void {
    this.#frozen = frozen;
    const saved = attempt(() => saveFrozen(this.#seams.stateDir, frozen));
    if (!saved.ok) this.#sayOnce(`what is frozen cannot be written, so a restart would not thaw it: ${messageOf(saved.error).split("\n")[0]}`);
  }

  /** Write the `run-frozen` signals of the runs frozen for {@link SIGNAL_AFTER_MS} at `now`, when they are not what was last written. */
  #signal(now: number): void {
    const signals = this.#frozen.filter((run) => now - run.since >= SIGNAL_AFTER_MS).map((run) => signalOf(run, now));
    const text = JSON.stringify(signals);
    if (text === this.#signalled) return;
    const written = attempt(() => setSignals(this.#seams.stateDir, "run-frozen", signals));
    if (written.ok) this.#signalled = text;
    else this.#sayOnce(`the card of a frozen run cannot be written: ${messageOf(written.error).split("\n")[0]}`);
  }

  /** Log `line`, once. */
  #sayOnce(line: string): void {
    if (this.#said.has(line)) return;
    this.#said.add(line);
    this.#seams.log(`host pressure: ${line}`);
  }
}

/** What the run of `unit` is called: its ticket's key, else the unit. PURE. */
const nameOf = ({ unit }: Pick<FrozenRun, "unit">): string => ticketKeyOf({ unit }) ?? unit;

/** The names of the scopes of the run `unit` in `sample`. PURE. */
const scopesOf = (sample: HostSample, unit: string): string[] => sample.scopes.filter((scope) => scope.unit === unit).map(({ scope }) => scope);

/** Whether `error` says the file is not there: a scope that ended. PURE. */
const isGone = (error: unknown): boolean => ["ENOENT", "ENODEV"].includes((error as NodeJS.ErrnoException).code ?? "");

/** The signal of `run`, frozen for long at `now`. PURE. */
function signalOf(run: FrozenRun, now: number): BoardSignal {
  const minutes = Math.floor((now - run.since) / MINUTE_MS);
  return {
    kind: "run-frozen", key: ticketKeyOf(run), since: run.since,
    reason: `${nameOf(run)}'s run has been frozen for ${minutes} min while the host's memory was short (it uses ${gigabytes(run.bytes)})`,
    act: "stop that run if the host does not recover; it thaws by itself when the host is calm",
  };
}

/** Whether the run of the queue's `entry` is one that `stateDir` says is frozen. A frozen run is quiet because it is frozen: it is neither stalled nor idle. */
export function frozenMatcher(stateDir: string): (entry: Readonly<{ batch?: string; ticket: Readonly<{ key: string }> }>) => boolean {
  const units = new Set(loadFrozen(stateDir).map(({ unit }) => unit));
  return (entry) => units.has(runUnitName(entry.batch ?? entry.ticket.key));
}

/** The runs the file at `stateDir` says are frozen; none when there is no file or it cannot be read. */
export function loadFrozen(stateDir: string): FrozenRun[] {
  const path = join(stateDir, FROZEN_FILE);
  if (!existsSync(path)) return [];
  const read = attempt(() => JSON.parse(readFileSync(path, "utf8")) as unknown);
  return read.ok && Array.isArray(read.value) ? read.value.filter(isFrozenRun) : [];
}

/** Whether `value` is a frozen run. PURE. */
const isFrozenRun = (value: unknown): value is FrozenRun => isRecord(value) && typeof value.unit === "string" && Number.isFinite(value.since) && Number.isFinite(value.bytes)
  && Array.isArray(value.scopes) && value.scopes.every((scope) => typeof scope === "string") && (value.phase === null || typeof value.phase === "string");

/** Write `frozen` to the file at `stateDir`, over a neighbour renamed onto it. THROWS when it cannot be written. */
function saveFrozen(stateDir: string, frozen: readonly FrozenRun[]): void {
  const path = join(stateDir, FROZEN_FILE);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(`${path}.next`, `${JSON.stringify(frozen)}\n`);
  renameSync(`${path}.next`, path);
}
