/**
 * It imports a type or two and nothing else, so the outcome file's check, the board's watcher and the card all share one vocabulary.
 */
import type { CiJob, CiRun } from "../../plugins/contracts/code-host.ts";

/** A fleet job, by the ID the job service gave it. */
export type FleetJobWait = Readonly<{ kind: "fleetJob"; id: string }>;
/** A workflow run, by its repository (`owner/name`) and run ID; with `job` or `artifact` (never both), one job or one artifact of it, by its exact name. */
export type CiRunWait = Readonly<{ kind: "ciRun"; repository: string; runId: number; job?: string; artifact?: string }>;
/** A pull request, by its address, until it has merged or until a review has landed on its current head. */
export type PullRequestWait = Readonly<{ kind: "pullRequest"; url: string; until: "merged" | "reviewed" }>;
/** A ticket, by its key, until the tracker has it done. */
export type TicketWait = Readonly<{ kind: "ticket"; key: string; until: "done" }>;

/** A fleet lease, by its exact holder (`fleet-jobs:<job id>`) or its exact label (a job's label is its ticket key), until no lease in the list has it. */
export type FleetLeaseWait = Readonly<{ kind: "fleetLease"; name: string }>;
/** The fleet as a whole, until no `capture` or `maintain` lease is held: `read` leases are shared with captures and do not count. */
export type FleetFreeWait = Readonly<{ kind: "fleetFree" }>;

/** Something only the person's own session can do (run a command on their machine, read the board): the exact ask, and the session answers it through the board's API. `holdsMerge: false` says the ask does not concern the run's pull request, which is then not held (HEY-404). */
export type SessionWait = Readonly<{ kind: "session"; ask: string; escalation?: string; holdsMerge?: false }>;

/** One event a worker declared it waits on. */
export type Wait = FleetJobWait | CiRunWait | PullRequestWait | TicketWait | SessionWait | FleetLeaseWait | FleetFreeWait;

/** Why the board woke a worker: what it waited on finished, one of it failed, or the wait passed its deadline (`on` says what was still pending then, when the wait was declared). */
export type Woke = Readonly<{ at: number; why: "finished" | "failed" | "late"; on?: string; stuck?: readonly string[] }>;

/** What a CI run reading found beyond the run: nothing for a whole run, the jobs of a stuck one (`key` names the run and attempt), the jobs of the name waited on (`all` is every job's name), or the artifact's creation time, or why one of its name will not do. */
export type CiFacts =
  | Readonly<{ what: "run" }>
  | Readonly<{ what: "stuck"; key: string; attempt: number; done: readonly CiJob[]; idle: readonly Readonly<{ name: string; forMs: number }>[] }>
  | Readonly<{ what: "job"; jobs: readonly CiJob[]; all: readonly string[] }>
  | Readonly<{ what: "artifact"; createdAt: string | null; unusable: "older" | "expired" | null }>;

/** How much of a job's or a run's work is done: pages of a fleet job, jobs of a CI run. */
export type Progress = Readonly<{ done: number; total: number }>;

/** What the job service says of a fleet job. `estimatedFinish` is epoch milliseconds; `reason` is why it failed or was cancelled, and `results` where its results are. */
export type JobFacts = Readonly<{ state: string; reason: string | null; results: string | null; progress: Progress | null; estimatedFinish: number | null }>;

/** One lease the fleet holds, as far as the board reads it: who holds it, of which kind, under which label, and on how many boxes (null when the listing does not say). */
export type HeldLease = Readonly<{ holder: string; kind: string; label: string; boxes: number | null }>;

/** What the code host says of a pull request: its state, and the review on its current head (only read for a `reviewed` wait on an open one). */
export type PullFacts = Readonly<{ state: "OPEN" | "MERGED" | "CLOSED"; review: "APPROVED" | "CHANGES_REQUESTED" | null }>;

/** Where an item that could be read stands: not yet over, over well, or over badly. */
export type Settled = "pending" | "finished" | "failed";

/**
 * One item as the board last read it. An item that could not be read (the read said nothing, threw or timed out) is `unreadable`: it is neither finished nor failed, so a flaky read never wakes a worker with a
 * false alarm, and the card says why it could not be read.
 */
export type Reading =
  | Readonly<{ wait: Wait; status: "unreadable"; why: string }>
  | Readonly<{ wait: FleetJobWait; status: Settled; job: JobFacts }>
  | Readonly<{ wait: CiRunWait; status: Settled; run: CiRun; facts?: CiFacts }>
  | Readonly<{ wait: PullRequestWait; status: Settled; pull: PullFacts }>
  | Readonly<{ wait: TicketWait; status: Settled; stateType: string }>
  | Readonly<{ wait: SessionWait; status: "pending" | "finished"; result: string | null }>
  | Readonly<{ wait: FleetLeaseWait | FleetFreeWait; status: "pending" | "finished"; held: readonly HeldLease[] }>;

/**
 * The job or artifact a CI run wait narrows to, as words (`job build`), or null for the whole run.
 * @param wait a run, job or artifact item
 * @returns the words
 */
const narrowedTo = (wait: CiRunWait): string | null => {
  if (wait.job !== undefined) return `job ${oneLine(wait.job)}`;
  return wait.artifact === undefined ? null : `artifact ${oneLine(wait.artifact)}`;
};

/**
 * An item's identity, the same for the same event however it was spelt: what a reading is remembered by, and what a repeated declaration is compared on. PURE.
 * @param wait the item
 */
export function waitKey(wait: Wait): string {
  switch (wait.kind) {
    case "fleetJob": return `fleetJob:${wait.id}`;
    case "ciRun": return `ciRun:${wait.repository}#${wait.runId}${wait.job === undefined ? "" : `:job:${wait.job}`}${wait.artifact === undefined ? "" : `:artifact:${wait.artifact}`}`;
    case "pullRequest": return `pullRequest:${wait.url}:${wait.until}`;
    case "ticket": return `ticket:${wait.key}:${wait.until}`;
    case "session": return `${wait.kind}:${wait.ask}`;
    case "fleetLease": return `fleetLease:${wait.name}`;
    case "fleetFree": return "fleet:free";
  }
}

/** The longest ask a card or a prompt quotes. */
const ASK_CHARS = 80;

/**
 * How a failed ticket wait names what the tracker did to the ticket: "marked a duplicate" for a duplicate, else "canceled". PURE.
 * @param stateType the tracker's state for the ticket
 */
export const failedWord = (stateType: string): string => (stateType === "duplicate" ? "marked a duplicate" : "canceled");

/**
 * Text on one line: every run of white space, a new line among it, becomes one space. The wake prompt is typed into a pane, where a new line submits it early. PURE.
 * @param text the text to put on one line
 */
export const oneLine = (text: string): string => text.replace(/\s+/g, " ").trim();

/**
 * An ask as the card and the wake prompt quote it: on one line, cut to {@link ASK_CHARS} characters. PURE.
 * @param ask the ask as it was written
 */
export const askCut = (ask: string): string => {
  const line = oneLine(ask);
  return line.length > ASK_CHARS ? `${line.slice(0, ASK_CHARS)}...` : line;
};

/**
 * What an item is, in the words the card and the wake prompt use for it: `fleet job fj-1`, `CI run owner/repo#9`, `pull request <address>`, `ticket A11-1`, `the person's session: <ask>`. PURE.
 * @param wait the item
 */
export function subjectOf(wait: Wait): string {
  switch (wait.kind) {
    case "fleetJob": return `fleet job ${wait.id}`;
    case "ciRun": return ciSubject(wait);
    case "pullRequest": return `pull request ${wait.url}`;
    case "ticket": return `ticket ${wait.key}`;
    case "session": return `the person's session: ${askCut(wait.ask)}`;
    case "fleetLease": return `the fleet lease of ${wait.name}`;
    case "fleetFree": return "the fleet to be free";
  }
}

/**
 * What a CI run item is, in words: `job build of CI run owner/repo#9`.
 * @param wait the CI run item
 * @returns the words
 */
function ciSubject(wait: CiRunWait): string {
  const part = narrowedTo(wait);
  return `${part === null ? "" : `${part} of `}CI run ${wait.repository}#${wait.runId}`;
}

/** What separates the items of a `wake` event's `wait`: its writer joins on it, and its readers split on it. */
export const WAIT_ITEM_SEPARATOR = "; ";

/**
 * The item `wait` as the run's log names it, which a reader of the log matches on: `fleetJob fj-1`, `ciRun owner/repo#9`, `pullRequest <address>`, `ticket A11-1`, `session <ask>`, `fleetLease A11-794`, `fleetFree`. PURE.
 * @param wait the item
 */
export function waitLabel(wait: Wait): string {
  switch (wait.kind) {
    case "fleetJob": return `${wait.kind} ${wait.id}`;
    case "ciRun": return ciLabel(wait);
    case "pullRequest": return `${wait.kind} ${wait.url}`;
    case "ticket": return `${wait.kind} ${wait.key}`;
    case "session": return `${wait.kind} ${askCut(wait.ask)}`;
    case "fleetLease": return `${wait.kind} ${wait.name}`;
    case "fleetFree": return wait.kind;
  }
}

/**
 * A CI run item as the run's log names it: `ciRun owner/repo#9 job build`.
 * @param wait the CI run item
 * @returns the label
 */
function ciLabel(wait: CiRunWait): string {
  const part = narrowedTo(wait);
  return `${wait.kind} ${wait.repository}#${wait.runId}${part === null ? "" : ` ${part}`}`;
}

/**
 * What the board told an idle worker of one pull request it waits on or opened, by URL: `sig` is the head and the kinds of trouble it was told of (a changes-requested review, red required checks, a conflict), `since` when the board first
 * saw that trouble at that head, and `told` when it delivered the prompt (absent while herdr refuses it). Kept through the worker's newer `working` notes, so a worker that declares its wait again is not told of the same trouble again, and cleared
 * when the pull request is clear of it. A changes-requested review that stands for an hour with the worker idle reads Needs you (`pool-wait-pulls.ts`).
 */
export type FedTrouble = Readonly<{ sig: string; since: number; told?: number; refusal?: string }>;

/**
 * The leases a lease reading holds, in words: `2 boxes held by A11-794`, `held by A11-794` when the listing gives no box count, or `held` when it names no label. PURE.
 * @param held the leases held
 */
export function heldWords(held: readonly HeldLease[]): string {
  const boxes = held.every((lease) => lease.boxes !== null) ? held.reduce((sum, lease) => sum + (lease.boxes ?? 0), 0) : null;
  const who = [...new Set(held.map((lease) => (lease.label === "" ? lease.holder : lease.label)))].join(", ");
  return `${boxes === null ? "" : `${boxes} ${boxes === 1 ? "box" : "boxes"} `}held${who === "" ? "" : ` by ${who}`}`;
}

/**
 * Whether an item is read through the job service's client (`tickets.fleetCommand`): a job, a lease or the free fleet. Only a setting mends a client that cannot start. PURE.
 * @param wait the item
 * @returns whether the client reads it
 */
export const readsFleetClient = (wait: Wait): boolean => wait.kind === "fleetJob" || wait.kind === "fleetLease" || wait.kind === "fleetFree";
