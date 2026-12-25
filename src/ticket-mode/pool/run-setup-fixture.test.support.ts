/** The fakes a pool test starts from: the tracker, herdr, a run's setup and transcript, and the git and batch helpers the run tests share. */
import { createSettledPool, readsSettled } from "../pool-settle/pool-settled-fixture.ts";
import type { PreflightExec } from "./preflight.types.ts";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { afterMergeChecksPath } from "../after-merge/store.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { batchDirectory, herdrName, ticketDir } from "./pool.ts";
import { finish, resumeQueue } from "../queue/queue-transitions.ts";
import { enqueue, type Outcome, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolDeps } from "./pool-seams.types.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { type ReviewerPort } from "../reviewer-port/reviewer-port.ts";
import type { PullState, Ticket, TicketSource } from "../ticket-source/source.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakePublisher } from "../../plugins/fakes/publisher.ts";
import { reviewerOver } from "../../plugins/fakes/reviewer.ts";
import { herdr } from "./herdr-stand-in-fixture.test.support.ts";
import { programStandIns } from "./program-stand-ins.test.support.ts";

export const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
/**
 * The tracker a pool is built over by default: the tracker contract's in-memory fake (A11-159), holding no ticket, with the operations the contract requires and its keywords. The fake's
 * optional reads (`blockers`, `projectSummaries`) are left out: with them a start goes on in the background after a test has ended and writes into the state folder the test removed, and
 * the tests that exercise those reads name them (`{ ...source, blockers }`).
 */
export const fake = createFakeTracker();
export const source: TicketSource = { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords };
export const at = (ms: number) => new Date(ms).toISOString();

/** One assistant record of a Claude transcript: message `id`, written at `at` ms, with `usage`. Claude Code writes one per content block, each repeating the usage. */
export const turnLine = (id: string, at: number, usage: Record<string, number>): string =>
  JSON.stringify({ type: "assistant", timestamp: new Date(at).toISOString(), message: { id, model: "claude-sonnet-5-5", usage } });

/**
 * The transcript of session `id`, under a project that is not the worktree's, with `lines`.
 * @param root the folder the transcripts are written under
 * @param id the session id, which names the transcript file
 * @param lines the records the transcript holds, one per line
 */
export function writeTranscript(root: string, id: string, lines: readonly string[]): string {
  const file = join(root, "transcripts", "-Users-me-work", `${id}.jsonl`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
}

export const approvedPr = { repo: "nbl-ui-netbox", url: "https://github.com/x/nbl-ui-netbox/pull/1" };

/** The repository the sweep tests open pull requests in: the org's own, a clone of this host (`clones` names it under the primary's owner). */
export const SWEPT_REPO = "a11ign/nbl-ui-netbox";
export const sweptPr = `https://github.com/${SWEPT_REPO}/pull/1`;
export const SWEPT_OTHER_PR = `https://github.com/${SWEPT_REPO}/pull/2`;

export const TRUST = (path: string) => [
  " Accessing workspace:", "", ` ${path.slice(0, 40)}`, ` ${path.slice(40)}`, "",
  " Quick safety check: Is this a project you created or one you trust? (Like your own code, a",
  " ❯ No, exit", "   Yes, I trust this folder",
].join("\n");

/**
 * GitHub as the pool's tests see it (A11-160): the pull requests `pulls` describes, by number, in GitHub's own shapes, held by the code host (the fake) for every read of one, and a
 * and the logs and reruns of its failing checks, which `withCi` seeds. `pulls` is read as each read is made, so a test moves a pull
 * request by changing it; a number it has no answer for is one the code host cannot read, as `gh` refusing it was. The fake holds what the plugin would have made of the answer: the
 * feedback is worked out here from the description, as the plugin works it out from GitHub's (that is `plugins/github`'s own tests, not this file's).
 */
export type World = { codeHost: CodeHost; host: ReturnType<typeof createFakeCodeHost> };

/**
 * The agent under `name` goes to `state`, and the pool's next tick reads it.
 * @param run the pool, and the status map its agents are read from
 * @param name the herdr name of the agent
 * @param state the state the agent goes to, such as `working` or `idle`
 */
export async function agentIs(run: Pick<ReturnType<typeof setup>, "pool" | "status">, name: string, state: string) {
  run.status.set(name, state);
  await run.pool.tick();
}

type SetupGiven = { tickets?: Record<string, unknown>; source?: TicketSource; parents?: Record<string, string>; planFirst?: string[]; batch?: boolean; pluginRecord?: string; gh?: World; codeHost?: ReturnType<typeof createFakeCodeHost>; reviewerPort?: ReviewerPort; preflight?: PreflightExec; now?: () => number; clones?: Record<string, string>; wait?: (ms: number) => Promise<void>; queueWritten?: PoolDeps["queueWritten"]; trustDirs?: PoolDeps["trustDirs"]; git?: PoolDeps["git"] }

/**
 * `parents` gives a ticket its parent's key. A ticket without one is shaped as a run queued before tickets carried a parent. `git` is the pool's git.
 * The real `~/.claude.json` is never written, so each pre-trust of a run's folders is recorded in `trusted` instead.
 * @param max the most runs the pool starts at once
 * @param keys the ticket keys queued, one run each
 * @param given the options of this setup, each one a field below
 * @param given.tickets the ticket settings written into the machine's settings file
 * @param given.source the tracker the pool reads tickets from, the shared fake by default
 * @param given.parents each ticket key's parent key
 * @param given.planFirst the keys queued to plan before they work
 * @param given.batch whether the planned tickets form one batch
 * @param given.pluginRecord the path of the publisher's plugin record
 * @param given.gh the fake GitHub world the code host reads
 * @param given.codeHost the code host the pool uses in place of the fake
 * @param given.reviewerPort the reviewer the pool uses
 * @param given.preflight the check the pool runs before it starts a run
 * @param given.now the clock the pool reads
 * @param given.clones the repositories the machine clones, by name
 * @param given.wait the pause the pool takes between passes
 * @param given.queueWritten the callback run once the queue is written
 * @param given.trustDirs the function that pre-trusts a run's folders
 * @param given.git the git the pool asks, by default the stand-in outside any repository
 */

export function setup(max = 2, keys = ["NBF-1", "NBF-2", "NBF-3"], given: SetupGiven = {}) {
  const { tickets = {}, source: tracker = source, parents = {}, planFirst = [], batch = false, pluginRecord, gh, codeHost, reviewerPort, preflight, now = () => 100, clones, wait, queueWritten, trustDirs, git } = given;
  const root = tmpDir("ticket-pool-");
  const settings = parseTicketSettings({ clones: clones ?? { "nbl-ui-netbox": "/repos/nbl-ui-netbox", "nbl-ui-platform-libs": "/repos/libs" }, stateDir: join(root, "state"), tickets });
  const store = queueStoreOf(initialQueue(max, keys, { parents, planFirst, batch }));
  const { status, screen, fakeHerdr, trusted, recordTrust } = herdrAndTrust();
  const extras = extrasOf({ root, settings, pluginRecord, gh, codeHost, reviewerPort, preflight, wait, queueWritten, git });
  const deps = { trustDirs: trustDirs ?? recordTrust, settings, source: tracker, hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: fakeHerdr.run, hostFile: "/work/.agent-org/host.json", now, load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"), wait: async () => {}, ...extras };
  const pool = createSettledPool(store, deps);
  return { settings, pool, restart: () => createSettledPool(store, deps), status, fakeHerdr, entry: entryOf(store), store, root, screen, trusted };
}

function initialQueue(max: number, keys: string[], given: { parents: Record<string, string>; planFirst: string[]; batch: boolean }): Queue {
  const { parents, planFirst, batch } = given;
  const queued = keys.map((key) => (key in parents ? { ...ticket(key), parent: parents[key] } : ticket(key)));
  const plan = planFirst.length === 0 ? null : { keys: new Set(planFirst), choice: { model: "opus", effort: "max" }, batch };
  return resumeQueue(enqueue(emptyQueue(max), queued, { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: plan }));
}

function queueStoreOf(first: Queue) {
  let queue = first;
  return { get: () => queue, set: (next: Queue) => { queue = next; } };
}

function entryOf(store: ReturnType<typeof queueStoreOf>) {
  return (key: string) => store.get().entries.find((e) => e.ticket.key === key)!;
}

function herdrAndTrust() {
  const status = new Map<string, string>();
  const screen = { text: "" };
  const fakeHerdr = herdr(status, screen);
  const trusted: { dirs: string[]; at: number }[] = [];
  const recordTrust = (dirs: readonly string[]) => { trusted.push({ dirs: [...dirs], at: fakeHerdr.calls.length }); };
  return { status, screen, fakeHerdr, trusted, recordTrust };
}

function extrasOf(given: { root: string; settings: ReturnType<typeof parseTicketSettings>; pluginRecord?: string; gh?: World; codeHost?: ReturnType<typeof createFakeCodeHost>; reviewerPort?: ReviewerPort; preflight?: PreflightExec; wait?: (ms: number) => Promise<void>; queueWritten?: PoolDeps["queueWritten"]; git?: PoolDeps["git"] }) {
  const { root, settings, pluginRecord, gh, codeHost, reviewerPort, preflight, wait, queueWritten, git } = given;
  return {
    pluginRecord: pluginRecord ?? join(root, "no-plugin-record.json"), codeHost: gh?.codeHost ?? codeHost ?? createFakeCodeHost(),
    ...(reviewerPort ? { reviewer: reviewerOver(reviewerPort) } : {}),
    ...(settings.publish === null ? {} : { publisher: createFakePublisher(settings.publish.connectors, { model: settings.publish.model, effort: settings.publish.effort }) }),
    ...(preflight ? { preflight } : {}), ...(wait ? { wait } : {}), ...(queueWritten ? { queueWritten } : {}), ...programStandIns(), ...(git ? { git } : {}),
  };
}

/**
 * `setup` on NBF-1 alone, then one tick: the run is started, and `dir` is its ticket folder.
 * @param tickets the ticket settings, written into the machine's settings file
 * @param options the options passed to `setup` as they are
 */
export async function startedRun(tickets: Record<string, unknown> = {}, options: NonNullable<Parameters<typeof setup>[2]> = {}) {
  const made = setup(1, ["NBF-1"], { tickets: tickets, ...options });
  await made.pool.tick();
  return { ...made, dir: ticketDir(made.settings, "NBF-1") };
}
export const keysSent = (calls: string[][]) => calls.filter((args) => args.includes("send-keys"));
export const promptsSent = (calls: string[][]) => calls.filter((args) => args.includes("agent") && args.includes("prompt"));

/** NBF-1 started, with its agent blocked on a screen showing `pane`: the next pass reads it (A11-174). */
export async function blockedOn(pane: string) {
  const made = setup(1, ["NBF-1"]);
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "blocked");
  made.screen.text = pane;
  return made;
}

export const MERGED_PR = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/801";

/**
 * A pool over one finished run of NBF-1 that ended with `outcome`, whose pull request is `pull` and whose ticket the tracker reads as `state`. `complete`
 * records each call (and throws when `refuse` says so), and `reads` each state read, so a test sees what the board asked the tracker.
 * @param outcome the outcome the run ended with
 * @param given the tracker and run settings, each one a field below
 * @param given.state the state the tracker reads the ticket as, `started` by default
 * @param given.pull the state of the run's pull request, `merged` by default
 * @param given.refuse how many of the first calls to `complete` the tracker refuses
 * @param given.keywords the words the tracker reads a pull request by
 * @param given.note what `complete` returns, or null
 * @param given.without `complete` when the tracker has no such call
 * @param given.pulls the state of each pull request, keyed by its url
 * @param given.description the ticket's description
 * @param given.comments where each comment the board posts on the ticket is collected; left out, the tracker has no `comment`
 * @param given.refuseComments how many of the first comments the tracker refuses
 */
export function completing(outcome: Outcome, given: CompletingOptions = {}) {
  const { state = "started", pull = "merged", refuse = 0, keywords, note = null, without, pulls, description = "", comments, refuseComments = 0 } = given;
  const root = tmpDir("ticket-pool-complete-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(root, "state") });
  const calls: [string, string][] = [];
  const reads: string[][] = [];
  const tracker = completingTracker({ state, pull, pulls, keywords, note, refuse, comments, refuseComments, without, reads, calls });
  const store = queueStoreOf(finish(enqueue(emptyQueue(2), [{ ...ticket("NBF-1"), description }], { choice: { model: "sonnet", effort: "high" }, now: 0 }), "NBF-1", { outcome, now: 5 }));
  const pool = createSettledPool(store, { settings, source: tracker, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "/node", bin: "/b" }, herdr: () => "{}", now: () => 9, load: () => ({ load: 0, cores: 1 }), transcriptsRoot: root, wait: async () => {} });
  return { pool, calls, reads, entry: () => store.get().entries[0], checksPath: afterMergeChecksPath(settings.stateDir) };
}

type CompletingOptions = {
  state?: string; pull?: PullState; refuse?: number; keywords?: TicketSource["keywords"]; note?: string | null; without?: "complete";
  pulls?: Record<string, PullState>; description?: string;
  comments?: { key: string; body: string }[];
  refuseComments?: number;
};

function completingTracker(given: { state: string; pull: PullState; pulls?: Record<string, PullState>; keywords?: TicketSource["keywords"]; note: string | null; refuse: number; comments?: { key: string; body: string }[]; refuseComments: number; without?: "complete"; reads: string[][]; calls: [string, string][] }): TicketSource {
  const { state, pull, pulls, keywords, note, refuse, comments, refuseComments, without, reads, calls } = given;
  const tracker: TicketSource = { ...source, keywords, stateTypes: stateTypesOf(state, reads), pullStates: async () => new Map([["NBF-1", pulls ?? { [MERGED_PR]: pull }]]), complete: completeOf(refuse, note, calls) };
  if (without === "complete") delete tracker.complete;
  if (comments !== undefined) tracker.comment = commentOf(comments, refuseComments);
  return tracker;
}

function stateTypesOf(state: string, reads: string[][]) {
  return async (keys: string[]) => {
    reads.push([...keys]);
    return new Map(keys.map((key) => [key, state]));
  };
}

function completeOf(refuse: number, note: string | null, calls: [string, string][]) {
  let attempts = 0;
  return async (key: string, comment: string) => {
    attempts += 1;
    if (attempts <= refuse) throw new Error("Linear answered 500");
    calls.push([key, comment]);
    return note;
  };
}

function commentOf(comments: { key: string; body: string }[], refuseComments: number) {
  let refused = 0;
  return async (key: string, body: string) => {
    if (refused < refuseComments) {
      refused += 1;
      throw new Error("Linear answered 500");
    }
    comments.push({ key, body });
  };
}

export const blocks = (key: string, state: string, given: { status: string; pulls?: Record<string, "open" | "merged" | "closed"> }) => {
  const { status, pulls = {} } = given;
  return { key, state, status, pulls };
};

export const closes = (h: { calls: string[][] }, workspace: string) => h.calls.filter((args) => args.includes("close") && args.includes(workspace)).length;
/**
 * Run NBF-1 until it ends on `outcome` (null for none), and return the setup.
 * @param outcome the outcome file the run ends with, or null for none
 * @param given the options the call is given, each named below
 * @param given.max the most runs the pool starts at once
 * @param given.keys the ticket keys queued, one run each
 * @param given.tickets the ticket settings written into the machine's settings file
 * @param given.options the options passed to `setup` as they are
 */
export async function endedOn(outcome: Record<string, unknown> | null, given: { max?: number; keys?: string[]; tickets?: Record<string, unknown>; options?: NonNullable<Parameters<typeof setup>[2]> } = {}) {
  const { max = 1, keys = ["NBF-1"], tickets = {}, options = {} } = given;
  const made = setup(max, keys, { tickets: tickets, ...options });
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  if (outcome !== null) writeFileSync(join(ticketDir(made.settings, "NBF-1"), "outcome.json"), JSON.stringify(outcome));
  else spendNoOutcomeFallback(made.store);
  made.status.set(herdrName("NBF-1"), "idle");
  await made.pool.tick();
  return made;
}

/** Every run on the queue in `store` with its one fresh agent for stopping with no outcome already spent (A11-490), so the next such stop parks it as `no-outcome`, as every stop did before. */
export function spendNoOutcomeFallback(store: { get: () => Queue; set: (queue: Queue) => void }): void {
  store.set({ ...store.get(), entries: store.get().entries.map((entry) => ({ ...entry, fallbacks: ["no-outcome" as const] })) });
}

/** Every run on the queue in `store` with its one fresh planner already spent (A11-492), so a plan that cannot be attached parks it as every such plan did before. */
export function spendFreshPlanner(store: { get: () => Queue; set: (queue: Queue) => void }): void {
  store.set({ ...store.get(), entries: store.get().entries.map((entry) => ({ ...entry, fallbacks: ["fresh-planner" as const] })) });
}

export const PLANNER = { plan: "-plan-[^/]*\\.md$", planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } };

/**
 * Let the pool's attaching, which a tick starts and does not wait for, finish.
 * A pass that began reads for a start is woken by them, so the run they let start has started when this settles.
 */
export const settled = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
  await readsSettled();
};

export const BATCH_PLANNER = { plan:"-plan-[^/]*\\.md$", planner: { run: "Run the planner with: unattended: plan {keys} into {dir}", state: "Planned" } };
/** The batch `setup` queues its tickets in: `enqueue`'s first batch at the time 0. */
export const BATCH = "b0-0";
/**
 * Write a file, making its folder.
 * @param path the file to write
 * @param text what the file holds
 */
export const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

/**
 * Run a batch of NBF-1 and NBF-2 to a planned outcome, after `write` has filled its plan folder. Returns the setup and the board's log.
 * @param tracker the tracker the batch's tickets are read through
 * @param write fills the batch's plan folder, given the setup it ran in
 * @param keys the ticket keys the batch plans
 */
export async function plannedBatch(tracker: TicketSource, write: (plan: string, ran: ReturnType<typeof setup>) => void, keys: readonly string[] = ["NBF-1", "NBF-2"]) {
  let ran: ReturnType<typeof setup> | undefined;
  const written = await captureStderr(async () => {
    ran = setup(1, [...keys], { tickets: BATCH_PLANNER, source: tracker, planFirst: [...keys], batch: true });
    await ran.pool.tick();
    write(join(batchDirectory(ran.settings, BATCH), "plan"), ran);
    markBatchPlanned(ran);
    await ran.pool.tick();
    await settled();
  });
  return { ...ran!, written };
}

function markBatchPlanned(ran: ReturnType<typeof setup>) {
  writeFileSync(join(batchDirectory(ran.settings, BATCH), "outcome.json"), JSON.stringify({ kind: "planned" }));
  ran.status.set(herdrName(BATCH), "idle");
}


/** Run `act` with the board's log captured, and return the lines it wrote. */
export async function captureStderr(act: () => Promise<void>): Promise<string[]> {
  const { written } = await withStderrCaptured(act);
  return written;
}

/** Run `act` with the board's log captured, and return what it came to and the lines it wrote. */
export async function withStderrCaptured<T>(act: () => Promise<T>): Promise<{ value: T; written: string[] }> {
  const written: string[] = [];
  const write = redirectStderr(written);
  return actRestoring(act, write, written);
}

/** Send the stderr writes to `written` and return the write they replace. */
function redirectStderr(written: string[]) {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return write;
}

/**
 * Run `act`, and put the stderr write back whatever it does.
 * @param act the run to make
 * @param write the stderr write to put back
 * @param written the lines the run wrote, returned with its value
 */
async function actRestoring<T>(act: () => Promise<T>, write: typeof process.stderr.write, written: string[]): Promise<{ value: T; written: string[] }> {
  try {
    return { value: await act(), written };
  } finally {
    process.stderr.write = write;
  }
}

export const ORDERED = (plan: string) => {
  put(join(plan, "NBF-1", "NBF-1-0001-plan-a.md"), "# A\n");
  put(join(plan, "NBF-2", "NBF-2-0001-plan-b.md"), "# B\n");
  put(join(plan, "order.json"), JSON.stringify({ "NBF-1": { repo: "nbl-ui-platform-libs", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"] } }));
};

/** The committer the real-repository tests commit as. */
export const identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];
