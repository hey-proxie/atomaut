// @ts-check
/**
 * How many parallel jobs and how much memory a caller may use now (HEY-143), and whether what it asks for fits. PURE.
 *
 * A CALM HOST GIVES ALL THAT IS FREE BUT A RESERVE, A BUSY ONE A FAIR SHARE, AND ONE UNDER PRESSURE NOTHING. A host that cannot be read (no PSI, as on macOS) holds nothing back: the answer is a local estimate that says so.
 *
 * A RESERVE OF CORES AND MEMORY IS KEPT FOR SHORT WORK (HEY-156): no lease takes it, however greedy, so a review or a planning run is never held for the whole run of a reading that was given every free core. It is kept from leases and
 * long starts, not from the pool (`host-pressure/admission.ts` lets short work use it, and one long start that needs one core take one of its cores: HEY-431).
 *
 * A CALLER THAT HOLDS NOTHING MAY TAKE ONE JOB WHEN NO CORE IS FREE, as each `make` has one token of its own: a full host slows it. But only while the leases' jobs together are under the cores less the reserve, or under
 * all the cores for a `single` process, which is the short work the reserve is kept for (HEY-339). And cores kept for an ask that has waited long come first, past the few leases of one job that may pass it (HEY-306,
 * `reservation.ts`).
 *
 * THE LIVE RUNS HOLD THE CORES THEY USE (`run-cores.ts`, HEY-446), at least one while any is live, and never one each.
 *
 * A HOST SHORT OF ITS MEMORY FLOOR GIVES NOTHING (HEY-249, `floor.ts`), to the first caller as to any other.
 */
import { heldByService, unleasedServices } from "../host-pressure/resource-use/services.ts";
import type { HostSample, Sample, ServiceSample } from "../host-pressure/sample.types.ts";
import { ordinaryFloor, shortReason } from "./booking/floor.ts";
import { freeMemory, freeTokens, heldToGrowBack, holderOf, isAnyLowered, neededBytes } from "./booking/ledger.ts";
import type { Cores, TokensAndMemory } from "./budget.types.ts";
import type { Asker, Budget, Ledger, Look, ReadLook, Reserve, Wanted } from "./index.types.ts";




export const LOCAL_ESTIMATE = "no pressure figures on this host: local estimate";

export const BYTES_PER_GB = 1024 ** 3;

/** `bytes` as `6.2 GB`. PURE. */
export const gigabytes = (bytes: number): string => `${(bytes / BYTES_PER_GB).toFixed(1)} GB`;


/** The most cores and memory kept for short work. */
const RESERVE_CORES = 2;
const RESERVE_BYTES = 2 * BYTES_PER_GB;

/** A quarter of a host's cores and a tenth of its memory are the most a reserve takes, so a small host is not halved. */
const RESERVE_CORE_SHARE = 4;
const RESERVE_MEMORY_SHARE = 10;

/** What a host keeps for short work: 2 cores and 2 GB, as far as a quarter of its `cores` and a tenth of its memory (`totalBytes`) go. PURE. */
export const reserveOf = ({ cores, totalBytes }: Pick<HostSample, "cores" | "totalBytes">): Reserve => ({
  tokens: Math.min(RESERVE_CORES, Math.floor(cores / RESERVE_CORE_SHARE)),
  memoryBytes: Math.min(RESERVE_BYTES, Math.floor(totalBytes / RESERVE_MEMORY_SHARE)),
});

/** What `asker` may use now, on `look`. PURE. */
export function budgetFor(asker: Asker, look: Look): Budget {
  const { sample, state } = look;
  if ("unavailable" in sample) return { jobs: sample.cores, memoryBytes: sample.freeBytes, state: null, reason: LOCAL_ESTIMATE };
  const short = shortReason(sample);
  if (short !== null) return { jobs: 0, memoryBytes: 0, state: state?.state ?? null, reason: short, short: true };
  if (state?.state === "pressure") return nothing(state.why);
  return state?.state === "busy" ? share(asker, { ...look, sample }, state.why) : allFree({ ...look, sample });
}

/** The budget of a host under pressure, for `why`. PURE. */
function nothing(why: string): Budget {
  return { jobs: 0, memoryBytes: 0, state: "pressure", reason: `the host is under pressure (${why}): start no new batch until it is calm` };
}


/** The budget `asker` has on a busy host, as `look` reads it, busy for `why`: a fair share of what a lease may take, so a sole sharer is left the reserve too. PURE. */
function share(asker: Asker, look: ReadLook, why: string): Budget {
  const others = new Set(look.ledger.map(holderOf));
  others.delete(holderOf(asker));
  const sharers = others.size + 1;
  const { tokens, memory } = leasable(look);
  return { jobs: Math.max(1, Math.floor(tokens / sharers)), memoryBytes: Math.floor(memory / sharers), state: "busy", reason: `busy (${why}): a fair share of what is free, among ${sharers}` };
}

/** The budget of a calm host, as `look` reads it. PURE. */
function allFree(look: ReadLook): Budget {
  const { tokens, memory } = leasable(look);
  const kept = reserveWords(reserveOf(look.sample));
  const reason = `calm: all that is free${kept === "" ? "" : ` but ${kept}`} (${tokens} of ${look.sample.cores} cores, ${gigabytes(memory)})`;
  return { jobs: Math.max(1, tokens), memoryBytes: memory, state: "calm", reason };
}

/** What is kept for short work, in words, as `2 cores and 2.0 GB kept for short work` from its `tokens` and `memoryBytes`; nothing when nothing is kept. PURE. */
export const reserveWords = ({ tokens, memoryBytes }: Reserve): string => (tokens === 0 && memoryBytes === 0 ? "" : `${tokens} core${tokens === 1 ? "" : "s"} and ${gigabytes(memoryBytes)} kept for short work`);

/** The tokens and memory of `look` that a lease may take: what is free less the host's reserve, though never less than half the memory, so a host with little left is not given a lease of nothing. Once a running booking has come down, the whole reserve is kept while that lease lives (HEY-560). PURE. */
function leasable(look: ReadLook): TokensAndMemory {
  const { tokens, memory } = free(look);
  const reserve = reserveOf(look.sample);
  return { tokens: Math.max(0, tokens - reserve.tokens), memory: isAnyLowered(look.ledger) ? memoryRoom(look) : Math.max(memory - reserve.memoryBytes, Math.floor(memory / 2)) };
}

/** The memory of `look` that one lease may take, as an ask is judged by ({@link shortOfMemory}). PURE. */
export const leasableMemory = (look: ReadLook): number => leasable(look).memory;

/** The memory of `look` that jobs may take together: what is free less the host's whole reserve, with no floor of half, so that a cut count of jobs never eats the reserve (HEY-246). PURE. */
export const memoryRoom = (look: ReadLook): number => Math.max(0, free(look).memory - reserveOf(look.sample).memoryBytes);

/** The tokens and memory free beside the `runCores` the live runs hold and the leases of `ledger` on the host of `sample`. PURE. */
const free = ({ ledger, sample, runCores }: ReadLook): TokensAndMemory => ({ tokens: freeTokens(ledger, sample, runCores), memory: freeMemory(ledger, sample) });


/** The memory of a `single` process that names none and has no history (HEY-434): two, so its cap leaves Node the default heap it has under a wide lease, cut to the `room` there is, never under a gigabyte. PURE. */
export const singleBytes = (room: number): number => Math.max(BYTES_PER_GB, Math.min(2 * BYTES_PER_GB, room));

/** Why the `jobs` and `memoryBytes` wanted could never be given to `asker` on the host of `sample`, or null. PURE. */
export function neverFits(asker: Asker, { jobs, memoryBytes }: Wanted, sample: Sample): string | null {
  if ("unavailable" in sample) return null;
  const reserve = reserveOf(sample);
  const tooMany = tooManyJobs(asker, jobs, { cores: sample.cores, reserve });
  if (tooMany !== null) return tooMany;
  return tooMuchMemory(memoryBytes, sample, reserve);
}

/** The most memory the host of `sample` could ever give a lease. PURE. */
const mostMemory = (sample: HostSample): number => sample.totalBytes - ordinaryFloor(sample) - reserveOf(sample).memoryBytes;

/** `bytes`, held to the most the host of `sample` could ever give, so what was learnt never waits for ever; as they are on a host that cannot be read. PURE. */
export const heldToHost = (bytes: number, sample: Sample): number => ("unavailable" in sample ? bytes : Math.min(bytes, mostMemory(sample)));

/** Why `memoryBytes` could never be given on the host of `sample` that keeps the `reserve`, or null. The ordinary floor counts, not the one low swap raises: swap that is full today may not be tomorrow. PURE. */
function tooMuchMemory(memoryBytes: number, sample: HostSample, reserve: Reserve): string | null {
  const floor = ordinaryFloor(sample);
  const most = mostMemory(sample);
  if (memoryBytes <= most) return null;
  if (memoryBytes > sample.totalBytes) return `asks for ${gigabytes(memoryBytes)}, and the host has ${gigabytes(sample.totalBytes)}`;
  return `asks for ${gigabytes(memoryBytes)}, and at most ${gigabytes(most)} can be given: the host has ${gigabytes(sample.totalBytes)}, keeps ${gigabytes(floor)} free and keeps ${gigabytes(reserve.memoryBytes)} for short work`;
}

/** Why the asker, of the run `unit` or a shell, could never be given `jobs` of the cores of `host`, or null: the runs hold at least one token while any is live (`run-cores.ts`), and the reserve is kept from every lease. PURE. */
function tooManyJobs({ unit }: Asker, jobs: number, host: Cores): string | null {
  return unit === null ? shellTooMany(jobs, host) : runTooMany(jobs, host);
}

/** Why a shell could never be given `jobs` of the `cores` of a host that keeps the `reserve`, or null. PURE. */
function shellTooMany(jobs: number, { cores, reserve }: Cores): string | null {
  const most = Math.max(1, cores - reserve.tokens);
  if (jobs <= most) return null;
  const given = reserve.tokens === 0 ? "" : `a shell can be given at most ${most}: `;
  const kept = reserve.tokens === 0 ? "" : ` and ${reserve.tokens} are kept for short work`;
  return `asks for ${jobs} jobs, and ${given}the host has ${cores} cores${kept}`;
}

/** Why a run could never be given `jobs` of the `cores` of a host that keeps the `reserve`, or null. PURE. */
function runTooMany(jobs: number, { cores, reserve }: Cores): string | null {
  const most = Math.max(1, cores - 1 - reserve.tokens);
  if (jobs <= most) return null;
  const kept = reserve.tokens === 0 ? "" : `, and ${reserve.tokens} are kept for short work`;
  return `asks for ${jobs} jobs, and a run can be given at most ${most}: the host has ${cores} cores and the run holds one${kept}`;
}

/** Why `wanted` cannot be given to `asker` now, on `look`, or null when it fits. PURE. */
export function waitReason(asker: Asker, wanted: Wanted, look: Look): string | null {
  const { sample, state } = look;
  if ("unavailable" in sample) return null;
  if (state?.state === "pressure") return `waits while the host is under pressure (${state.why})`;
  return shortReason(sample) ?? shortOfTokens(asker, wanted, { ...look, sample }) ?? shortOfMemory(wanted, { ...look, sample });
}

/** Why `asker` must wait for the `jobs` wanted, on `look`, or null. PURE. */
function shortOfTokens(asker: Asker, { jobs }: Wanted, look: ReadLook): string | null {
  const tokens = tokensFor(asker, look);
  return jobs > tokens ? `waits for CPU: asks for ${jobs} jobs, ${tokens} free` : null;
}

/** The cores `asker` may take now, on `look`: what a lease may, and {@link ownToken}. PURE. */
export function tokensFor(asker: Asker, look: ReadLook): number {
  return Math.max(leasable(look).tokens, ownToken(asker, look.ledger, look));
}

/** The one job `asker` may take with no core free: 1 when it holds no lease of `ledger`, and the jobs of those leases are under what the host of `sample` may lease to it. PURE. */
export function ownToken(asker: Asker, ledger: Ledger, { sample }: Pick<ReadLook, "sample">): number {
  if (ledger.some((lease) => holderOf(lease) === holderOf(asker))) return 0;
  const ceiling = sample.cores - (asker.single === true ? 0 : reserveOf(sample).tokens);
  return ledger.reduce((sum, lease) => sum + lease.jobs, 0) < ceiling ? 1 : 0;
}

const SHORT_OF_MEMORY = "waits for memory";

/** Whether `reason` says an ask waits for memory. PURE. */
export const isShortOfMemoryWords = (reason: string): boolean => reason.startsWith(SHORT_OF_MEMORY);

/** Why the memory that `wanted` takes ({@link neededBytes}) does not fit on `look`, or null. PURE. */
export function shortOfMemory(wanted: Wanted, look: ReadLook): string | null {
  const memoryBytes = neededBytes(wanted, heldToGrowBack(look.ledger));
  const { memory } = leasable(look);
  return memoryBytes > memory ? memoryWait(memoryBytes, memory, unleasedServices(look.ledger, look.sample.services)) : null;
}

const NEEDS = "needs about";

/** Whether the words of a wait for memory, `reason`, say how much the command needs: those of {@link memoryWait} do, and those of the floor do not. PURE. */
export const isNamingNeed = (reason: string): boolean => reason.includes(NEEDS);

/** The wait of a command that needs `neededBytes` with `freeBytes` free, naming what is kept for the `services` that no lease covers. PURE. */
export function memoryWait(neededBytes: number, freeBytes: number, services: readonly ServiceSample[]): string {
  return `${SHORT_OF_MEMORY}: ${NEEDS} ${gigabytes(neededBytes)}, ${gigabytes(freeBytes)} free${servicesNote(services)}`;
}

/** The most services a wait names; the rest are counted. */
const NAMED_SERVICES = 3;

/** What is kept back for the heavy ones of `services`, which no lease covers, in words for a wait: the sum, then each by name, the most held first; nothing when nothing is. PURE. */
export function servicesNote(services: readonly ServiceSample[]): string {
  const held = heldByService(services);
  if (held.length === 0) return "";
  const named = held.slice(0, NAMED_SERVICES).map(({ name, bytes }) => `${name} ${gigabytes(bytes)}`);
  if (held.length > NAMED_SERVICES) named.push(`and ${held.length - NAMED_SERVICES} more`);
  return ` (${gigabytes(held.reduce((sum, { bytes }) => sum + bytes, 0))} kept for services outside runs: ${named.join(", ")})`;
}
