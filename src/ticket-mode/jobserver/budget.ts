// @ts-check
/**
 * How many parallel jobs and how much memory a caller may use now (HEY-143), and whether what it asks for fits. PURE.
 *
 * A CALM HOST GIVES ALL THAT IS FREE, A BUSY ONE A FAIR SHARE, AND ONE UNDER PRESSURE NOTHING. A host that cannot be read (no PSI, as on macOS) holds nothing back: the answer is a local estimate that says so.
 *
 * A CALLER THAT HOLDS NOTHING MAY ALWAYS TAKE ONE JOB, as each `make` has one token of its own: a full host slows it, and only memory or pressure holds it.
 */
import type { HostSample, Sample } from "../host-pressure/sample.ts";
import type { Pressure, PressureState } from "../host-pressure/state.ts";
import { freeMemory, freeTokens, holderOf, type Ledger } from "./ledger.ts";

/** `state` is null on a host that cannot be read. */
export type Budget = Readonly<{ jobs: number; memoryBytes: number; state: Pressure | null; reason: string }>;

/** What a budget is worked out from: the host, its state, the leases and how many runs are live. */
export type Look = Readonly<{ sample: Sample; state: PressureState | null; ledger: Ledger; runs: number }>;

/** Who asks: its run, null for a person's shell, and its process. */
export type Asker = Readonly<{ unit: string | null; pid: number }>;

export const LOCAL_ESTIMATE = "no pressure figures on this host: local estimate";

export const BYTES_PER_GB = 1024 ** 3;

/** `bytes` as `6.2 GB`. PURE. */
export const gigabytes = (bytes: number): string => `${(bytes / BYTES_PER_GB).toFixed(1)} GB`;

/** What `asker` may use now, on `look`. PURE. */
export function budgetFor(asker: Asker, look: Look): Budget {
  const { sample, state } = look;
  if ("unavailable" in sample) return { jobs: sample.cores, memoryBytes: sample.freeBytes, state: null, reason: LOCAL_ESTIMATE };
  if (state?.state === "pressure") return nothing(state.why);
  return state?.state === "busy" ? share(asker, { ...look, sample }, state.why) : allFree({ ...look, sample });
}

/** The budget of a host under pressure, for `why`. PURE. */
function nothing(why: string): Budget {
  return { jobs: 0, memoryBytes: 0, state: "pressure", reason: `the host is under pressure (${why}): start no new batch until it is calm` };
}

/** A look at a host that can be read. */
type ReadLook = Look & Readonly<{ sample: HostSample }>;

/** The budget `asker` has on a busy host, as `look` reads it, busy for `why`. PURE. */
function share(asker: Asker, look: ReadLook, why: string): Budget {
  const others = new Set(look.ledger.map(holderOf));
  others.delete(holderOf(asker));
  const sharers = others.size + 1;
  const { tokens, memory } = free(look);
  return { jobs: Math.max(1, Math.floor(tokens / sharers)), memoryBytes: Math.floor(memory / sharers), state: "busy", reason: `busy (${why}): a fair share of what is free, among ${sharers}` };
}

/** The budget of a calm host, as `look` reads it. PURE. */
function allFree(look: ReadLook): Budget {
  const { tokens, memory } = free(look);
  const reason = `calm: all that is free (${tokens} of ${look.sample.cores} cores, ${gigabytes(memory)})`;
  return { jobs: Math.max(1, tokens), memoryBytes: memory, state: "calm", reason };
}

/** The tokens and memory free for the `runs` live runs and the leases of `ledger` on the host of `sample`. PURE. */
const free = ({ ledger, sample, runs }: ReadLook): Readonly<{ tokens: number; memory: number }> => ({ tokens: freeTokens(ledger, sample.cores, runs), memory: freeMemory(ledger, sample) });

/** What is asked for. */
export type Wanted = Readonly<{ jobs: number; memoryBytes: number }>;

/** Why the `jobs` and `memoryBytes` wanted could never be given to `asker` on the host of `sample`, or null. PURE. */
export function neverFits(asker: Asker, { jobs, memoryBytes }: Wanted, sample: Sample): string | null {
  if ("unavailable" in sample) return null;
  const tooMany = tooManyJobs(asker, jobs, sample.cores);
  if (tooMany !== null) return tooMany;
  return memoryBytes > sample.totalBytes ? `asks for ${gigabytes(memoryBytes)}, and the host has ${gigabytes(sample.totalBytes)}` : null;
}

/** Why the asker, of the run `unit` or a shell, could never be given `jobs` of `cores`, or null: a run holds one token itself for as long as it asks. PURE. */
function tooManyJobs({ unit }: Asker, jobs: number, cores: number): string | null {
  if (unit === null) return jobs > cores ? `asks for ${jobs} jobs, and the host has ${cores} cores` : null;
  const most = Math.max(1, cores - 1);
  return jobs > most ? `asks for ${jobs} jobs, and a run can be given at most ${most}: the host has ${cores} cores and the run holds one` : null;
}

/** Why `wanted` cannot be given to `asker` now, on `look`, or null when it fits. PURE. */
export function waitReason(asker: Asker, wanted: Wanted, look: Look): string | null {
  const { sample, state } = look;
  if ("unavailable" in sample) return null;
  if (state?.state === "pressure") return `waits while the host is under pressure (${state.why})`;
  return shortOfTokens(asker, wanted, { ...look, sample }) ?? shortOfMemory(wanted, { ...look, sample });
}

/** Why `asker` must wait for the `jobs` wanted, on `look`, or null. PURE. */
function shortOfTokens(asker: Asker, { jobs }: Wanted, look: ReadLook): string | null {
  const holdsNothing = !look.ledger.some((lease) => holderOf(lease) === holderOf(asker));
  const tokens = Math.max(free(look).tokens, holdsNothing ? 1 : 0);
  return jobs > tokens ? `waits for CPU: asks for ${jobs} jobs, ${tokens} free` : null;
}

/** Why the `memoryBytes` wanted do not fit on `look`, or null. PURE. */
function shortOfMemory({ memoryBytes }: Wanted, look: ReadLook): string | null {
  const { memory } = free(look);
  return memoryBytes > memory ? `waits for memory: needs about ${gigabytes(memoryBytes)}, ${gigabytes(memory)} free` : null;
}
