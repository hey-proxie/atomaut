/** A pool over fakes, as a pool test starts from it: its setup, the runs a test drives to a state, and the board's log captured. */

import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { createFakePublisher } from "../../../plugins/fakes/publisher.ts";
import { reviewerOver } from "../../../plugins/fakes/reviewer.ts";
import { createSettledPool, poolWorkSettled } from "../../pool-settle/pool-settled-fixture.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { enqueue } from "../../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../../queue/queue-transitions.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { batchDirectory, herdrName, ticketDirectory } from "../pool.ts";
import { herdr } from "./herdr-stand-in-fixture.test.support.ts";
import { programStandIns } from "./program-stand-ins.test.support.ts";
import type { AsyncAct, BlockerGiven, Captured, ExtrasGiven, InitialQueueGiven, SetupGiven, TrustRecord } from "./run-setup-fixture.types.ts";
import { source, ticket } from "./run-setup-fixture/default-tracker.test.support.ts";
import { BATCH, BATCH_PLANNER } from "./run-setup-fixture/planner-settings.test.support.ts";
import { queueStoreOf, spendNoOutcomeFallback } from "./run-setup-fixture/queue-store.test.support.ts";

export const at = (ms: number) => new Date(ms).toISOString();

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

const DEFAULT_CLONES = { "nbl-ui-netbox": "/repos/nbl-ui-netbox", "nbl-ui-platform-libs": "/repos/libs" };

/**
 * `parents` gives a ticket its parent's key. A ticket without one is shaped as a run queued before tickets carried a parent. `git` is the pool's git.
 * The real `~/.claude.json` is never written, so each pre-trust of a run's folders is recorded in `trusted` instead.
 * @param given the options of this setup, each one a field below
 * @param given.max the most runs the pool starts at once
 * @param given.keys the ticket keys queued, one run each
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
 * @param given.competition what a competition of two builds is run with, none by default
 */
export function setup({ max = 2, keys = ["NBF-1", "NBF-2", "NBF-3"], tickets = {}, source: tracker = source, parents = {}, planFirst = [], batch = false, pluginRecord, gh, codeHost, reviewerPort, preflight, now = () => 100, clones = DEFAULT_CLONES, wait, queueWritten, trustDirs, git, competition }: SetupGiven = {}) {
  const root = temporaryDirectory("ticket-pool-");
  const settings = parseTicketSettings({ clones, stateDir: join(root, "state"), tickets });
  const store = queueStoreOf(initialQueue(max, keys, { parents, planFirst, batch }));
  const { status, screen, fakeHerdr, trusted, recordTrust } = herdrAndTrust();
  const extras = extrasOf({ root, settings, pluginRecord, gh, codeHost, reviewerPort, preflight, wait, queueWritten, git });
  const dependencies = { trustDirs: trustDirs ?? recordTrust, settings, source: tracker, hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: fakeHerdr.run, hostFile: "/work/.agent-org/host.json", now, load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"), wait: async () => {}, ...extras, ...(competition && { competition }) };
  const pool = createSettledPool(store, dependencies);
  return { settings, pool, restart: () => createSettledPool(store, dependencies), status, fakeHerdr, entry: entryOf(store), store, root, screen, trusted };
}

function initialQueue(max: number, keys: string[], given: InitialQueueGiven): Queue {
  const { parents, planFirst, batch } = given;
  const queued = keys.map((key) => (Object.hasOwn(parents, key) ? { ...ticket(key), parent: parents[key] } : ticket(key)));
  const plan = planFirst.length === 0 ? null : { keys: new Set(planFirst), choice: { model: "opus", effort: "max" }, batch };
  return resumeQueue(enqueue(emptyQueue(max), queued, { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: plan ?? undefined }));
}

function entryOf(store: ReturnType<typeof queueStoreOf>) {
  return (key: string) => present(store.get().entries.find((entry) => entry.ticket.key === key), "the queue entry of the ticket key");
}

function herdrAndTrust() {
  const status = new Map<string, string>();
  const screen = { text: "" };
  const fakeHerdr = herdr(status, screen);
  const trusted: TrustRecord[] = [];
  const recordTrust = (directories: readonly string[]) => { trusted.push({ dirs: [...directories], at: fakeHerdr.calls.length }); };
  return { status, screen, fakeHerdr, trusted, recordTrust };
}

function extrasOf(given: ExtrasGiven) {
  const { root, settings, pluginRecord, gh, codeHost, reviewerPort, preflight, wait, queueWritten, git } = given;
  return {
    pluginRecord: pluginRecord ?? join(root, "no-plugin-record.json"), codeHost: gh?.codeHost ?? codeHost ?? createFakeCodeHost(),
    ...(reviewerPort && { reviewer: reviewerOver(reviewerPort) }),
    ...(settings.publish !== null && { publisher: createFakePublisher({ connectors: settings.publish.connectors, agent: { model: settings.publish.model, effort: settings.publish.effort } }) }),
    ...(preflight && { preflight }), ...(wait && { wait }), ...(queueWritten && { queueWritten }), ...programStandIns(), ...(git && { git }),
  };
}

/**
 * `setup` on NBF-1 alone, then one tick: the run is started, and `dir` is its ticket folder.
 * @param options the options passed to `setup` as they are
 * @param options.tickets the ticket settings written into the machine's settings file
 */
export async function startedRun(options: Omit<NonNullable<Parameters<typeof setup>[0]>, "max" | "keys"> = {}) {
  const made = setup({ max: 1, keys: ["NBF-1"], ...options });
  await made.pool.tick();
  return { ...made, dir: ticketDirectory(made.settings, "NBF-1") };
}

/** NBF-1 started, with its agent blocked on a screen showing `pane`: the next pass reads it (A11-174). */
export async function blockedOn(pane: string) {
  const made = setup({ max: 1, keys: ["NBF-1"] });
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "blocked");
  made.screen.text = pane;
  return made;
}

export const blocks = (key: string, state: string, given: BlockerGiven) => {
  const { status, pulls = {} } = given;
  return { key, state, status, pulls };
};
/**
 * Run NBF-1 until it ends on `outcome` (null for none), and return the setup.
 * @param outcome the outcome file the run ends with, or null for none
 * @param given the options the call is given, each named below
 * @param given.max the most runs the pool starts at once
 * @param given.keys the ticket keys queued, one run each
 * @param given.tickets the ticket settings written into the machine's settings file
 * @param given.options the options passed to `setup` as they are
 */
export async function endedOn(outcome: Record<string, unknown> | null, given: { max?: number; keys?: string[]; tickets?: Record<string, unknown>; options?: Omit<NonNullable<Parameters<typeof setup>[0]>, "max" | "keys"> } = {}) {
  const { max = 1, keys = ["NBF-1"], tickets = {}, options = {} } = given;
  const made = setup({ max, keys, tickets: tickets, ...options });
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  if (outcome === null) {spendNoOutcomeFallback(made.store);}
  else {writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), "outcome.json"), JSON.stringify(outcome));}
  made.status.set(herdrName("NBF-1"), "idle");
  await made.pool.tick();
  return made;
}

/**
 * Let the pool's attaching, which a tick starts and does not wait for, finish.
 * A pass that began reads for a start is woken by them, so the run they let start has started when this settles.
 */
export const settled = async () => {
  await poolWorkSettled();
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
    ran = setup({ max: 1, keys: [...keys], tickets: BATCH_PLANNER, source: tracker, planFirst: [...keys], batch: true });
    await ran.pool.tick();
    write(join(batchDirectory(ran.settings, BATCH), "plan"), ran);
    markBatchPlanned(ran);
    await ran.pool.tick();
    await settled();
  });
  return { ...present(ran, "the run that finished in the fixture"), written };
}

function markBatchPlanned(ran: ReturnType<typeof setup>) {
  writeFileSync(join(batchDirectory(ran.settings, BATCH), "outcome.json"), JSON.stringify({ kind: "planned" }));
  ran.status.set(herdrName(BATCH), "idle");
}

/** Run `act` with the board's log captured, and return the lines it wrote. */
export async function captureStderr(act: AsyncAct): Promise<string[]> {
  const { written } = await withStderrCaptured(act);
  return written;
}

/** Run `act` with the board's log captured, and return what it came to and the lines it wrote. */
export async function withStderrCaptured<T>(act: AsyncAct<T>): Promise<Captured<T>> {
  const written: string[] = [];
  const write = redirectStderr(written);
  return actRestoring(act, write, written);
}

/** Send the stderr writes to `written` and return the write they replace. */
function redirectStderr(written: string[]) {
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(chunk); return true; }) as typeof process.stderr.write;
  return write;
}

/**
 * Run `act`, and put the stderr write back whatever it does.
 * @param act the run to make
 * @param write the stderr write to put back
 * @param written the lines the run wrote, returned with its value
 */
async function actRestoring<T>(act: AsyncAct<T>, write: typeof process.stderr.write, written: string[]): Promise<Captured<T>> {
  try {
    return { value: await act(), written };
  } finally {
    process.stderr.write = write;
  }
}

/** The committer the real-repository tests commit as. */
export const identity = ["-c", "user.name=t", "-c", "user.email=t@example.invalid"];
