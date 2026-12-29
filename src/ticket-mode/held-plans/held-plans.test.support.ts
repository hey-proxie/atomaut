/** Test support (HEY-589): a real pool over the fake tracker and fake herdr that ran a planning run until the board held its plan, with the narrowing judge and the held plan's question answered as a test says. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { NARROWED_HEADING } from "../narrowed-lines/narrowed-lines.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import type { QueueStore } from "../pool/pool.ts";
import { batchDirectory, herdrName } from "../pool/pool.ts";
import { fakeHerdr } from "../pool/pool-fixture.ts";
import { createSettledPool, poolWorkSettled } from "../pool-settle/pool-settled-fixture.ts";
import { enqueue, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { pauseQueue, resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue, loadQueue, saveQueue } from "../queue-store/queue.ts";
import { createQueueStore } from "../queue-store/store.ts";
import type { SavingStore } from "../queue-store/store.types.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { BoardState, HeldBoardOptions, HeldWorld, TextChange } from "./held-plans.test.support.types.ts";

export const KEY = "HEY-1";
export const OTHER = "HEY-2";
export const LINE = "A queued round starts before new tickets queued earlier.";
export const MEASURED = "Measured: a queued round waits 41 seconds behind nine new tickets.";
export const ACCEPTS = "* **Decision:** accept the narrowed line.";
export const CONFLICT = "- Conflicts: the round cap: keep the wording, and step 2 rewords it.";
const DESCRIPTION = `Fix the queue.\n\n## Done-when\n\n* ${LINE}\n`;
const START = Date.parse("2026-12-29T17:00:00.000Z");
const PATHS = "## Paths\n\n- `atomaut:src/fit.ts`\n";

const narrowedPlan = `# Fit\n\n${MEASURED}\n\n${NARROWED_HEADING}\n\n- \`${LINE}\`\n  - Reads: Only urgent ones.\n  - Why: less work\n\n${PATHS}`;
export const conflictingPlan = `# Fit\n\n${MEASURED}\n\n## Ticket decisions\n\n${CONFLICT}\n\n${PATHS}`;

/** A pool that started the planning run of {@link KEY} (and {@link OTHER} with `batch`), whose plan the board held on the tick it read `planned`, then paused, made as `options` says. */
export async function heldBoard(options: HeldBoardOptions = {}) {
  const world = worldOf(options);
  const state = await startedState(world);
  await planned(world, state);
  return { ...reads(world, state), ...acts(world, state) };
}

/** The fakes and folders a held board is made of, as `options` says. */
function worldOf(options: HeldBoardOptions) {
  const { batch = false, description = DESCRIPTION } = options;
  const root = temporaryDirectory("held-plans-");
  const settings = parseTicketSettings({ clones: { "agent-org": "/repos/agent-org" }, stateDir: join(root, "state"), worktreeRoot: join(root, "worktrees"),
    tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: batch ? "plan {keys} into {dir}" : "plan {key} into {dir}", state: "Planned" } } });
  const keys = batch ? [KEY, OTHER] : [KEY];
  const tracker = createFakeTracker(keys.map((key) => fakeTicket(key, { description })));
  const attachments: Record<string, string> = {};
  const prompts: string[] = [];
  const status = new Map<string, string>();
  return { options, batch, root, settings, keys, tracker, attachments, prompts, status, herdr: fakeHerdr(status), queuePath: join(root, "queue.json"), source: recordingSource(tracker, attachments, options), judge: judgeOf(prompts, options) };
}

/** `tracker`, keeping the text of each file attached in `attachments`, and running `attach` first. */
function recordingSource(tracker: ReturnType<typeof createFakeTracker>, attachments: Record<string, string>, { attach }: HeldBoardOptions): TicketSource {
  return { ...tracker,
    attachPlan: async (key, files, state) => {
      attach?.();
      Object.assign(attachments, Object.fromEntries(files.map((file) => [`${key}/${basename(file)}`, readFileSync(file, "utf8")])));
      return tracker.attachPlan(key, files, state);
    } };
}

const answered = (answer: unknown) => ({ status: 0, stderr: "", stdout: JSON.stringify({ type: "result", result: JSON.stringify(answer) }) });

/** The model: every narrowing gives up the ticket, and a held plan gets the next of the `verdicts`, the last one again after that, once `whileAsked` has run; each question about it is kept in `prompts`. */
function judgeOf(prompts: string[], { verdicts = ["stands"], whileAsked }: HeldBoardOptions) {
  const left = [...verdicts];
  return async (prompt: string) => {
    if (!prompt.startsWith("A software plan was held back")) return answered({ narrowings: [{ n: 1, verdict: "gives-up", why: "It gives up the ticket." }] });
    prompts.push(prompt);
    await whileAsked?.();
    const verdict = left.length > 1 ? left.shift() : left[0];
    if (verdict === "fails") throw new Error("no model today");
    return verdict === "unreadable" ? { status: 0, stderr: "", stdout: "no idea" } : answered({ verdict, why: `The model says ${verdict}.` });
  };
}

/** The board's queue and pool over `world`, with the planning run started and the queue paused. */
async function startedState(world: HeldWorld): Promise<BoardState> {
  const { keys, tracker, batch } = world;
  const queued = enqueue(emptyQueue(2), keys.map((key) => present(tracker.ticketOf(key), "the tracker ticket of a queued key")), { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: { keys: new Set(keys), choice: { model: "opus", effort: "max" }, batch } });
  const store = storeOver(world, resumeQueue(queued));
  const state: BoardState = { store, pool: poolOver(world, store), runDirectory: "" };
  await state.pool.tick();
  store.set(pauseQueue(store.get()));
  const [lead] = store.get().entries;
  state.runDirectory = lead.batch === undefined ? ticketDirectory(world.settings, KEY) : batchDirectory(world.settings, lead.batch);
  return state;
}

function poolOver({ settings, source, judge, herdr, root }: HeldWorld, store: QueueStore) {
  return createSettledPool(store, { settings, source, narrowingJudge: judge, ...programStandIns(), git: async () => "", hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: herdr.run, hostFile: "/work/.agent-org/host.json", now: () => START,
    load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"), wait: async () => {}, pluginRecord: join(root, "no-plugin-record.json"), codeHost: createFakeCodeHost() });
}

function storeOver(world: HeldWorld, first: Queue): SavingStore {
  return createQueueStore(first, { save: (queue) => saveQueue(world.queuePath, queue), err: (line) => { throw new Error(line); }, later: neverByTimer });
}

/** No save by timer: nothing waits for one, so it could write the queue into a folder that the end of the test had just removed. {@link restarted} flushes, so what a restart reads is saved. */
const neverByTimer = () => callOffNothing;

function callOffNothing(): void {}

const entryOf = (state: BoardState, key = KEY): Entry => present(state.store.get().entries.find((each) => each.ticket.key === key), "the queue entry of a ticket key");

const planFolder = ({ batch }: HeldWorld, state: BoardState, key = KEY): string => join(state.runDirectory, "plan", ...(batch ? [key] : []));

/** The planner of the run `state` holds writes a plan for each ticket of `world`, and `planned`, and the board reads it. */
async function planned(world: HeldWorld, state: BoardState): Promise<void> {
  for (const key of world.keys) {
    mkdirSync(planFolder(world, state, key), { recursive: true });
    writeFileSync(join(planFolder(world, state, key), `${key}-0001-plan-fit.md`), world.options.plan ?? narrowedPlan);
  }
  writeFileSync(join(state.runDirectory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  world.status.set(herdrName(entryOf(state).batch ?? KEY), "idle");
  await tickAndSettle(state);
}

async function tickAndSettle(state: BoardState): Promise<void> {
  await state.pool.tick();
  await poolWorkSettled();
}

/** What a test reads of the board of `world` in `state`. */
function reads(world: HeldWorld, state: BoardState) {
  const { tracker, herdr, settings, attachments, prompts } = world;
  const ticketFolder = ticketDirectory(settings, KEY);
  const calls = (verb: string, of: string) => herdr.calls.filter((arguments_) => arguments_.includes(of) && arguments_.includes(verb)).length;
  const previousPlan = () => {
    const folder = join(ticketFolder, "previous-plan");
    return existsSync(folder) ? readdirSync(folder).map((name) => readFileSync(join(folder, name), "utf8")) : [];
  };
  return { attachments, prompts, previousPlan, entry: (key = KEY) => entryOf(state, key), closes: () => calls("close", "workspace"), starts: () => calls("start", "agent"), brief: () => readFileSync(join(ticketFolder, "brief.md"), "utf8"),
    describe: () => present(tracker.ticketOf(KEY), "the tracker ticket of the main key").description, heldPlanFile: join(planFolder(world, state), `${KEY}-0001-plan-fit.md`), planFolder: (key: string) => planFolder(world, state, key) };
}

/** What a test does to the board of `world` in `state`. */
function acts(world: HeldWorld, state: BoardState) {
  const { tracker, status } = world;
  const describe = () => present(tracker.ticketOf(KEY), "the tracker ticket of the main key").description;
  const edit = async (change: TextChange) => { await tracker.updateTicketText(KEY, { description: change(describe()) }); };
  const change = (fields: Partial<Entry>) => state.store.set({ ...state.store.get(), entries: state.store.get().entries.map((each) => (each.ticket.key === KEY ? { ...each, ...fields } : each)) });
  return { edit, change, retry: () => state.pool.retry(KEY), answer: (words: string) => state.pool.answer(KEY, { answer: words }), decide: (line = ACCEPTS) => edit((text) => `${text}\n## Decisions\n\n${line}\n`), ...boardMoves(world, state), start: async () => { status.clear(); await unpausedTick(state); } };
}

/** The own steps of the board of `world` in `state`: a restart, and a planner that ends with no plan. */
function boardMoves(world: HeldWorld, state: BoardState) {
  const restart = () => restarted(world, state);
  const endsPlanned = async () => {
    writeFileSync(join(state.runDirectory, "outcome.json"), JSON.stringify({ kind: "planned" }));
    world.status.set(herdrName(KEY), "idle");
    await unpausedTick(state);
  };
  return { restart, endsPlanned };
}

/** The board of `world` in `state` stops, and another starts on the same state folder, its queue read back from disk. */
function restarted(world: HeldWorld, state: BoardState): void {
  state.store.flush();
  const store = storeOver(world, loadQueue(world.queuePath, 2));
  Object.assign(state, { store, pool: poolOver(world, store) });
}

async function unpausedTick(state: BoardState): Promise<void> {
  state.store.set(resumeQueue(state.store.get()));
  await tickAndSettle(state);
  state.store.set(pauseQueue(state.store.get()));
}
