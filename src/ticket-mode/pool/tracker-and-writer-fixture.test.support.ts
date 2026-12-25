/** The tracker states, writer runs, review rounds and blocker fixtures the ticket tests share. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { herdrName, ticketDir } from "./pool.ts";
import { type Queue, type WriterForm } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolDeps } from "./pool-context.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import { queueWriter, writerOf } from "../queue-store/queue.ts";
import { writerDirectory } from "../ticket-source/ticket-paths.ts";
import type { ReviewBrief } from "../../plugins/contracts/reviewer.ts";
import { REVIEWER_LOGIN, type RepostAnswer, type ReviewerPort, type ReviewerRef, type ReviewerSettled } from "../reviewer-port/reviewer-port.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { CREATED_FILE } from "../run-filing/writer.ts";
import { source, ticket, endedOn, at, sweptPr, setup, agentIs, approvedPr } from "./run-setup-fixture.test.support.ts";
import { idleVerdict, idleTeardown, roundStarted } from "./pull-and-reviewer-fixture.test.support.ts";

/**
 * The run of NBF-1 ended on `outcome`, with its ticket held In Progress as the board holds a worked ticket.
 * @param outcome the outcome file the run ends with
 * @param made the tracker the run is read through, with its recorded calls
 * @param extra further options for the run's setup
 */
export const doneRun = (outcome: Record<string, unknown>, made: ReturnType<typeof doneTracker>, extra: Record<string, unknown> = {}) =>
  endedOn(outcome, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: made.tracker, ...extra } });

/**
 * A tracker that holds NBF-1 in `In Progress` and completes it, updates its text and reads it back, recording each call. `control` holds, refuses or
 * answers each call: `hold` keeps `complete` open, `refuse` throws from it, and `note` is the tracker's answer when it cannot complete the ticket.
 * @param title the ticket's title as the tracker holds it
 */
export function doneTracker(title = "Old title") {
  const { tracker: base, current } = stateTracker();
  const calls: { op: string; args: unknown[] }[] = [];
  const control: DoneControl = { hold: null, refuse: null, note: null, refuseUpdate: false, title };
  const tracker: TicketSource = { ...base,
    read: async (key) => ({ ...ticket(key), title: control.title, description: "Old description" }),
    complete: completeDoneOf(current, calls, control),
    updateTicketText: updateTicketTextOf(calls, control) };
  return { tracker, current, calls, control };
}

type DoneControl = { hold: Promise<void> | null; refuse: string | null; note: string | null; refuseUpdate: boolean; title: string };

function completeDoneOf(current: Map<string, string>, calls: { op: string; args: unknown[] }[], control: DoneControl) {
  return async (key: string, comment: string) => {
    calls.push({ op: "complete", args: [key, comment] });
    if (control.hold !== null) await control.hold;
    if (control.refuse !== null) throw new Error(control.refuse);
    if (control.note !== null) return control.note;
    current.set(key, "Done");
    return null;
  };
}

function updateTicketTextOf(calls: { op: string; args: unknown[] }[], control: DoneControl) {
  return async (key: string, text: { title?: string }) => {
    calls.push({ op: "updateTicketText", args: [key, text] });
    if (control.refuseUpdate) throw new Error("Linear refused the update");
    Object.assign(control, { title: text.title ?? control.title });
  };
}

/**
 * A tracker that keeps each ticket's state by name, as Linear does: a ticket still in Todo moves to the working state, and a restore moves it back
 * only while it is still there. `control.refuseRestore` is the message a restore is refused with, while it is set, and `control.hold` keeps a restore
 * waiting until it resolves.
 */
export function stateTracker() {
  const current = new Map([["NBF-1", "Todo"]]);
  const control: RestoreControl = { refuseRestore: null, hold: null };
  const tracker: TicketSource = { ...source,
    moveToWorkingState: moveToWorkingOf(current),
    restoreState: restoreStateOf(current, control) };
  return { tracker, current, control };
}

type RestoreControl = { refuseRestore: string | null; hold: Promise<void> | null };

function moveToWorkingOf(current: Map<string, string>) {
  return async (key: string, state: string) => {
    const from = current.get(key) ?? "Todo";
    if (from !== "Todo") return { moved: null, note: null };
    current.set(key, state);
    return { moved: { from, to: state }, note: null };
  };
}

function restoreStateOf(current: Map<string, string>, control: RestoreControl) {
  return async (key: string, move: { from: string; to: string }) => {
    if (control.hold !== null) await control.hold;
    if (control.refuseRestore !== null) throw new Error(control.refuseRestore);
    if (current.get(key) === move.to) current.set(key, move.from);
    return null;
  };
}

/**
 * A review by `login` on `commit`, `ms` after the epoch, as GitHub answers it: the verdict a reviewer posts is one of these.
 * @param login the account that posts the review
 * @param state the review's state, such as `APPROVED`
 * @param commit the head commit the review is on
 */
export const reviewOn = (login: string, state: string, commit: string) => ({ state, submittedAt: at(200), author: { login }, commit: { oid: commit } });

/**
 * A reviewer port that starts its reviewer (open until it is closed), closes it as `closeAnswers` says in turn (`closed` once it has not been busy),
 * and retires a pull request as `retire` answers. `starts`, `closes` and `retired` record what the pool asked, in order.
 * @param given the answers of this port, each one a field below
 * @param given.closeAnswers the answer to each close, in turn
 * @param given.retire the answer to each retire, given the pull request
 * @param given.listedPulls the pull requests the session lists as its reviewers'
 */
export function reviewerWith({ closeAnswers = ["closed"], retire = () => ({ retired: true as const, report: null }), listedPulls = () => [] as string[] }: {
  closeAnswers?: ("busy" | "closed")[]; retire?: (pr: string) => { retired: true; report: string | null } | { refusal: string }; listedPulls?: () => string[];
} = {}) {
  const log = { starts: [] as ReviewerRef[], closes: [] as ReviewerRef[], retired: [] as string[] };
  let open = false;
  const port = reviewerPortOf({ log, answers: [...closeAnswers], retire, listedPulls, isOpen: () => open, setOpen: (value: boolean) => { open = value; } });
  return { port, starts: log.starts, closes: log.closes, retired: log.retired };
}

type ReviewerLife = {
  log: { starts: ReviewerRef[]; closes: ReviewerRef[]; retired: string[] }; answers: ("busy" | "closed")[];
  retire: (pr: string) => { retired: true; report: string | null } | { refusal: string }; listedPulls: () => string[];
  isOpen: () => boolean; setOpen: (value: boolean) => void;
};

function reviewerPortOf(given: ReviewerLife): ReviewerPort {
  const { log, retire, listedPulls, isOpen, setOpen } = given;
  return {
    async start(ref) { log.starts.push(ref); setOpen(true); return { label: "reviewer-7" }; },
    live: async () => isOpen(),
    close: closeOf(given),
    async retire(pr) { log.retired.push(pr); return retire(pr); },
    listedPulls: async () => listedPulls(),
    ...idleVerdict,
  };
}

function closeOf({ log, answers, setOpen }: ReviewerLife) {
  return async (ref: ReviewerRef) => {
    log.closes.push(ref);
    const state = answers.shift() ?? "closed";
    if (state === "closed") setOpen(false);
    return { state };
  };
}

/** The Done-when a ticket writes in two parts: the reviewer is quoted both. */
export const TWO_PART_TICKET = [
  "Fix the migration.", "", "## Acceptance", "", "- it migrates", "", "## Done-when", "", "### Before merge", "", "- the migration test passes", "",
  "### After merge (who runs it)", "", "- the live host runs it. The chairman, after 0.9.0 is installed, with `atomaut migrate` and a `migrated` line.", "", "## Notes", "", "- not part of it",
].join("\n");

/**
 * A review of `commit` by `login`, `minute` minutes into the hour: the reviewer's block and approval, and the order between them.
 * @param login the account that posts the review
 * @param state the review's state, such as `CHANGES_REQUESTED` or `APPROVED`
 * @param given the head commit and the minute the review is posted at
 * @param given.commit the head commit the review is on
 * @param given.minute the minute into the hour the review is posted at
 */
export const reviewAt = (login: string, state: string, given: { commit: string; minute: number }) => {
  const { commit, minute } = given;
  return { state, submittedAt: at(minute * 60_000), author: { login }, commit: { oid: commit } };
};
/**
 * A conversation comment by `login`, `minute` minutes into the hour: a reply when it follows the block.
 * @param login the account that posts the comment
 * @param minute the minute into the hour the comment is posted at
 * @param body the text of the comment
 */
export const replyAt = (login: string, minute: number, body = "This is not a defect in this diff: the live migration is run after the release.") =>
  ({ author: { login }, createdAt: at(minute * 60_000), body, url: `${sweptPr}#issuecomment-${minute}` });
export const BLOCK = (minute = 10) => reviewAt(REVIEWER_LOGIN, "CHANGES_REQUESTED", { commit: "h1", minute: minute });

/**
 * A reviewer port for the re-review tests: it records each start with the brief it was given, and its reviewer stays open and `working` until a test ends its turn (`end`), and closes only
 * once it has (a close of one still working is busy). `refuse` makes the next start refuse.
 */
export function rereviewer() {
  const starts: { ref: ReviewerRef; brief: ReviewBrief | undefined }[] = [];
  const closes: ReviewerRef[] = [];
  const reposts: string[] = [];
  const prompts: ReviewerRef[] = [];
  const control: RereviewControl = { open: false, turn: "working", refuse: null, file: null };
  const port: ReviewerPort = { ...rereviewStartAndClose(starts, closes, control), ...rereviewAnswers(reposts, prompts, control) };
  return { port, starts, closes, reposts, prompts, control, end: () => { control.turn = "ended"; } };
}

type RereviewControl = { open: boolean; turn: ReviewerSettled; refuse: string | null; file: string | null };

function rereviewStartAndClose(starts: { ref: ReviewerRef; brief: ReviewBrief | undefined }[], closes: ReviewerRef[], control: RereviewControl): Pick<ReviewerPort, "start" | "live" | "close"> {
  return {
    async start(ref: ReviewerRef, brief: ReviewBrief | undefined) {
      starts.push({ ref, brief });
      if (control.refuse !== null) return { refusal: control.refuse };
      Object.assign(control, { open: true, turn: "working" });
      return { label: "reviewer-7" };
    },
    live: async () => control.open,
    close: rereviewCloseOf(closes, control),
  };
}

function rereviewCloseOf(closes: ReviewerRef[], control: RereviewControl) {
  return async (ref: ReviewerRef) => {
    closes.push(ref);
    if (control.turn === "working") return { state: "busy" as const };
    Object.assign(control, { open: false });
    return { state: "closed" as const };
  };
}

function rereviewAnswers(reposts: string[], prompts: ReviewerRef[], control: RereviewControl): Pick<ReviewerPort, "retire" | "listedPulls" | "settled" | "verdictFileOf" | "repostVerdict" | "reprompt"> {
  return {
    retire: async () => ({ retired: true, report: null }),
    listedPulls: async () => [],
    settled: async () => (control.open ? control.turn : "gone"),
    verdictFileOf: () => control.file,
    async repostVerdict(ref: ReviewerRef, file: string) { reposts.push(file); return { posted: true }; },
    async reprompt(ref: ReviewerRef) { prompts.push(ref); return { prompted: true }; },
  };
}

/** The clock of the swept pools, in milliseconds: after the replies the tests post, and moved on by a test that posts later ones (a start's look is stamped with it, A11-235). */
export const sweptClock = { ms: 25 * 60_000 };

/**
 * A reviewer port whose reviewer has ended without a review on its head: `settled` answers `settled`, its verdict file is `file`, and each repost
 * answers the next of `reposts`. `posts` and `prompts` record what the pool asked, in order.
 */
export function unpostedReviewer({ file = "/work/verdict-1.md" as string | null, reposts = [] as RepostAnswer[], settled = "ended" as ReviewerSettled } = {}) {
  const starts: ReviewerRef[] = [];
  const posts: { ref: ReviewerRef; file: string }[] = [];
  const prompts: ReviewerRef[] = [];
  const answers = [...reposts];
  const port: ReviewerPort = { ...unpostedStart(starts), ...idleTeardown, ...unpostedAnswers({ posts, prompts, answers, file, settled }) };
  return { port, starts, posts, prompts };
}

function unpostedStart(starts: ReviewerRef[]): Pick<ReviewerPort, "start" | "live"> {
  return {
    async start(ref: ReviewerRef) { starts.push(ref); return { label: "reviewer-7" }; },
    live: async () => false,
  };
}

function unpostedAnswers(given: { posts: { ref: ReviewerRef; file: string }[]; prompts: ReviewerRef[]; answers: RepostAnswer[]; file: string | null; settled: ReviewerSettled }): Pick<ReviewerPort, "settled" | "verdictFileOf" | "repostVerdict" | "reprompt"> {
  const { posts, prompts, answers, file, settled } = given;
  return {
    settled: async () => settled,
    verdictFileOf: () => file,
    async repostVerdict(ref: ReviewerRef, path: string) { posts.push({ ref, file: path }); return answers.shift() ?? { refusal: "no answer was set", final: false }; },
    async reprompt(ref: ReviewerRef) { prompts.push(ref); return { prompted: true }; },
  };
}

/**
 * One watch of the run's pull requests and the round it queues.
 * @param ctx the run's setup, whose pool is watched
 * @param ctx.pool the pool that is watched
 * @param ctx.pool.watchFeedback the watch of the pull requests the pool runs
 */
export async function watched(ctx: { pool: { watchFeedback(): Promise<unknown> } }): Promise<void> {
  await ctx.pool.watchFeedback();
  await roundStarted();
}

export const WRITER = { writer: { run: "Run the a11ign:create-ticket skill for this request: {request}, in {dir}." } };
export const WRITER_REQUEST: { id: string; request: string; mode: "quick" | "grill"; placement: "auto" | "manual"; form: WriterForm; team?: string; model?: string; effort?: string; ticket?: string; startedFrom?: string;
  queueAfter?: QueueAfter } = { id: "w1", request: "Show the requests a person made", mode: "quick", placement: "manual", form: { repo: "nbl-ui-netbox" } };

/**
 * A new-ticket run started and seen working: its agent is under way, and the test drives what it does next.
 * @param request the fields of the request, over the defaults
 */
export async function workingRun(request: Partial<typeof WRITER_REQUEST> = {}) {
  const fixture = writing(request);
  await fixture.pool.tick();
  await agentIs(fixture, fixture.name, "working");
  return fixture;
}

/**
 * A pool with `request` queued as a new-ticket run, and the queue unpaused: its run's folder and herdr name are the test's to read.
 * The board's callback is called once the tracker is read, and asks whether the run is still wanted just before it adds the tickets.
 * @param request the fields of the request, over the defaults
 * @param given the options the call is given, each named below
 * @param given.tickets the ticket settings written into the machine's settings file
 * @param given.tracker the tracker the run's tickets are read through
 * @param given.now the clock the pool reads, or the default when omitted
 * @param given.queueWritten the board's callback that queues the run's tickets
 */
export function writing(request: Partial<typeof WRITER_REQUEST> = {}, given: { tickets?: Record<string, unknown>; tracker?: TicketSource; now?: () => number; queueWritten?: PoolDeps["queueWritten"] } = {}) {
  const { tickets = WRITER, tracker = source, now, queueWritten } = given;
  const ctx = setup(2, [], { tickets: tickets, source: tracker, now, queueWritten });
  ctx.store.set(queueWriter(ctx.store.get(), { ...WRITER_REQUEST, ...request }, 0));
  const name = herdrName(`writer-${request.id ?? WRITER_REQUEST.id}`);
  return { ...ctx, name, dir: writerDirectory(ctx.settings, request.id ?? WRITER_REQUEST.id), run: () => writerOf(ctx.store.get(), request.id ?? WRITER_REQUEST.id)! };
}

/**
 * The record the hook keeps for the keys a run's agent files: one key per line, as the PostToolUse hook appends each (A11-135).
 * @param keys the ticket keys the agent filed, in order
 */
export const recordOf = (keys: readonly string[]): string => keys.map((key) => `${JSON.stringify({ identifier: key })}\n`).join("");

/**
 * The record the hook keeps as the run's agent files each ticket, written into the run's folder.
 * @param dir the run's folder
 * @param keys the ticket keys the agent filed, in order
 */
export function recordFiled(dir: string, keys: readonly string[]): void {
  writeFileSync(join(dir, CREATED_FILE), recordOf(keys));
}

/**
 * A run started, whose agent files `record` and writes `outcome` and then goes `end`: the run's outcome is read once it is idle (A11-135).
 * @param fixture the run's setup
 * @param given the options the call is given, each named below
 * @param given.record the record the agent files its tickets in
 * @param given.outcome the outcome the agent writes last
 * @param given.end the state the agent goes to once it has written it
 */
export async function filesThenEnds(fixture: ReturnType<typeof writing>, given: { record: string; outcome: Record<string, unknown>; end: string }): Promise<void> {
  const { record, outcome, end } = given;
  await fixture.pool.tick();
  writeFileSync(join(fixture.dir, CREATED_FILE), record);
  leaveOutcome(fixture.dir, outcome);
  await agentIs(fixture, fixture.name, "working");
  await agentIs(fixture, fixture.name, end);
  await writerSettled();
}

/** Let the reads a finished writer run makes (each filed ticket read back from the tracker) settle. */
export async function writerSettled(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

/**
 * The outcome a writer run's agent writes last: `created` with the keys it filed, or `needs-human` with its reason.
 * @param dir the run's folder
 * @param outcome the outcome to write
 */
export function leaveOutcome(dir: string, outcome: Record<string, unknown>): void {
  writeFileSync(join(dir, "outcome.json"), JSON.stringify(outcome));
}

/**
 * A ticket as the tracker holds it, for the tracker's reads.
 * @param key the ticket's key
 */
export const ticketOf = (key: string): Ticket => ({ key, title: `Title ${key}`, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog",
  statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/** A tracker the board files a run's tickets through (HEY-285), each create answered by `create`. */
export function filingTracker(create: () => Promise<{ key: string; url: string }> = async () => ({ key: "NBF-1", url: "https://linear.app/x/NBF-1" })): TicketSource {
  return { ...trackerOf({ "NBF-1": { url: "https://linear.app/x/NBF-1" } }), runFiling: { resolve: async () => ({ team: "NBF", input: {} }), create } };
}

/**
 * A tracker that holds the given tickets, read back by key. A ticket it does not hold is not in the tracker.
 * @param tickets the tickets the tracker holds, by key, over the defaults of `ticketOf`
 */
export function trackerOf(tickets: Record<string, Partial<Ticket>> = {}): TicketSource {
  return { ...source, read: async (key) => (tickets[key] === undefined ? null : { ...ticketOf(key), ...tickets[key] }) as Ticket };
}

/**
 * Gives the run `key` a blocker whose pull request is on `branch`, as a run stacked on that blocker keeps (`queue.ts`'s `ended` keeps its blockers).
 * @param store the queue the run is in
 * @param store.get the queue as it is now
 * @param store.set the queue written back
 * @param key the ticket key of the run
 * @param branch the branch the blocker's pull request is on
 */
export function withBlockerOn(store: { get: () => Queue; set: (next: Queue) => void }, key: string, branch: string) {
  const queue = store.get();
  const blocker = { key: "NBF-0", state: "started", status: "In Review", branch, pulls: {} };
  store.set({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, blockers: [blocker] } : entry)) });
}

/** NBF-1 planned by a planning run whose one plan file says `plan`, once the run is read: the plans the tracker took, and the ticket (A11-134). `ticket` is what the queued ticket says of itself, such as its description or its labels. */
/** The board's words a planning run whose folder is `dir` was sent back to its planner with, in its send-back number `round` (A11-484); empty when none was sent. */
export function sentBackWords(dir: string, round = 1): string {
  const file = join(dir, `plan-refused-${round}.md`);
  return existsSync(file) ? [...readFileSync(file, "utf8").matchAll(/^The board's words: (.*)$/gm)].map((match) => match[1]).join("\n") : "";
}
/** A tracker that records each plan it is asked to attach, and refuses with `refusal` when one is given. */
export function planTracker(refusal: string | null = null) {
  const attached: { key: string; files: string[]; state: string | null }[] = [];
  const tracker: TicketSource = { ...source, attachPlan: async (key, files, state) => {
    if (refusal !== null) throw new Error(refusal);
    attached.push({ key, files: [...files], state });
    return null;
  } };
  return { tracker, attached };
}

/**
 * The run's worker writes `outcome` in `dir`, goes idle under `name`, and the pool's next tick reads it.
 * @param run the pool and the status map the worker is read from
 * @param given the options the call is given, each named below
 * @param given.dir the run's folder
 * @param given.name the herdr name of the worker
 * @param given.outcome the outcome the worker writes
 */
export async function endWith(run: Pick<ReturnType<typeof setup>, "pool" | "status">, given: { dir: string; name: string; outcome: Record<string, unknown> }) {
  const { dir, name, outcome } = given;
  writeFileSync(join(dir, "outcome.json"), JSON.stringify(outcome));
  await agentIs(run, name, "idle");
}

/**
 * A pool whose one run, NBF-1, ended with a draft pull request, as `approvedRun` has it, before anyone approves it.
 * @param options the options of the pool
 * @param options.transcript whether the run's transcript is written, true by default
 */
export async function draftOfNbf1(options: { transcript?: boolean } = {}) {
  const ctx = setup(1, ["NBF-1"]);
  await ctx.pool.tick();
  writeDraftOutcome(ctx);
  if (options.transcript !== false) writeDraftTranscript(ctx.root);
  await ctx.pool.tick();
  clearAfterDraft(ctx);
  return { ...ctx, dir: ticketDir(ctx.settings, "NBF-1") };
}

function writeDraftOutcome(ctx: ReturnType<typeof setup>) {
  ctx.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDir(ctx.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
}

function writeDraftTranscript(root: string) {
  mkdirSync(join(root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
}

function clearAfterDraft(ctx: ReturnType<typeof setup>) {
  ctx.status.delete(herdrName("NBF-1"));
  const { calls } = ctx.fakeHerdr;
  calls.length = 0;
}

/** The approval a reviewer other than the workers' account left on commit `oid`. */
export const approvalAt = (oid: string) => ({ state: "APPROVED", submittedAt: at(5), author: { login: "a11ign-reviewer" }, commit: { oid } });

export const FIRST_HEAD = `1a2b3c4d${"0".repeat(32)}`;
