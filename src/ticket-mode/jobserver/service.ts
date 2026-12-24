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
import { attempt, attemptAsync, messageOf } from "../../lib/attempt.ts";
import type { OwnResource } from "../board-load/share.ts";
import type { BudgetView } from "../board-routes/budget-route.ts";
import type { HostView } from "../host-pressure/admission.ts";
import { RUN_SCOPE } from "../host-memory/reading.ts";
import { commandKey, loadPeaks, type Peak, peakLearner, type Peaks, savePeaks, withPeak } from "../host-pressure/peaks.ts";
import { type KeySource, runKeysOf } from "../host-pressure/run-keys.ts";
import { type HostSample, liveSampleSeams, type Sample, SAMPLE_MS, type SampleSeams, takeSample } from "../host-pressure/sample.ts";
import { serviceWatch } from "../host-pressure/services.ts";
import { type PressureState, pressureState } from "../host-pressure/state.ts";
import { liveRunCount } from "../queue/live-runs.ts";
import { Desk } from "./desk.ts";
import type { SmallLease } from "./elastic.ts";
import type { Lease } from "./ledger.ts";
import { type JobserverSocket, jobserverSocket, serveJobserver } from "./socket.ts";
import type { WaitingAsk } from "./waiting.ts";

/** What the jobserver is made of: where its socket and peaks live, the board's queue and repositories, where it logs, and its reads of the machine (the real ones when absent). */
export type JobserverOptions = Readonly<{
  stateDir: string;
  keys: () => KeySource;
  log: (line: string) => void;
  seams?: SampleSeams;
  unitOf?: (pid: number) => string | null;
  serviceOf?: (pid: number) => string | null;
  isAlive?: (pid: number) => boolean;
  /** What the board is the main cause of, asked at each look (HEY-274). Never rejects. Absent, nothing is set aside as the board's own. */
  own?: () => Promise<readonly OwnResource[]>;
  /** How long after its socket starts to listen no lease is given, so the live commands are back first (HEY-339): {@link SETTLE_MS} when absent. */
  settleMs?: number;
  /** Told of each look, after it is judged. */
  onSample?: (sample: Sample, state: PressureState | null) => Promise<void>;
}>;

/** A holder tries again every 2 s, so each has at least two chances in this long. */
export const SETTLE_MS = 5_000;

export class Jobserver {
  readonly #options: JobserverOptions;
  readonly #seams: SampleSeams;
  readonly #desk: Desk;
  readonly #learn: (sample: HostSample) => void;
  #sample: Sample;
  #pressure: PressureState | null = null;
  #peaks: Peaks;
  readonly #services = serviceWatch();
  #socket: JobserverSocket | null = null;
  #timer: NodeJS.Timeout | null = null;
  #unreadSaid = false;
  #unsavedSaid = false;
  #looking = false;

  /** A jobserver of `options`, not yet started. */
  constructor(options: JobserverOptions) {
    this.#options = options;
    this.#seams = options.seams ?? liveSampleSeams();
    this.#sample = { at: this.#seams.now(), unavailable: "the host has not been looked at yet", cores: this.#seams.cores(), freeBytes: this.#seams.freeBytes() };
    this.#peaks = loadPeaks(options.stateDir);
    this.#desk = this.#newDesk();
    this.#learn = this.#newLearner();
  }

  /** Look at the host, serve the socket, and go on looking every {@link SAMPLE_MS}. */
  async start(): Promise<void> {
    await this.tick();
    const served = await attemptAsync(() => serveJobserver(jobserverSocket(this.#options.stateDir), this.#desk, this.#serving()));
    if (served.ok) this.#socket = served.value;
    else this.#options.log(`jobserver: its socket cannot be served, so each worker estimates its own budget: ${firstLine(served.error)}`);
    this.#timer = setInterval(() => void this.tick(), SAMPLE_MS);
    this.#timer.unref();
  }

  #serving(): Readonly<{ onError: (err: Error) => void; settleMs: number }> {
    return { onError: (err) => this.#options.log(`jobserver: its socket failed: ${firstLine(err)}`), settleMs: this.#options.settleMs ?? SETTLE_MS };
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
    const small = new Map(this.#desk.small().map((each) => [each.id, each]));
    const leases = this.#desk.leases().map(({ id, unit, service, name, jobs, memoryBytes, at }) => ({ id, unit, name, jobs, memoryBytes, at, ...(service === undefined ? {} : { service }), ...tooSmall(small.get(id)) }));
    const waiting = this.waiting();
    return { budget: this.#desk.budget(null), runs: this.#runs(), leases, ...(waiting.length === 0 ? {} : { waiting }) };
  }

  /** The asks that wait for a lease, in the order they asked. */
  waiting(): WaitingAsk[] {
    return this.#desk.waiting();
  }

  /** The host as last looked at, with the leases, the learnt peaks and the live runs. */
  hostView(): HostView {
    return { sample: this.#sample, state: this.#pressure, ledger: this.#desk.leases(), peaks: this.#peaks, runs: this.#runs() };
  }

  async close(): Promise<void> {
    if (this.#timer !== null) clearInterval(this.#timer);
    await this.#socket?.close();
  }

  async #look(): Promise<void> {
    const sample = await takeSample(this.#seams);
    this.#judge("unavailable" in sample ? sample : this.#services(sample), await this.#options.own?.());
    if (!("unavailable" in this.#sample)) this.#learn(this.#sample);
    this.#desk.sweep();
    await this.#options.onSample?.(this.#sample, this.#pressure);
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
      peaks: () => this.#peaks,
      unitOf: this.#options.unitOf ?? ((pid) => unitOfProcess(pid)),
      serviceOf: this.#options.serviceOf ?? ((pid) => serviceOfProcess(pid)),
      isAlive: this.#options.isAlive ?? processLives,
      now: this.#seams.now,
      newId: () => randomBytes(4).toString("hex"),
      log: this.#options.log,
    });
  }

  #newLearner(): (sample: HostSample) => void {
    const command = (scope: string): string[] => this.#desk.leases().filter((lease) => lease.scope === scope).map((lease) => commandKey(lease.name));
    const leaseOf = (scope: string): Lease | undefined => this.#desk.leases().find((lease) => lease.scope === scope);
    const mostHeld = (lease: Lease | undefined): number | null => lease?.mostJobs ?? lease?.jobs ?? null;
    const jobs = (scope: string): number | null => mostHeld(leaseOf(scope));
    return peakLearner({ run: (unit) => runKeysOf(this.#options.keys(), unit), command, jobs }, (keys, peak) => this.#keep(keys, peak));
  }

  /** Add `peak` under each of `keys`, and write the file. A refused write is said once while it lasts. */
  #keep(keys: readonly string[], peak: Peak): void {
    this.#peaks = keys.reduce((peaks, key) => withPeak(peaks, key, peak), this.#peaks);
    const saved = attempt(() => savePeaks(this.#options.stateDir, this.#peaks));
    if (!saved.ok && !this.#unsavedSaid) this.#options.log(`jobserver: the learnt peaks cannot be written: ${firstLine(saved.error)}`);
    this.#unsavedSaid = !saved.ok;
  }
}

/** What the view adds to a lease that is `small`. PURE. */
const tooSmall = (small: SmallLease | undefined): Readonly<{ heldMinutes?: number; couldHold?: number }> => (small === undefined ? {} : { heldMinutes: small.heldMinutes, couldHold: small.couldHold });

/** The first line of what `err` says. PURE. */
const firstLine = (err: unknown): string => messageOf(err).split("\n")[0]!;

type ReadFile = (path: string) => string;

const readText: ReadFile = (path) => readFileSync(path, "utf8");

/** The run's unit of the scope the process `pid` is in, as `read` reads `/proc`, or null for a process in no run's scope. */
export function unitOfProcess(pid: number, read: ReadFile = readText): string | null {
  return RUN_SCOPE.exec(cgroupNameOf(pid, read))?.[1] ?? null;
}

/** The name of the cgroup the process `pid` is in, as `read` reads `/proc`, or "" when it cannot be read. */
function cgroupNameOf(pid: number, read: ReadFile): string {
  const cgroup = attempt(() => /^0::(.*)$/m.exec(read(`/proc/${pid}/cgroup`))?.[1] ?? "");
  return cgroup.ok ? cgroup.value.slice(cgroup.value.lastIndexOf("/") + 1) : "";
}

/** The board's own services, which no lease is matched to: each holds far more than what a lease from it reserves, and herdr's holds people's shells. */
const BOARD_SERVICES: readonly string[] = [HERDR_UNIT.systemd, "atomaut-instance.service", "atomaut-ui.service"];

/** The service the process `pid` is in, as `read` reads `/proc`, or null for one in none and for the board's own (HEY-249). */
export function serviceOfProcess(pid: number, read: ReadFile = readText): string | null {
  const name = cgroupNameOf(pid, read);
  return name.endsWith(".service") && !BOARD_SERVICES.includes(name) ? name : null;
}

/** Whether the process `pid` lives. */
export function processLives(pid: number): boolean {
  const signalled = attempt(() => process.kill(pid, 0));
  return signalled.ok || (signalled.error as NodeJS.ErrnoException).code === "EPERM";
}
