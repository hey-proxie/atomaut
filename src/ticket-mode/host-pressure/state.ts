// @ts-check
/**
 * Whether the host is calm, busy or under pressure (HEY-143): one function, over one sample and what was said before it. PURE.
 *
 * THE MARKS ARE oomd's, NOT A SHARE OF MEMORY: what is judged is how long work stalls (PSI `avg10`), with a floor under the memory still available. OCCUPIED SWAP IS NO MARK: pages stay swapped out long after the
 * pressure that put them there, so a host judged by it stayed busy with nothing stalling and never thawed a frozen run; swapping that slows work shows as memory and io stalls. Leaving `pressure` takes {@link QUIET_SAMPLES} samples in a row
 * under its marks, so a host at the line does not start and stop work on every look.
 *
 * A RUN HELD TO A SHARE CANNOT MAKE THE HOST BUSY (HEY-451). The load counts the tasks that wait for a core they are confined to, and their waiting lifts the host's `cpu some` too. So the load past the cores means
 * an overload only while at least {@link FULL_SHARE} of the processors are in use, and under that share `cpu some` is judged without the runs held to one. When the share is not known, both are judged as they are.
 *
 * WHAT THE BOARD CAUSES ITSELF IS SET ASIDE (HEY-274): a disk or CPU stall whose main cause is the board (`board-load/share.ts`) reaches no mark, because holding work back would not end it. Memory is never set aside. The load past the
 * cores is, when the host stalls and every stall there is, is the board's; and then until it is back under the cores or something else stalls, since the 1-minute load falls long after the stall that made it.
 * Pressure does not ease over those samples once all that pressed is the board's: it holds nothing from that look on. After memory pressed it eases as ever, whatever the board stalls meanwhile.
 */
import { IO_FULL_MARK } from "./io-full-mark.ts";
export {IO_FULL_MARK} from "./io-full-mark.ts";
import { CPU_SOME_MARK } from "./cpu-some-mark.ts";
export { CPU_SOME_MARK } from "./cpu-some-mark.ts";
import { FULL_SHARE, percentOf, PROCESSOR_WINDOW_MS } from "./processor-use.ts";
import { heldUnits } from "./runnable.ts";
import type { OwnResource } from "../board-load/share.types.ts";
import type { HostSample, Resource } from "./sample.types.ts";
import type { SetAside, PressureState, Mark, LoadReading, LastLook } from "./state.types.ts";




/** The samples under the marks it takes to leave `pressure`: 15 s at one sample in 5 s. */
export const QUIET_SAMPLES = 3;

/** The share of memory still available under which the host is under pressure, whatever stalls. */
export const LOW_AVAILABLE_SHARE = 0.05;

/** The figures the pressure watch (HEY-159) holds the host against, which are the marks below: io full for `pressure`, and cpu some for `busy`. */



const PRESSURE_MARKS: readonly Mark[] = [
  { name: "memory some", on: "memory", of: ({ psi }) => psi.memory.some.avg10, atLeast: 10 },
  { name: "memory full", on: "memory", of: ({ psi }) => psi.memory.full.avg10, atLeast: 2 },
  { name: "io full", on: "io", of: ({ psi }) => psi.io.full.avg10, atLeast: IO_FULL_MARK },
];

const BUSY_MARKS: readonly Mark[] = [
  { name: "memory some", on: "memory", of: ({ psi }) => psi.memory.some.avg10, atLeast: 2 },
  { name: "cpu some", on: "cpu", of: (sample) => cpuStall(sample), atLeast: CPU_SOME_MARK },
  { name: "io some", on: "io", of: ({ psi }) => psi.io.some.avg10, atLeast: 20 },
];

/** Whether `sample` has less memory available than {@link LOW_AVAILABLE_SHARE} of it. PURE. */
export const isLowAvailable = (sample: HostSample): boolean => sample.availableBytes < sample.totalBytes * LOW_AVAILABLE_SHARE;

/** Whether it is memory that `sample` is short of, not only disk: the one pressure that leads to the OOM killer, and so the one a run is frozen for. PURE. */
export const isMemoryPressed = (sample: HostSample): boolean => isLowAvailable(sample) || hit(PRESSURE_MARKS.filter(({ on }) => on === "memory"), sample).length > 0;

/**
 * The state of the host at a sample, after the one before it. PURE.
 *
 * @param sample the look at the host
 * @param previous what was said at the look before, or null for the first
 * @param own what the board is the main cause of, when the host stalls on it
 */
export function pressureState(sample: HostSample, previous: PressureState | null, own: readonly OwnResource[] = []): PressureState {
  const now = marksOf(sample, setAsideOf(sample, own, previous));
  if (previous?.state !== "pressure" || now.state === "pressure" || hasBecomeOwn(previous, now)) return now;
  const quiet = previous.quiet + 1;
  if (quiet >= QUIET_SAMPLES) return now;
  return { ...now, state: "pressure", why: `pressure is easing, ${quiet} of ${QUIET_SAMPLES} quiet samples`, quiet, pressedOn: previous.pressedOn };
}

/** Whether all that pressed at `previous` is the board's own at `now`, so that holding work for it any longer would not end it. PURE. */
function hasBecomeOwn(previous: PressureState, now: PressureState): boolean {
  const pressedOn = previous.pressedOn ?? [];
  return pressedOn.length > 0 && pressedOn.every((resource) => (now.setAside as readonly string[] | undefined)?.includes(resource) === true);
}

const ALL_MARKS: readonly Mark[] = [...PRESSURE_MARKS, ...BUSY_MARKS];

/** What of `sample` is set aside, when the board is the main cause of what is in `own`: each stall there is of those, and, when the host stalls on nothing else, the load past the cores that they make or that was set aside at the look before (`previous`). PURE. */
function setAsideOf(sample: HostSample, own: readonly OwnResource[], previous: PressureState | null): SetAside[] {
  const stalled = new Set(ALL_MARKS.filter((mark) => hasReached(mark, sample)).map(({ on }) => on));
  const mine = own.filter((resource) => stalled.has(resource));
  const isMakesLoad = mine.length > 0 || previous?.setAside?.includes("load") === true;
  return isMakesLoad && mine.length === stalled.size && sample.load > sample.cores ? [...mine, "load"] : mine;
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
  const on = marks.filter((mark) => hasReached(mark, sample)).map((mark) => mark.on);
  return [...new Set<Resource>(isLowAvailable(sample) ? [...on, "memory"] : on)];
}

/** What `sample` reaches of the marks that were `setAside`, in words, or nothing. PURE. */
function ownWords(sample: HostSample, setAside: readonly SetAside[]): string[] {
  if (setAside.length === 0) return [];
  const reasons = [...hit(ALL_MARKS.filter((mark) => isAside(mark, setAside)), sample), ...(setAside.includes("load") ? loadReason(sample) : [])];
  return reasons.length === 0 ? [] : [`set aside as the board's own: ${reasons.join(", ")}`];
}

const isAside = ({ on }: Mark, setAside: readonly SetAside[]): boolean => (setAside as readonly string[]).includes(on);

const hasReached = (mark: Mark, sample: HostSample): boolean => mark.of(sample) >= mark.atLeast;

/** The marks of `marks` that `sample` is at or past, each as `memory some 12.0%`. PURE. */
const hit = (marks: readonly Mark[], sample: HostSample): string[] => marks.filter((mark) => hasReached(mark, sample)).map((mark) => `${mark.name} ${mark.of(sample).toFixed(1)}%`);

const lowMemoryReason = (sample: HostSample): string[] => (isLowAvailable(sample) ? [`under ${LOW_AVAILABLE_SHARE * 100}% of memory available`] : []);

/** Whether a `load` past the `cores` is an overload: the processors are full too, or the share `inUse` of them is not known. PURE. */
export const isOverloaded = ({ load, cores }: LoadReading, inUse: number | undefined): boolean => load > cores && (inUse === undefined || inUse >= FULL_SHARE);

/**
 * The host's `cpu some` at `sample` as it is judged: without the runs and services held to a share while the processors are not full. It is then the most that a run or a service that is not held waits, and never more than the host's own, since
 * pressure is a share of time that cannot be subtracted. PURE.
 */
export function cpuStall(sample: HostSample): number {
  const { psi, inUse, scopes, services } = sample;
  const host = psi.cpu.some.avg10;
  const held = heldUnits(scopes);
  const free = services.filter(({ isHeld }) => isHeld !== true);
  const isNoneHeld = held.size === 0 && free.length === services.length;
  if (isNoneHeld || inUse === undefined || inUse >= FULL_SHARE) return host;
  const others = [...scopes.filter(({ unit }) => !held.has(unit)), ...free];
  return Math.min(host, Math.max(0, ...others.map(({ cpuSome }) => cpuSome ?? 0)));
}

function loadReason({ load, cores, inUse }: HostSample): string[] {
  if (!isOverloaded({ load, cores }, inUse)) return [];
  const full = inUse === undefined ? "" : ` with ${percentOf(inUse)}% of the processors in use`;
  return [`load ${load.toFixed(1)} past ${cores} cores${full}`];
}


/**
 * The load that starts are held by at `now`, after the `look` the jobserver made last: {@link heldLoad} of `reading`, with the share in use of that look only while it is no older than {@link PROCESSOR_WINDOW_MS}. A look
 * that hangs would otherwise keep a share from before an overload, and the load would hold nothing. PURE.
 */
export function heldLoadAfter(reading: LoadReading, look: LastLook, now: number): LoadReading {
  const { state, sample } = look;
  const isFresh = !("unavailable" in sample) && now - sample.at <= PROCESSOR_WINDOW_MS;
  return heldLoad(reading, state, isFresh ? sample.inUse : undefined);
}

/**
 * The load that starts are held by: `reading`'s, but never past the cores while that was set aside as the board's own, or while the processors are not full. PURE.
 *
 * @param reading the host's load and cores now
 * @param state the host's state at the last look, or null when there is none
 * @param inUse the share of the processors in use at that look, when it is known
 */
export function heldLoad(reading: LoadReading, state: PressureState | null, inUse?: number): LoadReading {
  const isHolding = state?.setAside?.includes("load") !== true && isOverloaded(reading, inUse);
  return isHolding ? reading : { ...reading, load: Math.min(reading.load, reading.cores) };
}
