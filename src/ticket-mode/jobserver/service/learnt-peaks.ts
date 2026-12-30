// @ts-check
/** The learnt peaks: read at the start, added to as runs and commands end, cleared of a waiting shell's (HEY-584), and written to the state directory. */
import { attemptAsync } from "../../../lib/attempt.ts";
import { loadPeaks, peakLearner, savePeaks, withPeak } from "../../host-pressure/resource-use/peaks.ts";
import type { LearntLease, Peak, Peaks } from "../../host-pressure/resource-use/peaks.types.ts";
import { withoutShellPeaks } from "../../host-pressure/resource-use/shell-peaks.ts";
import type { DroppedKey } from "../../host-pressure/resource-use/shell-peaks.types.ts";
import { runKeysOf } from "../../host-pressure/run-keys.ts";
import { keysOfLease } from "../booking/booking.ts";
import { sizedJobs } from "../booking/ledger.ts";
import { gigabytes } from "../budget.ts";
import type { Desk } from "../desk.ts";
import type { Ask, Lease } from "../index.types.ts";
import type { JobserverOptions, Learner, PeakOptions } from "../service.types.ts";
import { firstLine } from "./first-line.ts";

export class LearntPeaks {
  readonly #options: PeakOptions;
  #peaks: Peaks;
  #unsavedSaid = false;

  /** The peaks in the state directory of `options`, whose log is told what is dropped or cannot be written. */
  constructor(options: PeakOptions) {
    this.#options = options;
    this.#peaks = loadPeaks(options.stateDir);
  }

  /** The peaks as they are now. */
  get all(): Peaks {
    return this.#peaks;
  }

  /** Drop, before `ask` is sized, the peaks it shows to be a waiting shell's, and say which (HEY-584). */
  dropShellPeaks(ask: Ask): void {
    const { peaks, dropped } = withoutShellPeaks(this.#peaks, ask);
    if (dropped.length === 0) return;
    this.#peaks = peaks;
    for (const each of dropped) this.#options.log(droppedLine(each));
    void this.#save();
  }

  /** Learns from the leases of `desk` what each run and command took, keyed by the `keys` of the queue. */
  learner(desk: Pick<Desk, "leases">, keys: JobserverOptions["keys"]): Learner {
    const command = (scope: string): string[] => desk.leases().filter((lease) => lease.scope === scope).flatMap(keysOfLease);
    const leaseOf = (scope: string): Lease | undefined => desk.leases().find((lease) => lease.scope === scope);
    const jobs = (scope: string): number | null => mostHeld(leaseOf(scope));
    const leases = () => desk.leases().map(learntLease);
    return peakLearner({ run: (unit) => runKeysOf(keys(), unit), command, jobs, leases }, (learnt, peak) => { void this.keep(learnt, peak); });
  }

  /** Add `peak`, marked as made of the process tree (HEY-584), under each of `keys`, and write the file. */
  async keep(keys: readonly string[], peak: Peak): Promise<void> {
    for (const key of keys) this.#peaks = withPeak(this.#peaks, key, { ...peak, whole: true });
    await this.#save();
  }

  /** Write the peaks. A refused write is said once while it lasts. */
  async #save(): Promise<void> {
    const saved = await attemptAsync(() => savePeaks(this.#options.stateDir, this.#peaks));
    if (!saved.ok && !this.#unsavedSaid) this.#options.log(`jobserver: the learnt peaks cannot be written: ${firstLine(saved.error)}`);
    this.#unsavedSaid = !saved.ok;
  }
}

/** The jobs the `lease` holds at most, or what it holds now, or null for none. PURE. */
const mostHeld = (lease: Lease | undefined): number | null => (lease === undefined ? null : sizedJobs(lease));

/** `lease` as it is learnt. PURE. */
const learntLease = (lease: Lease): LearntLease => ({ id: lease.id, ...(lease.scope !== undefined && { scope: lease.scope }), keys: keysOfLease(lease), jobs: sizedJobs(lease) });

/** The journal's line of a `key` whose old peaks were dropped: its `largestBytes` and the `namedBytes`, both for one job when `isPerJob`. PURE. */
const droppedLine = ({ key, largestBytes, namedBytes, isPerJob }: DroppedKey): string =>
  `jobserver: dropped the old peaks of ${key}: the largest was ${gigabytes(largestBytes)}${isPerJob ? " a job" : ""}, under a tenth of the ${gigabytes(namedBytes)} named`;
