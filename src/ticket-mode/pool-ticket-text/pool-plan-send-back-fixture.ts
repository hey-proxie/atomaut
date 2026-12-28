/** A planning run over fakes, for the tests of a plan sent back to its planner. */
import { mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import type { QueueStore } from "../pool/pool.ts";
import { batchDirectory, herdrName } from "../pool/pool.ts";
import { fakeHerdr } from "../pool/pool-fixture.ts";
import { createSettledPool, poolWorkSettled, until, untilOnly } from "../pool-settle/pool-settled-fixture.ts";
import type { Named } from "../pool-settle/pool-settled-fixture.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import { pauseQueue, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { SENT_BACK_FILE } from "./pool-plan-send-back.ts";
import type { PlanningHerdr, PlanningOptions, PlanningPlace, PlanningPoolParts, PlanningShape, PlanWriterParts, ReaderParts, ReleaseWaiter, SentBackFile } from "./pool-plan-send-back.types.ts";

export const KEY = "NBF-1";
export const OTHER = "NBF-2";
export const LINE = "Chairman session: the next release reaches every machine with its UI build.";
export const DESCRIPTION = ["Fix it.", "", "## Done-when", "", "### Before merge", "", "* The tests pass.", "", "### After merge", "", `* ${LINE}`, ""].join("\n");
/** The pool's clock starts an hour ahead of the real one, so a file the test writes now is older than a run that ends on it, as a worker's is on a real clock. */
const START = Date.now() + 3_600_000;
const settled = () => poolWorkSettled();

/**
 * Whether a herdr call is a prompt to an agent. PURE.
 * @param commandArguments the arguments of the herdr call
 */
const isPrompt = (commandArguments: readonly string[]): boolean => commandArguments.includes("agent") && commandArguments.includes("prompt");

/**
 * A pool over a planning run of NBF-1 (and NBF-2 with `batch`) over a tracker that holds both with a ticket whose After-merge line is {@link LINE}; herdr refuses every prompt while `herdrRefuses.on`. With `asyncPrompts`, the
 * synchronous herdr refuses every prompt, since a prompt over it would hold the board loop, and an async prompt waits while `heldPrompts.on`, until `heldPrompts.release()`.
 * With `spent`, the tickets have used their fresh planners, so a refused plan parks as it did before.
 * The outcome file a settle writes is dated after every earlier one, as a worker's later write is, so the board reads it as the latest.
 * @param options the planning run's options
 * @param options.batch whether NBF-1 and NBF-2 plan as one batch
 * @param options.asyncPrompts whether prompts go over the async herdr
 * @param options.description the ticket's description
 * @param options.spent whether the tickets have used their fresh planners
 */
export async function planning({ batch = false, asyncPrompts = false, description = DESCRIPTION, spent = false }: PlanningOptions = {}) {
  const place = planningPlace({ isBatch: batch });
  const tracked = planningTracker(description);
  const store = planningStore(tracked.tracker, { isBatch: batch, isSpent: spent });
  const [herdr, clock] = [planningHerdr(), { now: START }];
  const pool = planningPool(store, { place, source: tracked.source, herdr, isAsync: asyncPrompts, clock });
  await pool.tick();
  store.set(pauseQueue(store.get()));
  const tick = async () => { clock.now += 60_000; await pool.tick(); await (herdr.seen.heldPrompts.on ? settledButHeldPrompt(pool, herdr) : settled()); };
  const { directory, ...rest } = place;
  return { ...rest, dir: directory, ...herdr.seen, store, tick, clock, attached: tracked.attached, writes: planWriter({ place, status: herdr.status, tick }), ...readersOf({ place, store, calls: herdr.calls }) };
}

/** A held prompt keeps the settling of its outcome under way, so this waits for `herdr` to be asked the prompt and for everything else in `pool` to end. */
async function settledButHeldPrompt(pool: Named, herdr: PlanningHerdr): Promise<void> {
  await until(() => herdr.seen.heldPrompts.waiting.length > 0, "the held prompt");
  await untilOnly(pool, "the settling of a run's outcome");
}

function planningPlace({ isBatch }: PlanningShape): PlanningPlace {
  const root = temporaryDirectory("ticket-plan-send-back-");
  const settings = parseTicketSettings({ clones: { "agent-org": "/repos/agent-org" }, stateDir: join(root, "state"),
    tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: isBatch ? "plan {keys} into {dir}" : "plan {key} into {dir}", state: "Planned" } } });
  const directory = isBatch ? batchDirectory(settings, "b0-0") : ticketDirectory(settings, KEY);
  return { root, directory, settings, isBatch, ctxFolder: ticketDirectory(settings, KEY) };
}

/** A tracker that holds both tickets with `description`, and the keys a plan was attached to. */
function planningTracker(description: string) {
  const tracker = createFakeTracker([fakeTicket(KEY, { description }), fakeTicket(OTHER, { description })]);
  const attached: string[] = [];
  const source: TicketSource = { ...tracker, attachPlan: async (key, files, state) => { attached.push(key); return tracker.attachPlan(key, files, state); } };
  return { tracker, source, attached };
}

function planningStore(tracker: ReturnType<typeof createFakeTracker>, { isBatch, isSpent = false }: PlanningShape): QueueStore {
  const keys = isBatch ? [KEY, OTHER] : [KEY];
  let queue: Queue = resumeQueue(enqueue(emptyQueue(2), keys.map((key) => present(tracker.ticketOf(key), "the fake tracker ticket for the key")), { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: { keys: new Set(keys), choice: { model: "opus", effort: "max" }, batch: isBatch } }));
  if (isSpent) queue = { ...queue, entries: queue.entries.map((each) => ({ ...each, fallbacks: ["fresh-planner" as const] })) };
  return { get: () => queue, set: (next: Queue) => { queue = next; } };
}

/** The stand-in herdr, its refusal switch and the prompts it holds. */
function planningHerdr(): PlanningHerdr {
  const status = new Map<string, string>();
  const fake = fakeHerdr(status);
  const herdrRefuses = { on: false };
  const run = (commandArguments: string[]): string => {
    if (herdrRefuses.on && isPrompt(commandArguments)) throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: "agent_blocked" } }) });
    return fake.run(commandArguments);
  };
  const heldPrompts = { on: false, waiting: [] as ReleaseWaiter[], release: () => { heldPrompts.on = false; for (const go of heldPrompts.waiting.splice(0)) go(); } };
  return { status, run, calls: fake.calls, seen: { status, herdrRefuses, heldPrompts } };
}

function planningPool(store: QueueStore, { place, source, herdr, isAsync, clock }: PlanningPoolParts) {
  const { root, settings } = place;
  return createSettledPool(store, { settings, source, ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, ...herdrSeams(herdr, { isAsync }), hostFile: "/work/.agent-org/host.json", now: () => clock.now,
    load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"), wait: async () => {}, pluginRecord: join(root, "no-plugin-record.json"), codeHost: createFakeCodeHost() });
}

/**
 * The herdr seams of the pool: the one synchronous `run`, or, with `isAsync`, an async one that holds prompts while `seen` says to and a synchronous one that refuses them.
 */
function herdrSeams({ run, seen }: PlanningHerdr, { isAsync }: Pick<PlanningPoolParts, "isAsync">) {
  if (!isAsync) return { herdr: run };
  const syncRun = (commandArguments: string[]): string => {
    if (isPrompt(commandArguments)) throw new Error("the synchronous herdr was asked for a prompt");
    return run(commandArguments);
  };
  const asyncRun = async (commandArguments: string[]): Promise<string> => {
    if (seen.heldPrompts.on && isPrompt(commandArguments)) await new Promise<void>((go) => { seen.heldPrompts.waiting.push(go); });
    return run(commandArguments);
  };
  return { herdr: syncRun, herdrAsync: asyncRun };
}

/**
 * Writes each plan and a `planned` outcome into the run's folder, marks the planner idle and lets the pool settle it.
 * @param parts the run's `place`, the panes' `status` and the pool's `tick`
 */
function planWriter(parts: PlanWriterParts) {
  const { place: { directory, isBatch }, status, tick } = parts;
  const planOf = (key: string): string => join(directory, "plan", ...(isBatch ? [key] : []), `${key}-0001-plan-fit.md`);
  let written = Date.now() + 1000;
  return async (plans: Readonly<Record<string, string>>) => {
    for (const [key, text] of Object.entries(plans)) writePlan(planOf(key), text);
    written += 1000;
    writeOutcome(join(directory, "outcome.json"), new Date(written));
    status.set(herdrName(isBatch ? "b0-0" : KEY), "idle");
    await tick();
  };
}

function writePlan(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function writeOutcome(file: string, at: Date): void {
  writeFileSync(file, JSON.stringify({ kind: "planned" }));
  utimesSync(file, at, at);
}

/**
 * What a test reads of the run: the prompts sent, a ticket's entry and the count file.
 * @param parts the run's `place`, its queue `store` and the herdr `calls`
 */
function readersOf(parts: ReaderParts) {
  const { place: { directory }, store, calls } = parts;
  const prompts = () => calls.filter(isPrompt).map((commandArguments) => String(commandArguments.at(-1)));
  const entry = (key = KEY) => present(store.get().entries.find((candidate) => candidate.ticket.key === key), "the queue entry for the ticket key");
  const sent = () => JSON.parse(readFileSync(join(directory, SENT_BACK_FILE), "utf8")) as SentBackFile;
  return { prompts, entry, sent };
}
