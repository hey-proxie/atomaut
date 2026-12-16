// @ts-check
/**
 * Whether a run or a reviewer fits the host now (HEY-143): its kind's expected peak against what is free. PURE.
 *
 * A START WAITS ON A HOST UNDER PRESSURE, OR ONE WITH LESS FREE THAN ITS KIND HAS TAKEN. What is free is the jobserver's: the live `MemAvailable` less what the leases and heavy services hold back, and a CPU token a
 * core less one for each live run, leased job and heavy service. Starts already decided on that the sample does not show yet (`claims`) are counted too. A host that cannot be read holds nothing back.
 *
 * AN IDLE BOARD ALWAYS STARTS ONE, as a caller that holds nothing may always take one job: with no live run, lease, claim or reviewer there is nothing to wait for, so an expected peak past what is free would wait for
 * ever. A reviewer is never the one: it waits until it fits.
 */
import { gigabytes, BYTES_PER_GB } from "../jobserver/budget.ts";
import { freeMemory, freeTokens, type Ledger } from "../jobserver/ledger.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { expectedPeak, type Expected, type Peaks } from "./peaks.ts";
import type { HostSample, Sample } from "./sample.ts";
import { serviceMemory } from "./services.ts";
import type { PressureState } from "./state.ts";

/** The host as the jobserver last looked at it, with what it holds and has learnt. */
export type HostView = Readonly<{ sample: Sample; state: PressureState | null; ledger: Ledger; peaks: Peaks }>;

/** What a start is: the role the board starts it as, and the keys its kind's peaks are kept under. */
export type Candidate = Readonly<{ role: string; keys: readonly string[] }>;

/** What a start decided on at `at` will take and a sample read before then does not show. */
export type Claim = Readonly<{ memoryBytes: number; tokens: number; at: number }>;

/** What the board has under way beside what the host's sample shows: its live runs, the claims of the starts since, and whether a reviewer is live, which has a scope to be seen by only some time after it starts. */
export type UnderWay = Readonly<{ runs: number; claims: readonly Claim[]; reviewing?: boolean }>;

/** A start, with what it claims; or why it waits, in full for its card and `brief` for a list. */
export type Admission = Readonly<{ start: true; claim: Omit<Claim, "at"> }> | Readonly<{ wait: string; brief: string }>;

/** What a kind with no history is taken to need: a reviewer less than a run that writes code. */
const DEFAULT_BYTES = 1.5 * BYTES_PER_GB;
const REVIEWER_BYTES = BYTES_PER_GB;
const DEFAULT_CORES = 1;

/** What a start needs, and where the figure comes from. */
type Need = Readonly<{ memoryBytes: number; tokens: number; source: string }>;

/** Whether `candidate` starts on `host` beside what is `underWay`. PURE. */
export function admit(candidate: Candidate, host: HostView, underWay: UnderWay): Admission {
  const { sample, state } = host;
  if ("unavailable" in sample) return { start: true, claim: { memoryBytes: 0, tokens: 0 } };
  if (state?.state === "pressure") return { wait: `waits while the host is under pressure (${state.why})`, brief: "host under pressure" };
  const free = freeFor(host.ledger, sample, underWay);
  const need = needOf(candidate, host.peaks);
  const idle = candidate.role !== "reviewer" && nothingUnderWay(host.ledger, sample, underWay);
  const claim = idle ? { memoryBytes: Math.min(need.memoryBytes, free.memoryBytes), tokens: Math.min(need.tokens, Math.max(1, free.tokens)) } : need;
  if (claim.memoryBytes > free.memoryBytes) return shortOfMemory(need, free.memoryBytes, serviceMemory(sample.services));
  if (claim.tokens > free.tokens && !idle) return shortOfCpu(need, free.tokens);
  return { start: true, claim: { memoryBytes: claim.memoryBytes, tokens: claim.tokens } };
}

/** What the scope of a reviewer's run starts with: a reviewer is no live run of the queue's. */
const REVIEWER_UNIT = runUnitName("reviewer-");

/** Whether nothing under way could end and make room on the host of `sample`: no live run in `runs`, no lease in `ledger`, no claim in `claims`, and no reviewer, neither one the board is `reviewing` with nor one among `scopes`. PURE. */
function nothingUnderWay(ledger: Ledger, { scopes }: HostSample, { runs, claims, reviewing }: UnderWay): boolean {
  if (reviewing === true || scopes.some(({ unit }) => unit.startsWith(REVIEWER_UNIT))) return false;
  return runs === 0 && ledger.length === 0 && claims.length === 0;
}

/** The memory and CPU tokens that neither `ledger`, the live `runs` nor the `claims` under way hold on the host of `sample`. PURE. */
function freeFor(ledger: Ledger, sample: HostSample, { runs, claims }: UnderWay): Readonly<{ memoryBytes: number; tokens: number }> {
  const claimed = (figure: (claim: Claim) => number): number => claims.reduce((sum, claim) => sum + figure(claim), 0);
  return {
    memoryBytes: Math.max(0, freeMemory(ledger, sample) - claimed((claim) => claim.memoryBytes)),
    tokens: Math.max(0, freeTokens(ledger, sample, runs) - claimed((claim) => claim.tokens)),
  };
}

/** What a start of the `role` needs: the peak that `peaks` learnt for its `keys`, else the default of its role. PURE. */
function needOf({ role, keys }: Candidate, peaks: Peaks): Need {
  const learnt = expectedPeak(peaks, keys);
  if (learnt === null) return { memoryBytes: role === "reviewer" ? REVIEWER_BYTES : DEFAULT_BYTES, tokens: DEFAULT_CORES, source: `assumed: no ${role} run of its kind has been measured` };
  return { memoryBytes: learnt.memoryBytes, tokens: Math.max(DEFAULT_CORES, Math.ceil(learnt.cores)), source: learntWords(role, learnt) };
}

/** Where the figure of a `role` run learnt from `samples` earlier ones comes from. PURE. */
const learntWords = (role: string, { samples }: Expected): string => `learnt from the last ${samples} ${role} run${samples === 1 ? "" : "s"}`;

/** The wait of a start that needs `memoryBytes`, a figure from `source`, with `free` bytes left and `kept` back for services outside runs. PURE. */
function shortOfMemory({ memoryBytes, source }: Need, free: number, kept: number): Admission {
  const services = kept > 0 ? ` (${gigabytes(kept)} kept for services outside runs)` : "";
  return { wait: `waits for memory: needs about ${gigabytes(memoryBytes)} (${source}), ${gigabytes(free)} free${services}`, brief: `needs ${gigabytes(memoryBytes)}` };
}

/** The wait of a start that needs `tokens`, a figure from `source`, with `free` CPU tokens left. PURE. */
function shortOfCpu({ tokens, source }: Need, free: number): Admission {
  const cores = `${tokens} core${tokens === 1 ? "" : "s"}`;
  return { wait: `waits for CPU: needs ${cores} (${source}), ${free} free`, brief: `needs ${cores}` };
}
