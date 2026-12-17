// @ts-check
/**
 * Whether the host is calm, busy or under pressure (HEY-143): one function, over one sample and what was said before it. PURE.
 *
 * THE MARKS ARE oomd's, NOT A SHARE OF MEMORY: what is judged is how long work stalls (PSI `avg10`), with a floor under the memory still available. OCCUPIED SWAP IS NO MARK: pages stay swapped out long after the
 * pressure that put them there, so a host judged by it stayed busy with nothing stalling and never thawed a frozen run; swapping that slows work shows as memory and io stalls. Leaving `pressure` takes {@link QUIET_SAMPLES} samples in a row
 * under its marks, so a host at the line does not start and stop work on every look.
 */
import type { HostSample } from "./sample.ts";

export type Pressure = "calm" | "busy" | "pressure";

/** The state, why it is that, and how many samples in a row have been under the marks of `pressure` while it still stands. */
export type PressureState = Readonly<{ state: Pressure; why: string; quiet: number }>;

/** The samples under the marks it takes to leave `pressure`: 15 s at one sample in 5 s. */
export const QUIET_SAMPLES = 3;

/** The share of memory still available under which the host is under pressure, whatever stalls. */
export const LOW_AVAILABLE_SHARE = 0.05;

/** The figures the pressure watch (HEY-159) holds the host against, which are the marks below: io full for `pressure`, and cpu some for `busy`. */
export const IO_FULL_MARK = 10;
export const CPU_SOME_MARK = 40;

/** One mark: what it is called, the figure a sample has, and the line it is held against. */
type Mark = Readonly<{ name: string; of: (sample: HostSample) => number; atLeast: number }>;

const PRESSURE_MARKS: readonly Mark[] = [
  { name: "memory some", of: ({ psi }) => psi.memory.some.avg10, atLeast: 10 },
  { name: "memory full", of: ({ psi }) => psi.memory.full.avg10, atLeast: 2 },
  { name: "io full", of: ({ psi }) => psi.io.full.avg10, atLeast: IO_FULL_MARK },
];

const BUSY_MARKS: readonly Mark[] = [
  { name: "memory some", of: ({ psi }) => psi.memory.some.avg10, atLeast: 2 },
  { name: "cpu some", of: ({ psi }) => psi.cpu.some.avg10, atLeast: CPU_SOME_MARK },
  { name: "io some", of: ({ psi }) => psi.io.some.avg10, atLeast: 20 },
];

/** Whether `sample` has less memory available than {@link LOW_AVAILABLE_SHARE} of it. PURE. */
export const lowAvailable = (sample: HostSample): boolean => sample.availableBytes < sample.totalBytes * LOW_AVAILABLE_SHARE;

/** Whether it is memory that `sample` is short of, not only disk: the one pressure that leads to the OOM killer, and so the one a run is frozen for. PURE. */
export const memoryPressed = (sample: HostSample): boolean => lowAvailable(sample) || hit(PRESSURE_MARKS.filter(({ name }) => name.startsWith("memory")), sample).length > 0;

/** The state of the host at `sample`, after `previous`, which is null for the first look. PURE. */
export function pressureState(sample: HostSample, previous: PressureState | null): PressureState {
  const now = marksOf(sample);
  if (previous?.state !== "pressure" || now.state === "pressure") return now;
  const quiet = previous.quiet + 1;
  if (quiet >= QUIET_SAMPLES) return now;
  return { state: "pressure", why: `pressure is easing, ${quiet} of ${QUIET_SAMPLES} quiet samples`, quiet };
}

/** What the figures of `sample` alone say. PURE. */
function marksOf(sample: HostSample): PressureState {
  const pressed = pressureReasons(sample);
  if (pressed.length > 0) return { state: "pressure", why: pressed.join(", "), quiet: 0 };
  const busy = busyReasons(sample);
  return busy.length > 0 ? { state: "busy", why: busy.join(", "), quiet: 0 } : { state: "calm", why: "nothing is stalling", quiet: 0 };
}

/** What of `sample` says pressure. PURE. */
function pressureReasons(sample: HostSample): string[] {
  const low = lowAvailable(sample) ? [`under ${LOW_AVAILABLE_SHARE * 100}% of memory available`] : [];
  return [...hit(PRESSURE_MARKS, sample), ...low];
}

/** The marks of `marks` that `sample` is at or past, each as `memory some 12.0%`. PURE. */
const hit = (marks: readonly Mark[], sample: HostSample): string[] =>
  marks.filter((mark) => mark.of(sample) >= mark.atLeast).map((mark) => `${mark.name} ${mark.of(sample).toFixed(1)}%`);

/** What of `sample` says busy. PURE. */
function busyReasons(sample: HostSample): string[] {
  const load = sample.load > sample.cores ? [`load ${sample.load.toFixed(1)} past ${sample.cores} cores`] : [];
  return [...hit(BUSY_MARKS, sample), ...load];
}
