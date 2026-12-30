// @ts-check
/**
 * The instance's jobserver (HEY-143): it looks at the host every few seconds, says whether it is calm, busy or under pressure, learns what each run and command took, and serves leases on the socket. What it sees is
 * what each start is admitted on (`host-pressure/admission.ts`), and each look is handed to the pressure guard (`host-pressure/relief.ts`).
 *
 * IT NEVER STOPS THE INSTANCE: a socket that cannot be served is logged, and the workers then estimate for themselves. A host that cannot be read is said once, and every request is then granted as before.
 */
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";

import { HERDR_UNIT } from "../../install/herdr/herdr-place.ts";
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import type { OwnResource } from "../board-load/share.types.ts";
import type { BudgetView } from "../board-routes/budget-route.types.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import type { HostView } from "../host-pressure/admission.types.ts";
import { processorWatch } from "../host-pressure/host-readings/processor-use.ts";
import { leaseTrees } from "../host-pressure/resource-use/lease-trees.ts";
import type { ReadTrees } from "../host-pressure/resource-use/lease-trees.types.ts";
import { scopeWatch } from "../host-pressure/resource-use/scope-use.ts";
import { serviceWatch } from "../host-pressure/resource-use/services.ts";
import { treeWatch } from "../host-pressure/resource-use/tree-cores.ts";
import { liveSampleSeams, SAMPLE_MS, takeSample } from "../host-pressure/sample.ts";
import type { HostSample, Sample, SampleSeams } from "../host-pressure/sample.types.ts";
import { pressureState } from "../host-pressure/state.ts";
import type { PressureState } from "../host-pressure/state.types.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import { unitNameOfCgroup } from "../run-scope/commands-limit.ts";
import { runCores } from "./booking/run-cores.ts";
import { Desk } from "./desk.ts";
import type { DeskSeams } from "./desk.types.ts";
import type { WaitingAsk } from "./index.types.ts";
import { CouldHoldWatch } from "./resizing/could-hold.ts";
import type { CouldHold } from "./resizing/could-hold.types.ts";
import type { JobserverOptions, Learner, ReadFile } from "./service.types.ts";
import { budgetView } from "./service/budget-view.ts";
import { firstLine } from "./service/first-line.ts";
import { LearntPeaks } from "./service/learnt-peaks.ts";
import { jobserverSocket, serveJobserver } from "./socket.ts";
import type { JobserverSocket, Serving } from "./socket.types.ts";
import { isUnseenPid } from "./socket/sandbox-pid.ts";
import { isFilledUnit } from "./waiting/gives-way.ts";
import { isHelpedByCores } from "./waiting/waiting.ts";
import { waitingStarts } from "./waiting/waiting-starts.ts";

/** A holder tries again every 2 s, so each has at least two chances in this long. */
export const SETTLE_MS = 5000;

export class Jobserver {
  readonly #options: JobserverOptions;
  readonly #seams: SampleSeams;
  readonly #desk: Desk;
  readonly #learn: Learner;
  readonly #trees: ReadTrees | null;
  #sample: Sample;
  #pressure: PressureState | null = null;
  readonly #learnt: LearntPeaks;
  readonly #services = serviceWatch();
  readonly #scopes = scopeWatch();
  readonly #processors = processorWatch();
  readonly #treeCores = treeWatch();
  readonly #couldHold = new CouldHoldWatch();
  #figures: CouldHold | undefined;
  #socket: JobserverSocket | null = null;
  #timer: NodeJS.Timeout | null = null;
  #unreadSaid = false;
  #looking = false;
  /** When the holders of before a restart have had their time to come back; null until the socket is served. */
  #settledAt: number | null = null;

  /** A jobserver of `options`, not yet started. */
  constructor(options: JobserverOptions) {
    this.#options = options;
    this.#seams = options.seams ?? liveSampleSeams();
    this.#trees = this.#seams.procs === undefined ? null : leaseTrees(this.#seams.procs);
    this.#sample = { at: this.#seams.now(), unavailable: "the host has not been looked at yet", cores: this.#seams.cores(), freeBytes: this.#seams.freeBytes() };
    this.#learnt = new LearntPeaks(options);
    this.#desk = this.#newDesk();
    this.#learn = this.#learnt.learner(this.#desk, () => this.#options.keys());
  }

  /** Look at the host, serve the socket, and go on looking every {@link SAMPLE_MS}. */
  async start(): Promise<void> {
    await this.tick();
    const served = await attemptAsync(() => serveJobserver(jobserverSocket(this.#options.stateDir), this.#desk, this.#serving()));
    if (served.ok) this.#serve(served.value);
    else this.#options.log(`jobserver: its socket cannot be served, so each worker estimates its own budget: ${firstLine(served.error)}`);
    this.#timer = setInterval(() => void this.tick(), SAMPLE_MS);
    this.#timer.unref();
  }

  #serving(): Serving {
    return { onError: (error) => this.#options.log(`jobserver: its socket failed: ${firstLine(error)}`), settleMs: this.#settleMs(), onAsk: (ask) => this.#learnt.dropShellPeaks(ask) };
  }

  #settleMs(): number {
    return this.#options.settleMs ?? SETTLE_MS;
  }

  /** Keep the `socket` that now listens, and count the time to settle from now. */
  #serve(socket: JobserverSocket): void {
    this.#socket = socket;
    this.#settledAt = this.#seams.now() + this.#settleMs();
  }

  /** One look, never two at once: the state, the learning and the leases brought up to date. Never rejects, so the timer that runs it cannot end the instance. */
  async tick(): Promise<void> {
    if (this.#looking) return;
    this.#looking = true;
    const looked = await attemptAsync(() => this.#look());
    if (!looked.ok) this.#options.log(`jobserver: a look at the host failed: ${firstLine(looked.error)}`);
    this.#looking = false;
  }

  /** What `GET /api/budget` answers. */
  view(): BudgetView {
    return budgetView({ desk: this.#desk, sample: this.#sample, runs: () => this.#runs() });
  }

  /** The asks that wait for a lease, in the order they asked. */
  waiting(): WaitingAsk[] {
    return this.#desk.waiting();
  }

  /** The host as last looked at, with the leases, the learnt peaks and the live runs. */
  hostView(): HostView {
    return { sample: this.#sample, state: this.#pressure, ledger: this.#desk.leases(), peaks: this.#learnt.all, runs: this.#runs(), ...(this.#figures !== undefined && { couldHold: this.#figures }) };
  }

  async close(): Promise<void> {
    if (this.#timer !== null) clearInterval(this.#timer);
    await this.#socket?.close();
  }

  async #look(): Promise<void> {
    const sample = await takeSample(this.#seams);
    this.#judge("unavailable" in sample ? sample : await this.#withTrees(this.#watched(sample)), await this.#options.own?.());
    if (!("unavailable" in this.#sample)) this.#learn(this.#sample);
    this.#desk.sweep();
    this.#figures = this.#couldHoldNow();
    void this.#capReviews();
    await this.#options.onSample?.(this.#sample, this.#pressure);
    await this.#limit();
  }

  /** What the leases could hold now; nothing for a host that cannot be read. */
  #couldHoldNow(): CouldHold | undefined {
    if ("unavailable" in this.#sample) return undefined;
    const ledger = this.#desk.leases();
    const look = { sample: this.#sample, state: this.#pressure, ledger, runCores: runCores(ledger, this.#sample, this.#runs()) };
    return this.#couldHold.look({ look, small: this.#desk.small(), now: this.#seams.now() });
  }

  /** Hand on what the CPU limits are worked out from: nothing for a host that cannot be read, or before every live command has had time to tell of its lease. */
  async #limit(): Promise<void> {
    const sample = this.#sample;
    if ("unavailable" in sample || this.#settledAt === null || this.#seams.now() < this.#settledAt) return;
    await this.#options.limits?.({ leases: this.#desk.leases(), waiting: this.#desk.waiting().filter(isHelpedByCores).length + this.#desk.calledRounds(), sample, now: this.#seams.now(), runs: this.#runs() });
  }

  /** Hand on what the reviews' memory caps are worked out from: nothing for a host that cannot be read. */
  async #capReviews(): Promise<void> {
    const sample = this.#sample;
    if ("unavailable" in sample) return;
    const isSettled = this.#settledAt !== null && this.#seams.now() >= this.#settledAt;
    await this.#options.caps?.({ scopes: sample.scopes, leases: this.#desk.leases(), isSettled });
  }

  /** `sample` with what the watches over the looks know of it. */
  #watched(sample: HostSample): HostSample {
    const seen = this.#scopes(this.#services(sample));
    return this.#processors(seen);
  }

  /** `sample` with what the process tree of each lease holds (HEY-584), and the cores it uses outside the lease's scope (HEY-603). */
  async #withTrees(sample: HostSample): Promise<HostSample> {
    if (this.#trees === null) return sample;
    const leases = this.#desk.leases();
    return this.#treeCores({ ...sample, leaseUses: await this.#trees(leases) }, leases);
  }

  /** Take `sample` as how the host is now, with what the board causes itself in `own`. */
  #judge(sample: Sample, own?: readonly OwnResource[]): void {
    this.#sample = sample;
    if ("unavailable" in sample) return this.#unread(sample.unavailable);
    this.#unreadSaid = false;
    this.#pressure = pressureState(sample, this.#pressure, own);
  }

  /** The host cannot be read, for `why`: that is said once while it lasts. */
  #unread(why: string): void {
    if (!this.#unreadSaid) this.#options.log(`jobserver: the host's pressure cannot be read, so nothing is held back and each budget is a local estimate: ${why}`);
    this.#unreadSaid = true;
    this.#pressure = null;
  }

  #runs(): number {
    return liveRunCount(this.#options.keys().queue);
  }

  #newDesk(): Desk {
    return new Desk({
      look: () => ({ sample: this.#sample, state: this.#pressure, runs: this.#runs() }),
      peaks: () => this.#learnt.all,
      unitOf: this.#options.unitOf ?? ((pid) => unitOfProcess(pid)),
      serviceOf: this.#options.serviceOf ?? ((pid) => serviceOfProcess(pid)),
      isAlive: this.#options.isAlive ?? isProcessLive,
      ...this.#deskTimes(),
      newId: () => randomBytes(4).toString("hex"),
      ...this.#deskWrites(),
    });
  }

  /** When the desk reads, and what the queue says then: the rounds that wait, and whose runs the board queued itself. */
  #deskTimes(): Pick<DeskSeams, "now" | "starts" | "isFilled"> {
    return { now: this.#seams.now, starts: () => waitingStarts(this.#options.keys(), this.#learnt.all, this.#sample), isFilled: (unit) => isFilledUnit(this.#options.keys().queue, unit) };
  }

  /** What the desk writes: its log lines, the peaks it learns, the stops it says, and the reviews' caps as a lease is given, changes or ends. */
  #deskWrites(): Pick<DeskSeams, "log" | "learn" | "stopped" | "changed"> {
    return { changed: () => void this.#capReviews(), log: this.#options.log, learn: (keys, peak) => this.#learnt.keep(keys, peak), stopped: (unit, body) => this.#options.onStopped?.(unit, body) };
  }
}

const readText: ReadFile = (path) => readFileSync(path, "utf8");

/** The run's unit of the scope the process `pid` is in, as `read` reads `/proc`, or null for a process in no run's scope. */
export function unitOfProcess(pid: number, read: ReadFile = readText): string | null {
  return RUN_SCOPE.exec(cgroupNameOf(pid, read))?.[1] ?? null;
}

/** The name of the unit of the cgroup the process `pid` is in, as `read` reads `/proc`, or "" when it cannot be read. */
function cgroupNameOf(pid: number, read: ReadFile): string {
  const cgroup = attempt(() => /^0::(.*)$/m.exec(read(`/proc/${pid}/cgroup`))?.[1] ?? "");
  return cgroup.ok ? unitNameOfCgroup(cgroup.value) : "";
}

/** The board's own services, which no lease is matched to: each holds far more than what a lease from it reserves, and herdr's holds people's shells. */
const BOARD_SERVICES: ReadonlySet<string> = new Set([HERDR_UNIT.systemd, "atomaut-instance.service", "atomaut-ui.service"]);

/** The service the process `pid` is in, as `read` reads `/proc`, or null for one in none and for the board's own (HEY-249). */
export function serviceOfProcess(pid: number, read: ReadFile = readText): string | null {
  const name = cgroupNameOf(pid, read);
  return name.endsWith(".service") && !BOARD_SERVICES.has(name) ? name : null;
}

/** Whether the process `pid` lives. One that could not be found in its sandbox is taken to: only its connection ends its lease (HEY-610). */
export function isProcessLive(pid: number): boolean {
  if (isUnseenPid(pid)) return true;
  const signalled = attempt(() => process.kill(pid, 0));
  return signalled.ok || (signalled.error as NodeJS.ErrnoException).code === "EPERM";
}
