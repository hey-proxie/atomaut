/**
 * Nothing here throws. One call per unfinished item, and a second for a run's artifact: an item already read as finished or failed is not read again.
 */
import { execFile } from "node:child_process";
import type { CiRun } from "../../plugins/contracts/code-host.ts";
import type { CodeHost, ReviewState } from "../../plugins/contracts/code-host.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { CiRunWait, FleetFreeWait, FleetJobWait, FleetLeaseWait, HeldLease, JobFacts, Progress, PullFacts, PullRequestWait, Reading, SessionWait, TicketWait, Wait } from "./wait-types.ts";
import { isFleetJobId } from "./wait-parse.ts";
import { waitKey } from "./wait-types.ts";
import { type CiJudged, judgeArtifact, judgeJob, judgeWholeRun } from "./ci-run-judge.ts";

const MS_PER_SECOND = 1000;

/** How long one `fleet job status`, or one ask of the tracker, may run before it is cut. */
export const READ_TIMEOUT_MS = 30 * MS_PER_SECOND;

/**
 * What a read of events is given: the code host's reads, the tracker's, and the text `fleet job status <id> --json` prints (it THROWS when the program fails, cannot start or runs out of time). Every read is handed in through these seams, so a test answers them and the board supplies the real ones. The code host's reads are synchronous (its contract), so they cannot be cut here; its own `gh` timeout bounds them.
 */
export type WaitSeams = Readonly<{
  codeHost: Pick<CodeHost, "readPullState" | "readReviewState" | "readCiRun" | "readRunArtifacts">;
  /** The time a stuck run is judged at, in milliseconds. `Date.now` when absent. */
  now?: () => number;
  /** Whether the worker has been told a run is stuck, by {@link stuckKey}. False when absent. */
  stuckTold?: (key: string) => boolean;
  source: Pick<TicketSource, "stateTypes">;
  fleetJobStatus: (id: string) => Promise<string>;
  /** The text `lease list --json` prints, for a lease wait. It THROWS when the program fails, cannot start or runs out of time. Absent where the board has no client to ask. */
  fleetLeases?: () => Promise<string>;
  /** What the person's session answered to an ask, or null while it has not. It THROWS when the board's record of answers cannot be read. Absent where the board keeps no answers. */
  sessionResult?: (ask: string) => string | null;
  /** How long the tracker may take to answer, in milliseconds. {@link READ_TIMEOUT_MS} when absent. */
  readTimeoutMs?: number;
}>;

/** The program that is the job service's client, as an argv prefix: `tickets.fleetCommand`. A bare `fleet` unless a host says otherwise. */
export const DEFAULT_FLEET_COMMAND: readonly string[] = Object.freeze(["fleet"]);

/** What running the program may be given besides the job: the client's argv prefix (`tickets.fleetCommand`), how long it may run, and the environment it runs in (a test puts a stub client on its `PATH`). */
export type FleetRun = Readonly<{ command?: readonly string[]; timeoutMs?: number; env?: NodeJS.ProcessEnv }>;

/**
 * Runs `command` (`fleet` unless the host sets `tickets.fleetCommand`) with `job status <id> --json` (no shell) and answers what it printed, in `env`. Rejects, saying so, when it exits non-zero, cannot start or outlives `timeoutMs`. The ID is checked again here: it is handed to a program, and a `Wait` that was built or restored without the shape check must not be read as an option.
 * @param run what the program is run with
 * @param run.command the client's argv prefix, `fleet` by default
 * @param run.timeoutMs how long the program may run
 * @param run.env the environment it runs in
 */
export function fleetJobStatusVia({ command = DEFAULT_FLEET_COMMAND, timeoutMs = READ_TIMEOUT_MS, env = process.env }: FleetRun = {}): (id: string) => Promise<string> {
  const [program = "fleet", ...prefix] = command;
  return (id) => new Promise((resolve, reject) => {
    if (!isFleetJobId(id)) return reject(new Error(`${JSON.stringify(id)} is not a fleet job ID`));
    execFile(program, [...prefix, "job", "status", id, "--json"], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", env }, (error, stdout, stderr) => {
      if (error === null) return resolve(stdout);
      const cut = (error as NodeJS.ErrnoException & { killed?: boolean }).killed === true;
      reject(new Error(cut ? `fleet job status ${id} did not answer in ${timeoutMs / MS_PER_SECOND} s` : `fleet job status ${id} failed: ${firstLine(stderr) || firstLine(error.message)}`));
    });
  });
}

/**
 * Runs `command` with `lease list --json` (no shell) and answers what it printed, in `env`. Rejects, saying so, when it exits non-zero, cannot start or outlives `timeoutMs`.
 * @param run what the program is run with
 * @param run.command the client's argv prefix, `fleet` by default
 * @param run.timeoutMs how long the program may run
 * @param run.env the environment it runs in
 */
export function fleetLeasesVia({ command = DEFAULT_FLEET_COMMAND, timeoutMs = READ_TIMEOUT_MS, env = process.env }: FleetRun = {}): () => Promise<string> {
  const [program = "fleet", ...prefix] = command;
  return () => new Promise((resolve, reject) => {
    execFile(program, [...prefix, "lease", "list", "--json"], { encoding: "utf8", timeout: timeoutMs, killSignal: "SIGKILL", env }, (error, stdout, stderr) => {
      if (error === null) return resolve(stdout);
      const cut = (error as NodeJS.ErrnoException & { killed?: boolean }).killed === true;
      reject(new Error(cut ? `fleet lease list did not answer in ${timeoutMs / MS_PER_SECOND} s` : `fleet lease list failed: ${firstLine(stderr) || firstLine(error.message)}`));
    });
  });
}

const firstLine = (text: unknown): string => String(text ?? "").split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

const unreadable = (wait: Wait, why: string): Reading => ({ wait, status: "unreadable", why });
const whyOf = (error: unknown): string => firstLine((error as Error)?.message ?? error) || "it gave no reason";

const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isCount = (value: unknown): value is Progress => isObject(value) && Number.isFinite(value.done) && Number.isFinite(value.total) && (value.done as number) >= 0 && (value.total as number) >= 0;

const textOf = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value.trim() : null);

/**
 * Every item, in the order declared: one read for each that has not finished, and the earlier reading kept for each that has. A failed item is kept too, since the wait it fails is over. The items are read together, so a slow one does not
 * hold the others, and none throws.
 * @param waits the items, in the order declared
 * @param earlier the readings kept from an earlier check-in, keyed by the item's key
 * @param seams the seams the reads are given
 */
export function readWaits(waits: readonly Wait[], earlier: ReadonlyMap<string, Reading>, seams: WaitSeams): Promise<Reading[]> {
  return Promise.all(waits.map((wait) => {
    const kept = earlier.get(waitKey(wait));
    return kept !== undefined && keepsReading(kept) ? Promise.resolve(kept) : readWait(wait, seams);
  }));
}

/**
 * Whether an earlier reading is kept as it stands: its wait finished, or it failed and the wait it fails is over.
 * @param kept the earlier reading of the item
 * @returns whether the reading is kept
 */
function keepsReading(kept: Reading): boolean {
  return kept.status === "finished" || kept.status === "failed";
}

/**
 * One item, read once. Never throws: a host that answers in a shape the contract does not allow is an item that could not be read. A read that says nothing, throws or runs out of time is unreadable, never a verdict.
 * @param wait the item
 * @param seams the seams the read is given
 */
export async function readWait(wait: Wait, seams: WaitSeams): Promise<Reading> {
  try {
    return await readByKind(wait, seams);
  } catch (error) {
    return unreadable(wait, whyOf(error));
  }
}

async function readByKind(wait: Wait, seams: WaitSeams): Promise<Reading> {
  switch (wait.kind) {
    case "fleetJob": return await readFleetJob(wait, seams);
    case "ciRun": return await readCiRun(wait, seams);
    case "pullRequest": return await readPullRequest(wait, seams);
    case "ticket": return await readTicket(wait, seams);
    case "session": return readSession(wait, seams);
    case "fleetLease": case "fleetFree": return await readLeases(wait, seams);
  }
}

async function readFleetJob(wait: FleetJobWait, seams: WaitSeams): Promise<Reading> {
  const read = await attempt(() => seams.fleetJobStatus(wait.id));
  if ("error" in read) return unreadable(wait, whyOf(read.error));
  const job = jobFactsOf(read.value);
  if (job === null) return unreadable(wait, "the job service's status is not JSON with a state");
  return jobReading(wait, job);
}

function jobReading(wait: FleetJobWait, job: JobFacts): Reading {
  switch (job.state) {
    case "done": return { wait, status: "finished", job };
    case "failed":
    case "cancelled":
    case "canceled": return { wait, status: "failed", job: { ...job, reason: job.reason ?? `the job was ${job.state}` } };
    case "queued":
    case "running": return { wait, status: "pending", job };
    default: return unreadable(wait, `the job service gave a state this board does not know: ${job.state}`);
  }
}

/** What a read gave, or the error it threw. */
type Attempt<T> = Readonly<{ value: T }> | Readonly<{ error: unknown }>;

async function attempt<T>(read: () => Promise<T>): Promise<Attempt<T>> {
  try {
    return { value: await read() };
  } catch (error) {
    return { error };
  }
}

/**
 * The job service's status, read as far as it is understood: fields it does not know are ignored. Null when the text is not a status with a state.
 * @param text what the client printed
 */
function jobFactsOf(text: string): JobFacts | null {
  const answer = parsedStatus(text);
  if (!isObject(answer) || textOf(answer.state) === null) return null;
  const finish = typeof answer.estimatedFinish === "string" ? Date.parse(answer.estimatedFinish) : Number.NaN;
  return { state: textOf(answer.state)!, reason: textOf(answer.reason), results: textOf(answer.results) ?? textOf(answer.resultsPath), progress: progressOf(answer), estimatedFinish: Number.isFinite(finish) ? finish : null };
}

const parseOrUndefined = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * What the client printed in `text`, as JSON: the whole of it, or else from the first line that starts with `{` (a `pnpm run` banner comes before the JSON unless it is given `--silent`). Undefined when neither parses.
 * @param text what the client printed
 */
export function parsedStatus(text: string): unknown {
  const start = text.search(/^\{/m);
  return parseOrUndefined(text) ?? (start < 0 ? undefined : parseOrUndefined(text.slice(start)));
}

/**
 * A job's progress: `{ done, total }`, or the sum of per-box `{ done, total }` given as a list or as an object by box name. Null when the answer holds neither.
 * @param answer the job service's parsed status
 */
function progressOf(answer: Record<string, unknown>): Progress | null {
  for (const field of [answer.progress, answer.boxes]) {
    const progress = progressOfField(field);
    if (progress !== null) return progress;
  }
  return null;
}

/**
 * One field of the status as a job's progress: a count, or the sum of a list or object of counts. Null when the field is neither.
 * @param field the field as the status holds it
 */
function progressOfField(field: unknown): Progress | null {
  if (isCount(field)) return { done: field.done, total: field.total };
  const parts = Array.isArray(field) ? field : isObject(field) ? Object.values(field) : [];
  return parts.length > 0 && parts.every(isCount) ? { done: parts.reduce((sum, part) => sum + part.done, 0), total: parts.reduce((sum, part) => sum + part.total, 0) } : null;
}

async function readCiRun(wait: CiRunWait, seams: WaitSeams): Promise<Reading> {
  const run = await ciRunOrWhy(wait, seams);
  if (typeof run === "string") return unreadable(wait, run);
  const judged = await judgeCiRead(wait, run, seams);
  return typeof judged === "string" ? unreadable(wait, judged) : { wait, run, ...judged };
}

/**
 * The run the code host reads, or why it cannot be read. Never throws.
 * @param wait the run, job or artifact item
 * @param seams the code host's run read
 */
async function ciRunOrWhy(wait: CiRunWait, seams: WaitSeams): Promise<CiRun | string> {
  try {
    return seams.codeHost.readCiRun === undefined ? "the code host cannot read a CI run (it is older than contract 1.17)" : runOrWhy(await seams.codeHost.readCiRun(wait.repository, wait.runId));
  } catch (error) {
    return whyOf(error);
  }
}

function runOrWhy(run: CiRun | null): CiRun | string {
  return run === null ? "the code host could not read the run" : run;
}

/** Why a job or artifact of a run cannot be read with a code host that does not report it. */
const OLDER_HOST = "the code host is older than contract 4.14, so it cannot read a run's jobs or artifacts";

/**
 * The item judged from the run read, or why it cannot be. The artifacts are read AFTER the run: in the other order an artifact uploaded between the two reads of a run that then completes would be reported missing.
 * @param wait the run, job or artifact item
 * @param run the run as just read
 * @param seams the code host's artifact read, the time and what the worker was told
 * @returns the judged item, or why it could not be judged
 */
async function judgeCiRead(wait: CiRunWait, run: CiRun, seams: WaitSeams): Promise<CiJudged | string> {
  if (wait.job !== undefined) return run.jobList === undefined ? OLDER_HOST : judgeJob(run, run.jobList, wait.job);
  if (wait.artifact === undefined) return judgeWholeRun(wait, run, { now: (seams.now ?? Date.now)(), told: seams.stuckTold ?? (() => false) });
  if (seams.codeHost.readRunArtifacts === undefined || !run.startedAt) return OLDER_HOST;
  const artifacts = await seams.codeHost.readRunArtifacts(wait.repository, wait.runId, wait.artifact);
  return artifacts === null ? "the code host could not read the run's artifacts" : judgeArtifact(run, run.startedAt, artifacts);
}

async function readPullRequest(wait: PullRequestWait, seams: WaitSeams): Promise<Reading> {
  const read = await attempt(() => seams.codeHost.readPullState(wait.url));
  if ("error" in read) return unreadable(wait, whyOf(read.error));
  const state = read.value;
  if (state === "MERGED") return { wait, status: "finished", pull: { state, review: null } };
  if (state === "CLOSED") return { wait, status: "failed", pull: { state, review: null } };
  if (state !== "OPEN") return unreadable(wait, "the code host could not read the pull request");
  return wait.until === "merged" ? { wait, status: "pending", pull: { state, review: null } } : readReview(wait, seams);
}

/**
 * An open pull request waited on until reviewed: finished once a review stands on its head. Unreadable when the code host does not say what reviews it has, or throws (the reviewer's gate does not load).
 * @param wait the pull request item
 * @param seams the seams the read is given
 */
async function readReview(wait: PullRequestWait, seams: WaitSeams): Promise<Reading> {
  const read = await attempt(() => seams.codeHost.readReviewState(wait.url));
  if ("error" in read) return unreadable(wait, whyOf(read.error));
  if (read.value === null) return unreadable(wait, "the code host does not say what reviews the pull request has");
  return reviewReading(wait, read.value);
}

function reviewReading(wait: PullRequestWait, state: ReviewState): Reading {
  const review = reviewOnHead(state);
  return { wait, status: review === null ? "pending" : "finished", pull: { state: "OPEN", review } };
}

/**
 * The newest approving or change-requesting review on the head the state names, or null when there is none. A review of an older head is not a review of this one.
 * @param state the pull request's reviews and head
 */
export function reviewOnHead(state: ReviewState): PullFacts["review"] {
  const onHead = state.reviews.filter((review) => review.commit === state.head && (review.state === "APPROVED" || review.state === "CHANGES_REQUESTED")).sort((a, b) => b.at - a.at);
  return (onHead[0]?.state as PullFacts["review"]) ?? null;
}

/**
 * The state of a ticket, read once from the tracker. A duplicate will never finish, as a canceled ticket will not: the wait on it fails, and the card says which it was.
 * @param wait the ticket item
 * @param seams the tracker's answer and how long it may take
 */
async function readTicket(wait: TicketWait, seams: WaitSeams): Promise<Reading> {
  try {
    return seams.source.stateTypes === undefined
      ? unreadable(wait, "the tracker cannot say where a ticket stands")
      : ticketReading(wait, (await within(seams.source.stateTypes([wait.key]), seams.readTimeoutMs ?? READ_TIMEOUT_MS, `the tracker did not answer about ${wait.key}`)).get(wait.key));
  } catch (error) {
    return unreadable(wait, whyOf(error));
  }
}

function ticketReading(wait: TicketWait, stateType: string | undefined): Reading {
  if (stateType === undefined) return unreadable(wait, "the tracker did not know the ticket");
  return { wait, status: stateType === "completed" ? "finished" : stateType === "canceled" || stateType === "duplicate" ? "failed" : "pending", stateType };
}

/**
 * The promise's answer, or a rejection saying `what` once `ms` have passed. The timer is cleared either way.
 * @param promise the answer being waited for
 * @param ms how long to wait, in milliseconds
 * @param what what the rejection says it was
 */
async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`${what} in ${ms / MS_PER_SECOND} s`)), ms); });
  try {
    return await Promise.race([promise, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * An ask for the person's session: finished once the board holds the session's result, pending until then. It is never failed (nobody can fail an ask) and never late on its own: the worker's `until` bounds it.
 * @param wait the session item
 * @param seams the board's answers to asks
 */
function readSession(wait: SessionWait, seams: WaitSeams): Reading {
  try {
    return seams.sessionResult === undefined ? unreadable(wait, "the board keeps no answers from the person's session here") : sessionReading(wait, seams.sessionResult(wait.ask));
  } catch (error) {
    return unreadable(wait, whyOf(error));
  }
}

function sessionReading(wait: SessionWait, result: string | null): Reading {
  return { wait, status: result === null ? "pending" : "finished", result };
}

/** The lease kinds a free fleet may hold alongside a capture: a `read` lease is shared. A kind the board does not know is not listed, so it counts as held. */
const SHARED_KINDS: ReadonlySet<string> = new Set(["read"]);

/**
 * A lease wait, read once from `lease list --json`: finished when no lease it names is held (HEY-248). A listing that cannot be trusted is unreadable, never "ended".
 * @param wait the lease or free-fleet item
 * @param seams the seams a test answers; only `fleetLeases` is read
 * @returns the reading
 */
async function readLeases(wait: FleetLeaseWait | FleetFreeWait, seams: WaitSeams): Promise<Reading> {
  if (seams.fleetLeases === undefined) return unreadable(wait, "the board has no client to list fleet leases here");
  const text = await listingOf(seams.fleetLeases);
  if (text instanceof Error) return unreadable(wait, whyOf(text));
  const leases = leasesOf(text);
  if (leases === null) return unreadable(wait, "the lease list is not JSON with a list of leases that each name a holder, a kind and a label");
  const held = leases.filter((lease) => holdsWait(wait, lease));
  return { wait, status: held.length === 0 ? "finished" : "pending", held };
}

/**
 * The text `lease list --json` printed, or the error that stopped it. Never throws.
 * @param list the seam that runs the client
 * @returns the listing text, or the error
 */
async function listingOf(list: () => Promise<string>): Promise<string | Error> {
  try {
    return await list();
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

/**
 * Whether a lease holds a lease wait: it has the exact holder or label, or, for a free fleet, it is not shared.
 * @param wait the lease or free-fleet item
 * @param lease one lease of the listing
 * @returns whether the lease keeps the wait pending
 */
function holdsWait(wait: FleetLeaseWait | FleetFreeWait, lease: HeldLease): boolean {
  return wait.kind === "fleetLease" ? lease.holder === wait.name || lease.label === wait.name : !SHARED_KINDS.has(lease.kind);
}

/**
 * The leases a listing holds, or null when it is not a listing with a `leases` list whose every lease has a string `holder`, `kind` and `label`. Fields it does not know, and the queue, are ignored.
 * @param text what the client printed, possibly after a banner
 * @returns the leases, or null
 */
function leasesOf(text: string): readonly HeldLease[] | null {
  const answer = parsedStatus(text);
  if (!isObject(answer) || !Array.isArray(answer.leases)) return null;
  const entries: unknown[] = answer.leases;
  return entries.every(isReadableLease) ? entries.map((lease) => ({ holder: lease.holder, kind: lease.kind, label: lease.label, boxes: boxCount(lease.boxes) })) : null;
}

/**
 * Whether a parsed lease names a string holder, kind and label.
 * @param lease one entry of the listing's `leases`
 * @returns whether it is a lease the board can read
 */
function isReadableLease(lease: unknown): lease is Record<string, unknown> & { holder: string; kind: string; label: string } {
  return isObject(lease) && [lease.holder, lease.kind, lease.label].every((field) => typeof field === "string");
}

/**
 * How many boxes a lease holds: the length of a list of boxes, or a count.
 * @param boxes the listing's `boxes` of one lease
 * @returns the count, or null when the listing says neither
 */
function boxCount(boxes: unknown): number | null {
  if (Array.isArray(boxes)) return boxes.length;
  return typeof boxes === "number" && Number.isInteger(boxes) && boxes >= 0 ? boxes : null;
}
