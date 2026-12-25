// @ts-check
/**
 * Whether the host is calm, busy or under pressure (HEY-143): one function, over one sample and what was said before it. PURE.
 *
 * THE MARKS ARE oomd's, NOT A SHARE OF MEMORY: what is judged is how long work stalls (PSI `avg10`), with a floor under the memory still available. OCCUPIED SWAP IS NO MARK: pages stay swapped out long after the
 * pressure that put them there, so a host judged by it stayed busy with nothing stalling and never thawed a frozen run; swapping that slows work shows as memory and io stalls. Leaving `pressure` takes {@link QUIET_SAMPLES} samples in a row
 * under its marks, so a host at the line does not start and stop work on every look.
 *
 * WHAT THE BOARD CAUSES ITSELF IS SET ASIDE (HEY-274): a disk or CPU stall whose main cause is the board (`board-load/share.ts`) reaches no mark, because holding work back would not end it. Memory is never set aside. The load past the
 * cores is, when the host stalls and every stall there is, is the board's; and then until it is back under the cores or something else stalls, since the 1-minute load falls long after the stall that made it.
 * Pressure does not ease over those samples once all that pressed is the board's: it holds nothing from that look on. After memory pressed it eases as ever, whatever the board stalls meanwhile.
 */
import { IO_FULL_MARK } from "./io-full-mark.ts";
import type { OwnResource } from "../board-load/share.types.ts";
import type { HostSample, Resource } from "./sample.ts";

export type Pressure = "calm" | "busy" | "pressure";

/** What of a sample is the board's own and was set aside: a stall on the disk or the CPU, and the load past the cores. */
export type SetAside = OwnResource | "load";

/** The state, why it is that, how many samples in a row have been under the marks of `pressure` while it still stands, what was set aside as the board's own, when anything was, and, under `pressure`, what pressed at the last look that reached its marks. */
export type PressureState = Readonly<{ state: Pressure; why: string; quiet: number; setAside?: readonly SetAside[]; pressedOn?: readonly Resource[] }>;

/** The samples under the marks it takes to leave `pressure`: 15 s at one sample in 5 s. */
export const QUIET_SAMPLES = 3;

/** The share of memory still available under which the host is under pressure, whatever stalls. */
export const LOW_AVAILABLE_SHARE = 0.05;

/** The figures the pressure watch (HEY-159) holds the host against, which are the marks below: io full for `pressure`, and cpu some for `busy`. */
export { IO_FULL_MARK };
export const CPU_SOME_MARK = 40;

/** One mark: what it is called, the figure a sample has, and the line it is held against. */
type Mark = Readonly<{ name: string; on: Resource; of: (sample: HostSample) => number; atLeast: number }>;

const PRESSURE_MARKS: readonly Mark[] = [
  { name: "memory some", on: "memory", of: ({ psi }) => psi.memory.some.avg10, atLeast: 10 },
  { name: "memory full", on: "memory", of: ({ psi }) => psi.memory.full.avg10, atLeast: 2 },
  { name: "io full", on: "io", of: ({ psi }) => psi.io.full.avg10, atLeast: IO_FULL_MARK },
];

const BUSY_MARKS: readonly Mark[] = [
  { name: "memory some", on: "memory", of: ({ psi }) => psi.memory.some.avg10, atLeast: 2 },
  { name: "cpu some", on: "cpu", of: ({ psi }) => psi.cpu.some.avg10, atLeast: CPU_SOME_MARK },
  { name: "io some", on: "io", of: ({ psi }) => psi.io.some.avg10, atLeast: 20 },
];

/** Whether `sample` has less memory available than {@link LOW_AVAILABLE_SHARE} of it. PURE. */
export const lowAvailable = (sample: HostSample): boolean => sample.availableBytes < sample.totalBytes * LOW_AVAILABLE_SHARE;

/** Whether it is memory that `sample` is short of, not only disk: the one pressure that leads to the OOM killer, and so the one a run is frozen for. PURE. */
export const memoryPressed = (sample: HostSample): boolean => lowAvailable(sample) || hit(PRESSURE_MARKS.filter(({ on }) => on === "memory"), sample).length > 0;

/**
 * The state of the host at a sample, after the one before it. PURE.
 *
 * @param sample the look at the host
 * @param previous what was said at the look before, or null for the first
 * @param own what the board is the main cause of, when the host stalls on it
 */
export function pressureState(sample: HostSample, previous: PressureState | null, own: readonly OwnResource[] = []): PressureState {
  const now = marksOf(sample, setAsideOf(sample, own, previous));
  if (previous?.state !== "pressure" || now.state === "pressure" || becameOwn(previous, now)) return now;
  const quiet = previous.quiet + 1;
  if (quiet >= QUIET_SAMPLES) return now;
  return { ...now, state: "pressure", why: `pressure is easing, ${quiet} of ${QUIET_SAMPLES} quiet samples`, quiet, pressedOn: previous.pressedOn };
}

/** Whether all that pressed at `previous` is the board's own at `now`, so that holding work for it any longer would not end it. PURE. */
function becameOwn(previous: PressureState, now: PressureState): boolean {
  const pressedOn = previous.pressedOn ?? [];
  return pressedOn.length > 0 && pressedOn.every((resource) => now.setAside?.some((each) => each === resource) === true);
}

const ALL_MARKS: readonly Mark[] = [...PRESSURE_MARKS, ...BUSY_MARKS];

/** What of `sample` is set aside, when the board is the main cause of what is in `own`: each stall there is of those, and, when the host stalls on nothing else, the load past the cores that they make or that was set aside at the look before (`previous`). PURE. */
function setAsideOf(sample: HostSample, own: readonly OwnResource[], previous: PressureState | null): SetAside[] {
  const stalled = new Set(ALL_MARKS.filter((mark) => reached(mark, sample)).map(({ on }) => on));
  const mine = own.filter((resource) => stalled.has(resource));
  const makesLoad = mine.length > 0 || previous?.setAside?.includes("load") === true;
  return makesLoad && mine.length === stalled.size && sample.load > sample.cores ? [...mine, "load"] : mine;
}

/** What the figures of `sample` alone say, with what is `setAside` left out and named. PURE. */
function marksOf(sample: HostSample, setAside: readonly SetAside[]): PressureState {
  const judged = (marks: readonly Mark[]): Mark[] => marks.filter((mark) => !isAside(mark, setAside));
  const aside = setAside.length === 0 ? {} : { setAside };
  const pressed = [...hit(judged(PRESSURE_MARKS), sample), ...lowMemoryReason(sample)];
  if (pressed.length > 0) return { state: "pressure", why: pressed.join(", "), quiet: 0, ...aside, pressedOn: pressedOnOf(judged(PRESSURE_MARKS), sample) };
  const busy = [...hit(judged(BUSY_MARKS), sample), ...(setAside.includes("load") ? [] : loadReason(sample))];
  const why = [busy.length > 0 ? busy.join(", ") : "nothing is stalling", ...ownWords(sample, setAside)].join("; ");
  return { state: busy.length > 0 ? "busy" : "calm", why, quiet: 0, ...aside };
}

/** What presses at `sample`, by the `marks` it is judged by and the memory still available, each once. PURE. */
function pressedOnOf(marks: readonly Mark[], sample: HostSample): Resource[] {
  const on = marks.filter((mark) => reached(mark, sample)).map((mark) => mark.on);
  return [...new Set<Resource>(lowAvailable(sample) ? [...on, "memory"] : on)];
}

/** What `sample` reaches of the marks that were `setAside`, in words, or nothing. PURE. */
function ownWords(sample: HostSample, setAside: readonly SetAside[]): string[] {
  if (setAside.length === 0) return [];
  const reasons = [...hit(ALL_MARKS.filter((mark) => isAside(mark, setAside)), sample), ...(setAside.includes("load") ? loadReason(sample) : [])];
  return [`set aside as the board's own: ${reasons.join(", ")}`];
}

const isAside = ({ on }: Mark, setAside: readonly SetAside[]): boolean => setAside.some((each) => each === on);

const reached = (mark: Mark, sample: HostSample): boolean => mark.of(sample) >= mark.atLeast;

/** The marks of `marks` that `sample` is at or past, each as `memory some 12.0%`. PURE. */
const hit = (marks: readonly Mark[], sample: HostSample): string[] => marks.filter((mark) => reached(mark, sample)).map((mark) => `${mark.name} ${mark.of(sample).toFixed(1)}%`);

const lowMemoryReason = (sample: HostSample): string[] => (lowAvailable(sample) ? [`under ${LOW_AVAILABLE_SHARE * 100}% of memory available`] : []);

const loadReason = ({ load, cores }: HostSample): string[] => (load > cores ? [`load ${load.toFixed(1)} past ${cores} cores`] : []);

/** The host's load and cores, as starts are held by them. */
export type LoadReading = Readonly<{ load: number; cores: number }>;

/**
 * The load that starts are held by: `reading`'s, but never past the cores while that was set aside as the board's own. PURE.
 *
 * @param reading the host's load and cores now
 * @param state the host's state at the last look, or null when there is none
 */
export function heldLoad(reading: LoadReading, state: PressureState | null): LoadReading {
  return state?.setAside?.includes("load") === true ? { ...reading, load: Math.min(reading.load, reading.cores) } : reading;
}
