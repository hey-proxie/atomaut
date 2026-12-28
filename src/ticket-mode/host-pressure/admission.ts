// @ts-check
/**
 * Whether a run or a reviewer fits the host now (HEY-143): its kind's expected peak against what is free. PURE.
 *
 * A START WAITS ON A HOST UNDER PRESSURE, OR ONE WITH LESS FREE THAN ITS KIND HAS TAKEN. What is free is the jobserver's: the live `MemAvailable` less what the leases and heavy services hold back, and a CPU token a
 * core less what the live runs use (`jobserver/run-cores.ts`, HEY-446) and one for each leased job and heavy service. Starts already decided on that the sample does not show yet (`claims`) are counted too. A host that cannot be read holds nothing back.
 *
 * A RESERVE IS KEPT FOR SHORT WORK (HEY-156): a long start (a worker, a round, a talk) sees what is free less the reserve of `reserveOf`, so a queued worker cannot take the cores a review needs. SHORT WORK
 * (a reviewer, a planning run, a new-ticket, check or publish run, a stand-off's deciding round: HEY-284) sees all of it and, on a calm host, BORROWS what measured use leaves idle: cores the load does not use and memory
 * `MemAvailable` still shows, though a lease holds them. A busy host lends nothing, since its leases are then shared fairly (`jobserver/budget.ts`) and a reading that does use its cores is never crowded past that share.
 *
 * A LONG START THAT NEEDS ONE CORE MAY TAKE ONE OF THE RESERVE'S (HEY-431), so it does not wait out a long lease beside them: on a calm host, when that need was measured (an assumed one was found to be far too small, and a CPU figure of 0 is none), the host
 * keeps at least 2 cores and ALL of them are free. Its run's use then leaves the reserve short, so a second waits until that core is free again, with no flag to keep. Its memory need still fits what is free less the reserve.
 *
 * A HOST UNDER ITS MEMORY FLOOR STARTS NOTHING (HEY-249, `jobserver/floor.ts`), the idle board's one included.
 *
 * AN IDLE BOARD ON A HOST ABOVE ITS FLOOR STARTS ONE, as a caller that holds nothing may take one job on a full host: with no live run, claim of another start or reviewer still reviewing there is nothing to wait for, so an expected peak past what
 * is free would wait for ever. With a lease held it does so only on a calm host with memory free beyond the leases and the reserve for short work (HEY-290). Where the leases hold all of that, as an hour's reading does, the one BORROWS what measured
 * use leaves idle beyond the reserve, and must fit in it whole: one lease that takes everything would else stop the whole line. A reviewer is never the one: it waits until it fits.
 */
import type { WaitOn } from "../board-view/view-types-and-filters.ts";
import { BYTES_PER_GB, gigabytes, reserveOf, reserveWords } from "../jobserver/budget.ts";
import { floorOf, shortReason } from "../jobserver/floor.ts";
import type { Ledger } from "../jobserver/index.types.ts";
import { freeMemory, freeTokens, heldFirm } from "../jobserver/ledger.ts";
import { runCores } from "../jobserver/run-cores.ts";
import type { Admission, Candidate, Claim, Free, HostView, Need, ReadHost, Standing, UnderWay } from "./admission.types.ts";
import type { FigureOf, PressedWait } from "./admission.types.ts";
import { expectedPeak } from "./peaks.ts";
import type { Expected, Peaks } from "./peaks.types.ts";
import type { HostSample, Resource } from "./sample.types.ts";
import { serviceMemory, unleasedServices } from "./services.ts";
import { isOverloaded } from "./state.ts";
import type { PressureState } from "./state.types.ts";






/** What a kind with no history is taken to need: a reviewer less than a run that writes code. */
const DEFAULT_BYTES = 1.5 * BYTES_PER_GB;
const REVIEWER_BYTES = BYTES_PER_GB;
const DEFAULT_CORES = 1;

/**
 * The roles that install, build and test, so a kind of theirs with no history is taken to need more: the smaller of {@link HEAVY_DEFAULT_BYTES} and a share of the host's memory, never less than the figure above. The update that
 * first learnt held memory dropped every sample (HEY-290), and several of them must not start at once on the small figure. A worker was measured to hold 8.1 GB.
 */
const HEAVY_ROLES: ReadonlySet<string> = new Set(["worker", "round", "talk", "reviewer"]);
const HEAVY_DEFAULT_BYTES = 9 * BYTES_PER_GB;
const HEAVY_DEFAULT_HOST_SHARE = 8;


/** The roles whose work is short, which the reserve is kept for: a review, a run that plans, a new-ticket, check or publish run, and a stand-off's deciding round (HEY-284). */
const SHORT_ROLES: ReadonlySet<string> = new Set(["reviewer", "plan", "writer", "verifier", "publish", "decide"]);


/** Whether `candidate` starts on `host` beside what is `underWay`. PURE. */
export function admit(candidate: Candidate, host: HostView, underWay: UnderWay): Admission {
  const { sample, state } = host;
  if ("unavailable" in sample) return { start: true, claim: { memoryBytes: 0, tokens: 0 } };
  if (state?.state === "pressure") return { wait: `waits while the host is under pressure (${state.why})`, brief: "host under pressure", ...pressedWait(state) };
  const short = shortReason(sample);
  if (short !== null) return { wait: short, brief: "host short of memory", on: "memory" };
  const standing = standingOf(candidate, { ...host, sample }, underWay);
  return shortfall(standing, { ...host, sample }) ?? { start: true, claim: { memoryBytes: standing.claim.memoryBytes, tokens: standing.claim.tokens } };
}

/** What the resources a host under pressure is `pressedOn` are called in a wait, in the order one is taken. */
const PRESSED: readonly (readonly [Resource, WaitOn])[] = [["cpu", "load"], ["memory", "memory"], ["io", "disk"]];

/** The `on` of a wait on a host under pressure, by what its state says is `pressedOn`: none when it names no resource. PURE. */
function pressedWait({ pressedOn = [] }: PressureState): Readonly<PressedWait> {
  const pressed = PRESSED.find(([resource]) => pressedOn.includes(resource));
  return pressed === undefined ? {} : { on: pressed[1] };
}



/** Where `candidate` stands on `host`, beside what is `underWay`. A long start sees what is free less the reserve, unless it is the idle board's one; short work sees all of it. PURE. */
function standingOf(candidate: Candidate, host: ReadHost, underWay: UnderWay): Standing {
  const { sample, state } = host;
  const all = freeFor(host.ledger, sample, underWay);
  const need = needOf(candidate, host.peaks, sample);
  const isIdle = isIdleStart(candidate, host, underWay);
  const isShort = SHORT_ROLES.has(candidate.role);
  const isSeesAll = isShort || (isIdle && host.ledger.length === 0);
  const free = isSeesAll ? all : lessReserve(all, sample);
  const claim = isIdle ? { memoryBytes: Math.min(need.memoryBytes, free.memoryBytes), tokens: Math.min(need.tokens, Math.max(1, free.tokens)) } : need;
  return { need, claim, free, unreservedTokens: all.tokens, short: isShort, idle: isIdle, room: state?.state === "calm" ? borrowable(candidate, sample, underWay) : null };
}

/** What a start of the `role` may borrow on the calm host of `sample`, beside what is `underWay`: short work all that measured use leaves idle, the only start of a board with nothing under way that less the reserve, any other start nothing. PURE. */
function borrowable({ role }: Candidate, sample: HostSample, underWay: UnderWay): Free | null {
  if (SHORT_ROLES.has(role)) return idleRoom(sample, underWay);
  return isNothingUnderWay(underWay) ? lessReserve(idleRoom(sample, underWay), sample) : null;
}

/** Whether the start of `candidate` is the idle board's one: nothing is `underWay`, and with a lease held in the `ledger` the host is calm by its `state` and memory of its `sample` is free beyond the reserve. A reviewer never is. PURE. */
function isIdleStart(candidate: Candidate, { sample, state, ledger }: ReadHost, underWay: UnderWay): boolean {
  if (candidate.role === "reviewer" || !isNothingUnderWay(underWay)) return false;
  return ledger.length === 0 || (state?.state === "calm" && lessReserve(freeFor(ledger, sample, underWay), sample).memoryBytes > 0);
}

/** Why a start of `standing` waits on the host of `sample`, judged `state`, with the leases of `ledger`, or null when its `claim` fits what is `free`, the `room` it may borrow, which `short` work is told of, or a core of the reserve; `need` is what it asks and `idle` says it is the idle board's one, which asks no CPU. PURE. */
function shortfall(standing: Standing, { sample, state, ledger }: ReadHost): Admission | null {
  const { need, claim, free, room, short, idle } = standing;
  const notes = (figure: string): string => (short ? noRoom(room, figure, state) : keptNote(sample));
  if (!doesFit(claim.memoryBytes, free.memoryBytes, room?.memoryBytes)) {
    const servicesHeld = servicesNote(serviceMemory(unleasedServices(ledger, sample.services)));
    return shortOfMemory(need, free.memoryBytes, servicesHeld + notes(`${gigabytes(room?.memoryBytes ?? 0)} unused`));
  }
  if (idle || doesFit(claim.tokens, free.tokens, room?.tokens)) return null;
  if (!canTakeReserveCore(standing, sample)) return shortOfCpu(need, free.tokens, notes(`load ${sample.load.toFixed(1)} of ${sample.cores} cores`));
  const refusal = reserveCoreRefusal(standing.unreservedTokens, reserveOf(sample).tokens, state);
  return refusal === null ? null : shortOfCpu(need, free.tokens, refusal);
}

/** The least cores a host keeps for short work for one of them to be taken by a long start: the last one is never taken. */
const LEAST_RESERVE_TO_TAKE_FROM = 2;

/** Whether a start may take a core of the reserve of the host of `sample`: one that is not `short` work, whose `need` of one core was measured, and whose `claim` of memory fits what is `free` to it, borrowing none. PURE. */
const canTakeReserveCore = ({ need, claim, free, short }: Standing, sample: HostSample): boolean =>
  !short && need.coresMeasured && need.tokens === 1 && claim.memoryBytes <= free.memoryBytes && reserveOf(sample).tokens >= LEAST_RESERVE_TO_TAKE_FROM;

/** Why a start that may take a core of the reserve gets none, on a host that keeps `kept` cores, `unreserved` of its tokens free, judged `state`; null when it takes one: a calm host with the whole reserve free. PURE. */
function reserveCoreRefusal(unreserved: number, kept: number, state: PressureState | null): string | null {
  if (state?.state !== "calm") return `; the ${kept} cores kept for short work are lent to a long start only on a calm host (the host is ${state?.state ?? "not judged yet"})`;
  if (unreserved >= kept) return null;
  return `; no core even with the reserve: ${unreserved} of the ${kept} cores kept for short work ${unreserved === 1 ? "is" : "are"} free, and a long start takes one only when all are`;
}

/** Whether a start that claims `own` fits what is `free`, or, when the host lends any, the `idle` room measured use leaves. PURE. */
const doesFit = (own: number, free: number, idle: number | undefined): boolean => own <= free || (idle !== undefined && own <= idle);

/** What `free` is once the host of `sample` has kept its reserve for short work. PURE. */
function lessReserve(free: Free, sample: HostSample): Free {
  const reserve = reserveOf(sample);
  return { memoryBytes: Math.max(0, free.memoryBytes - reserve.memoryBytes), tokens: Math.max(0, free.tokens - reserve.tokens) };
}

/** The least share of the host's memory a borrowed start leaves available, so a borrow never brings `MemAvailable` to the pressure mark (`state.ts`); it leaves the host's floor when that is more. */
const BORROW_LEAVES_SHARE = 0.05;

/**
 * What measured use of the host of `sample` leaves idle, whatever its leases hold: the cores {@link coresInUse} leaves, and the memory still available beyond the heavy services, the `claims` of the starts under way and
 * the larger of the host's floor and {@link BORROW_LEAVES_SHARE} of it. PURE.
 */
function idleRoom(sample: HostSample, { claims }: UnderWay): Free {
  const memoryBytes = sample.availableBytes - serviceMemory(sample.services) - claimedOf(claims, (claim) => claim.memoryBytes) - Math.max(floorOf(sample), BORROW_LEAVES_SHARE * sample.totalBytes);
  return { memoryBytes: Math.max(0, memoryBytes), tokens: Math.max(0, sample.cores - coresInUse(sample) - claimedOf(claims, (claim) => claim.tokens)) };
}

/** The cores the host of `sample` uses: its 1-minute load, or, past the cores on a host whose processors are not full, the share in use, since that load counts tasks that wait for a core they may not leave (HEY-451). PURE. */
function coresInUse(sample: HostSample): number {
  const { load, cores, inUse } = sample;
  const isConfined = load > cores && inUse !== undefined && !isOverloaded(sample, inUse);
  return Math.ceil(isConfined ? inUse * cores : load);
}

/** Why a short start could borrow nothing: `figure` is what measured use shows, and a host not calm, as its `state` says, lends nothing, so its `room` is null. PURE. */
const noRoom = (room: Free | null, figure: string, state: PressureState | null): string =>
  `; none idle to borrow (${room === null ? `the host is ${state?.state ?? "not judged yet"}` : figure})`;

/** Whether nothing under way could end and make room: no live run in `runs`, no claim in `claims`, and no reviewer the board is `reviewing` with. A lease is not asked about here: see {@link isIdleStart}. PURE. */
const isNothingUnderWay = ({ runs, claims, reviewing }: UnderWay): boolean => reviewing !== true && runs === 0 && claims.length === 0;

/** The sum of `figure` over the `claims`. PURE. */
const claimedOf = (claims: readonly Claim[], figure: FigureOf): number => claims.reduce((sum, claim) => sum + figure(claim), 0);

/** The memory and CPU tokens that neither `ledger`, what the live `runs` use nor the `claims` under way hold on the host of `sample`. The cores an elastic lease has on loan are free to a start, its memory is not (HEY-291). PURE. */
function freeFor(ledger: Ledger, sample: HostSample, { runs, claims }: UnderWay): Free {
  return {
    memoryBytes: Math.max(0, freeMemory(ledger, sample) - claimedOf(claims, (claim) => claim.memoryBytes)),
    tokens: Math.max(0, freeTokens(heldFirm(ledger), sample, runCores(ledger, sample, runs)) - claimedOf(claims, (claim) => claim.tokens)),
  };
}

/** What a start of the `role` needs: the peak that `peaks` learnt for its `keys`, else the default of its role on the host of `sample`. PURE. */
export function needOf({ role, keys }: Candidate, peaks: Peaks, sample: HostSample): Need {
  const learnt = expectedPeak(peaks, keys);
  if (learnt === null) return { memoryBytes: defaultBytes(role, sample), tokens: DEFAULT_CORES, coresMeasured: false, source: assumedWords(role) };
  return { memoryBytes: learnt.memoryBytes, tokens: Math.max(DEFAULT_CORES, Math.ceil(learnt.cores)), coresMeasured: learnt.cores > 0, source: learntWords(role, learnt) };
}

/** Why the figure of a `role` run is assumed: none of its kind was measured, or for a round fewer than three were (HEY-450). PURE. */
const assumedWords = (role: string): string => (role === "round" ? "assumed: fewer than 3 round runs of its kind have been measured" : `assumed: no ${role} run of its kind has been measured`);

/** What a kind of the `role` with no history is taken to need on a host of `totalBytes`. PURE. */
function defaultBytes(role: string, { totalBytes }: HostSample): number {
  const least = role === "reviewer" ? REVIEWER_BYTES : DEFAULT_BYTES;
  return HEAVY_ROLES.has(role) ? Math.max(least, Math.min(HEAVY_DEFAULT_BYTES, Math.floor(totalBytes / HEAVY_DEFAULT_HOST_SHARE))) : least;
}

/** Where the figure of a `role` run learnt from `samples` earlier ones comes from. PURE. */
const learntWords = (role: string, { samples }: Expected): string => `learnt from the last ${samples} ${role} run${samples === 1 ? "" : "s"}`;

/** What a long start is told is kept from it on the host of `sample`, in words for its wait; nothing when no reserve is kept. PURE. */
const keptNote = (sample: HostSample): string => {
  const kept = reserveWords(reserveOf(sample));
  return kept === "" ? "" : `; ${kept}`;
};

/** What is `kept` back from a start for the services outside runs, in words for its wait; nothing when none is. PURE. */
const servicesNote = (kept: number): string => (kept > 0 ? ` (${gigabytes(kept)} kept for services outside runs)` : "");

/** The wait of a start that needs `memoryBytes`, a figure from `source`, with `free` bytes left, and `notes` on what is kept back or could not be borrowed. PURE. */
function shortOfMemory({ memoryBytes, source }: Need, free: number, notes: string): Admission {
  return { wait: `waits for memory: needs about ${gigabytes(memoryBytes)} (${source}), ${gigabytes(free)} free${notes}`, brief: `needs ${gigabytes(memoryBytes)}`, on: "memory" };
}

/** The wait of a start that needs `tokens`, a figure from `source`, with `free` CPU tokens left, and `notes` on what could not be borrowed. PURE. */
function shortOfCpu({ tokens, source }: Need, free: number, notes: string): Admission {
  const cores = `${tokens} core${tokens === 1 ? "" : "s"}`;
  return { wait: `waits for CPU: needs ${cores} (${source}), ${free} free${notes}`, brief: `needs ${cores}`, on: "load" };
}
