// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the tracker, the code host and herdr are in-memory fakes, the clock is the fixture's, and every file is in a throwaway directory
/**
 * Nothing reaches a real tracker, a real code host, a real account, the machine's services or its herdr.
 */
import { FleetClientAbsent } from "../fleet-boxes/read.ts";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { captureHost } from "../ui-server/capture.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import type { CallLedger } from "../outside-calls/call-outcomes.types.ts";
import { createPool, herdrName, type Herdr, type QueueStore } from "../pool/pool.ts";
import type { PoolDeps } from "../pool/pool-seams.types.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { FEEDBACK_MS, TRACKER_MS } from "../server.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { HOST_FILE_ENV, readTicketSettings, type TicketSettings } from "../settings/settings.ts";
import { ticketDir } from "../ticket-source/ticket-paths.ts";
import type { DrainStore } from "../pool-start/pool-drain.ts";
import type { PullState, Ticket, TicketSource } from "../../plugins/contracts/tracker.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { faultyTracker, type FaultSwitch } from "./fault-tracker.ts";
import { faultyHerdr, type FaultyHerdr } from "./fault-herdr.ts";
import { pullWorld } from "./fault-pulls.ts";

/** When every scenario's clock starts: a fixed instant, so two runs of a scenario log the same times. */
export const FIXTURE_START = Date.UTC(2026, 10, 1, 9, 0, 0);

/** The model and effort every run of the fixture is queued with. */
const RUN_CHOICE = { model: "sonnet", effort: "high" } as const;

/** The ports the throwaway host file names. Nothing listens on them: the fixture starts no server. */
const PORTS = { port: 47_901, uiPort: 47_902 } as const;

/** What the herdr calls of an instance that is gone fail with, and what the write that ended it threw. */
const INSTANCE_GONE = "the instance was restarted by an update";

/** One instance of the board: whether its process is still running. A restart ends the old one for ever. */
class Life {
  #alive = true;

  get alive(): boolean {
    return this.#alive;
  }

  /** The instance's process is gone: from now on its writes to the queue are lost and its herdr calls fail. */
  end(): void {
    this.#alive = false;
  }
}

/**
 * A tracker the fixture's board reads in place of the contract's in-memory fake: the block the throwaway host file names it by, the source built from that block once the host file is read back,
 * and how the code host's links to its tickets are written, as GitHub writes them when a pull request is opened or merged.
 */
export type FixtureTracker = Readonly<{
  block: Readonly<Record<string, unknown>>;
  build: (settings: TicketSettings) => TicketSource;
  linkPull: (key: string, url: string, state: PullState) => void;
}>;

/**
 * What a scenario's fixture is made with: the tickets its scripted workers serve, how many runs may go at once, and the tracker. With the default tracker every key is queued from the start; with another one the queue
 * starts empty, and the test queues the tickets it read from that tracker (`enqueue`), as the board's Queue does.
 */
export type FixtureOptions = Readonly<{ keys: readonly string[]; max?: number; tracker?: FixtureTracker }>;

/** The queue file, held in memory: every instance of the fixture reads it, and the running one writes it. */
type QueueHold = { current: Queue };

/** The fixture's clock, which only a pass moves. */
type Clock = { now: number };

/**
 * The fixture instance: its board, its fakes, its faults, its clock and its scripted workers. The pool's git is refused, the throwaway clone answers that it is no repository when asked for its `origin`, and there is no fleet client. The clock's pass reads the board as a person would see it after that pass, so the reads it began and the sweeps due run within it.
 * @param options the keys the workers serve, how many runs may go at once, and the tracker, if not the default fake
 * @param options.keys the ticket keys the scripted workers serve
 * @param options.max how many runs may go at once, which is the number of keys by default
 * @param options.tracker the tracker the board reads in place of the default fake
 */
export function fixtureInstance({ keys, max = keys.length, tracker: chosen }: FixtureOptions) {
  const files = fixtureFiles(chosen);
  const clock = fixtureClock();
  const switches = fixtureSwitches();
  const fakes = fixtureFakes({ keys, chosen, files });
  const held = fixtureHold({ max, fakes, clock });
  const runtime = fixtureRuntime({ files, clock, switches, fakes, queueFile: held.queueFile });
  return fixtureApi({ keys, files, clock, switches, fakes, held, runtime });
}

function fixtureFiles(chosen: FixtureOptions["tracker"]) {
  const dir = mkdtempSync(join(tmpdir(), "agent-org-fault-"));
  const { settings, hostPath } = removedOnThrow(dir, () => throwawaySettings(dir, chosen?.block));
  return { dir, settings, hostPath };
}

function fixtureClock() {
  const time: Clock = { now: FIXTURE_START };
  const now = () => time.now;
  const calls: CallLedger = createCallLedger(now);
  const advance = (ms: number): void => {
    time.now += ms;
  };
  return { time, now, calls, advance };
}

function fixtureSwitches() {
  const linearDown: FaultSwitch = { on: false };
  const linearGoesDown = (): void => {
    linearDown.on = true;
  };
  const linearComesBack = (): void => {
    linearDown.on = false;
  };
  return { linearDown, linearGoesDown, linearComesBack };
}

function fixtureFakes({ keys, chosen, files }: { keys: FixtureOptions["keys"]; chosen: FixtureOptions["tracker"]; files: ReturnType<typeof fixtureFiles>; }) {
  const tracker = createFakeTracker(keys.map((key) => fakeTicket(key)));
  const source = removedOnThrow(files.dir, () => chosen?.build(files.settings) ?? tracker);
  const herdr: FaultyHerdr = faultyHerdr();
  const serviceStarts: number[] = [];
  const { codeHost, codeHostCannotRerunRuns } = fixtureCodeHost();
  const pulls = pullWorld(codeHost, chosen ?? tracker);
  const queued = chosen === undefined ? keys.map((key) => fakeTicket(key)) : [];
  return { tracker, source, herdr, serviceStarts, codeHost, codeHostCannotRerunRuns, pulls, queued };
}

function fixtureCodeHost() {
  const codeHost = createFakeCodeHost("fixture-worker");
  const codeHostCannotRerunRuns = (): void => {
    delete (codeHost as { rerunRuns?: unknown }).rerunRuns;
  };
  return { codeHost, codeHostCannotRerunRuns };
}

function fixtureHold({ max, fakes, clock }: { max: number; fakes: ReturnType<typeof fixtureFakes>; clock: ReturnType<typeof fixtureClock>; }) {
  const hold: QueueHold = { current: resumeQueue(enqueue(emptyQueue(max), fakes.queued, { choice: RUN_CHOICE, now: clock.time.now })) };
  const queueFile: QueueStore = { get: () => hold.current, set: (next) => { hold.current = next; } };
  const queueTickets = (tickets: readonly Ticket[]): void => {
    hold.current = enqueue(hold.current, tickets, { choice: RUN_CHOICE, now: clock.time.now });
  };
  const entry = (key: string) => hold.current.entries.find((one) => one.ticket.key === key);
  return { hold, queueFile, queueTickets, entry };
}

function fixtureRuntime({ files, clock, switches, fakes, queueFile }: {
  files: ReturnType<typeof fixtureFiles>; clock: ReturnType<typeof fixtureClock>; switches: ReturnType<typeof fixtureSwitches>;
  fakes: ReturnType<typeof fixtureFakes>; queueFile: QueueStore;
}) {
  const deps = poolDepsOf({ files, clock, switches, fakes });
  const instances = instancesOf({ queueFile, deps, herdr: fakes.herdr, dir: files.dir });
  const sweepWhenDue = sweepsOf(clock.time, instances.pool);
  const pass = passOf({ advance: clock.advance, instances, sweepWhenDue, pulls: fakes.pulls });
  return { deps, instances, pass };
}

function poolDepsOf({ files, clock, switches, fakes }: {
  files: ReturnType<typeof fixtureFiles>; clock: ReturnType<typeof fixtureClock>; switches: ReturnType<typeof fixtureSwitches>; fakes: ReturnType<typeof fixtureFakes>;
}): PoolDeps {
  return {
    settings: files.settings, source: faultyTracker(fakes.source, switches.linearDown, clock.calls), codeHost: fakes.codeHost, hook: { node: "/fixture/node", bin: join(files.dir, "tool", "src", "bin.ts") }, herdr: fakes.herdr.run, hostFile: files.hostPath, now: clock.now,
    load: () => ({ load: 1, cores: 8 }), transcriptsRoot: join(files.dir, "transcripts"), pluginRecord: join(files.dir, "no-plugin-record.json"), wait: async () => {},
    herdrService: { registered: () => true, start: () => { fakes.serviceStarts.push(clock.time.now); } },
    git: async (_cwd, args) => { throw new Error(`the fixture runs no git (git ${args.join(" ")})`); },
    originRun: async () => ({ status: 128, stdout: "" }), fleetStatus: async () => { throw new FleetClientAbsent("the fixture has no fleet client"); },
    restartReads: fakes.herdr.restartReads, calls: clock.calls, paneEnv: (pane) => fakes.herdr.envs.get(pane) ?? null, drain: memoryDrain(), startUpdate: () => {},
  };
}

function passOf({ advance, instances, sweepWhenDue, pulls }: {
  advance: (ms: number) => void; instances: ReturnType<typeof instancesOf>; sweepWhenDue: () => Promise<void>; pulls: ReturnType<typeof pullWorld>;
}): (ms?: number) => Promise<void> {
  return async (ms = 0): Promise<void> => {
    advance(ms);
    await settlePass({ instances, sweepWhenDue });
    pulls.step();
  };
}

async function settlePass({ instances, sweepWhenDue }: { instances: ReturnType<typeof instancesOf>; sweepWhenDue: () => Promise<void>; }): Promise<void> {
  const life = instances.life();
  try {
    await tickAndSweep({ instances, sweepWhenDue });
  } catch (err) {
    if (life.alive) throw err;
  }
}

async function tickAndSweep({ instances, sweepWhenDue }: { instances: ReturnType<typeof instancesOf>; sweepWhenDue: () => Promise<void>; }): Promise<void> {
  await instances.pool().tick();
  await instances.pool().startReadsSettled();
  await sweepWhenDue();
}

function fixtureApi({ keys, files, clock, switches, fakes, held, runtime }: {
  keys: FixtureOptions["keys"]; files: ReturnType<typeof fixtureFiles>; clock: ReturnType<typeof fixtureClock>; switches: ReturnType<typeof fixtureSwitches>;
  fakes: ReturnType<typeof fixtureFakes>; held: ReturnType<typeof fixtureHold>; runtime: ReturnType<typeof fixtureRuntime>;
}) {
  return {
    dir: files.dir, settings: files.settings, source: runtime.deps.source, queue: () => held.hold.current, queueTickets: held.queueTickets, entry: held.entry, pool: runtime.instances.pool, pass: runtime.pass, restartOnStart: runtime.instances.restartOnStart, restart: runtime.instances.restart, ...workersOf({ keys, settings: files.settings, herdr: fakes.herdr, clock: clock.time, hold: held.hold }),
    herdr: fakes.herdr, tracker: fakes.tracker, codeHost: fakes.codeHost, pulls: fakes.pulls, calls: clock.calls, serviceStarts: fakes.serviceStarts, now: clock.now, dispose: (): void => rmSync(files.dir, { recursive: true, force: true }),
    linearGoesDown: switches.linearGoesDown, linearComesBack: switches.linearComesBack,
    codeHostCannotRerunRuns: fakes.codeHostCannotRerunRuns,
  };
}

/**
 * What the scripted workers of `keys` do in herdr and in their ticket folders, and herdr's faults: its server killed, and its service starting again. A run's worker is scripted: `working` shows its agent at work, and `finish` writes its outcome file at the fixture's time and leaves its agent idle, as a worker that ends its turn does. The scenarios' crew resumes an interrupted worker only once the board has prompted it, so a run the board never prompts stays where it is.
 * @param input what the workers work with
 * @param input.keys the ticket keys the scripted workers serve
 * @param input.settings the ticket settings, which locate each key's ticket folder
 * @param input.herdr the herdr the workers' panes live in
 * @param input.clock the fixture's clock, which stamps the outcome files
 * @param input.hold the queue file held in memory, which locates each key's pane
 */
function workersOf(input: WorkersInput) {
  return {
    working: (key: string): void => { input.herdr.status.set(herdrName(key), "working"); },
    finish: (key: string, outcome: Readonly<Record<string, unknown>>): void => finishRun(input, key, outcome),
    prompted: (): string[] => promptedKeys(input),
    killHerdr: (): void => input.herdr.kill(),
    restartHerdr: (): void => restartHerdrWith(input),
  };
}

type WorkersInput = { keys: readonly string[]; settings: TicketSettings; herdr: FaultyHerdr; clock: Clock; hold: QueueHold };

function finishRun({ settings, herdr, clock }: WorkersInput, key: string, outcome: Readonly<Record<string, unknown>>): void {
  const file = join(ticketDir(settings, key), "outcome.json");
  mkdirSync(ticketDir(settings, key), { recursive: true });
  writeFileSync(file, JSON.stringify(outcome));
  utimesSync(file, new Date(clock.now), new Date(clock.now));
  herdr.status.set(herdrName(key), "idle");
}

function promptedKeys(input: WorkersInput): string[] {
  return input.keys.filter((key) => {
    const pane = paneOfKey(input.hold, key);
    return pane !== undefined && (input.herdr.prompts.get(pane) ?? []).length > 0;
  });
}

function restartHerdrWith(input: WorkersInput): void {
  input.herdr.prompts.clear();
  input.herdr.restart(panesOf(input));
}

function panesOf(input: WorkersInput): Map<string, string> {
  return new Map(input.keys.flatMap((key) => {
    const pane = paneOfKey(input.hold, key);
    return pane === undefined ? [] : [[herdrName(key), pane] as const];
  }));
}

function paneOfKey(hold: QueueHold, key: string): string | undefined {
  return hold.current.entries.find((one) => one.ticket.key === key)?.pane;
}

/**
 * The server's sweeps that are due at the clock's time, on the pool `pool()` answers: the tracker's read every `TRACKER_MS`, and the watch of the finished runs' pull requests every `FEEDBACK_MS`, with the sweep it starts.
 * @param clock the fixture's clock, which says when each sweep is due
 * @param pool the running instance's pool, read when a sweep runs
 */
function sweepsOf(clock: Clock, pool: () => ReturnType<typeof createPool>): () => Promise<void> {
  const trackerDue = everyWhenDue(clock, TRACKER_MS, () => pool().refreshTracker());
  const feedbackDue = everyWhenDue(clock, FEEDBACK_MS, () => watchFeedbackOf(pool));
  return async () => {
    await trackerDue();
    await feedbackDue();
  };
}

function everyWhenDue(clock: Clock, every: number, run: () => Promise<void>): () => Promise<void> {
  let last = clock.now;
  return async () => {
    if (clock.now - last >= every) {
      last = clock.now;
      await run();
    }
  };
}

async function watchFeedbackOf(pool: () => ReturnType<typeof createPool>): Promise<void> {
  await pool().watchFeedback();
  await pool().keptWatchDone();
}

interface InstanceSetup {
  queueFile: QueueStore;
  deps: PoolDeps;
  herdr: FaultyHerdr;
  dir: string;
}

/**
 * The board's instances over one queue and one herdr, an update apart. The running one's pool is `pool()`. `restartOnStart(key)` arms the update's restart on the next `workspace create` of `key`'s: that call ends the instance, and from then
 * on its writes to the queue are lost and its herdr calls fail, as a process that has exited writes and calls nothing. The restart is said in the board's journal, so a line the dead instance's pending work writes after it is not read as the board's word on a run.
 * `restart()` starts the next version's instance and reconciles it.
 * @param setup the queue file (held in memory), the pool's dependencies (each instance's pool is made with them), the faulty herdr the instances share, and the throwaway directory the fixture's files are in
 */
function instancesOf(setup: InstanceSetup) {
  const restartAt = restartStateOf();
  const poolOf = poolMakerOf(setup, restartAt);
  return {
    ...lifecycleOf(poolOf),
    restartOnStart: (key: string): void => { restartAt.set(herdrName(key)); },
  };
}

function restartStateOf() {
  let label: string | null = null;
  return {
    label: () => label,
    set: (next: string | null): void => { label = next; },
  };
}

function lifecycleOf(poolOf: PoolMaker) {
  let running = startInstance(poolOf, 1);
  return {
    pool: () => running.pool,
    life: () => running.life,
    restart: async (): Promise<void> => {
      running.life.end();
      running = startInstance(poolOf, running.version + 1);
      await running.pool.reconcile();
    },
  };
}

function startInstance(poolOf: PoolMaker, version: number) {
  const life = new Life();
  return { life, version, pool: poolOf(life, version) };
}

type PoolMaker = ReturnType<typeof poolMakerOf>;

function poolMakerOf({ queueFile, deps, herdr, dir }: InstanceSetup, restart: ReturnType<typeof restartStateOf>) {
  const storeOf = (life: Life): QueueStore => ({ get: queueFile.get, set: (next) => { if (life.alive) queueFile.set(next); } });
  return (life: Life, version: number) => createPool(storeOf(life), { ...deps, herdr: herdrOf(life, herdr, restart), hook: { ...deps.hook, bin: join(dir, `tool-${version}`, "src", "bin.ts") } });
}

function herdrOf(life: Life, herdr: FaultyHerdr, restart: ReturnType<typeof restartStateOf>): Herdr {
  return (args) => {
    const label = restart.label();
    if (label !== null && args.includes("create") && args.includes(label)) {
      restart.set(null);
      endInstance(life);
    }
    if (!life.alive) throw new Error(INSTANCE_GONE);
    return herdr.run(args);
  };
}

function endInstance(life: Life): void {
  life.end();
  process.stderr.write(`fault-injection: ${INSTANCE_GONE}; what that instance says after this is lost with it\n`);
}

/**
 * `make()`, with `dir` removed when it throws, so a fixture that could not be built leaves no folder behind.
 * @param dir the throwaway directory to remove when `make` throws
 * @param make the builder of the fixture's part, which may throw
 */
function removedOnThrow<T>(dir: string, make: () => T): T {
  try {
    return make();
  } catch (err) {
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

/**
 * The throwaway host file, written into `dir` and read back the way the instance reads its own, so a key renamed in either `captureHost` (`capture.ts`) or the reader breaks the fixture and not a scenario.
 * @param dir the throwaway directory the host file and its folders are made in
 * @param tracker the tracker block that replaces the default one, if any
 */
function throwawaySettings(dir: string, tracker?: FixtureTracker["block"]): Readonly<{ settings: TicketSettings; hostPath: string }> {
  const stateDir = join(dir, "state");
  const binDir = join(dir, "bin");
  const checkout = join(dir, "clone");
  for (const made of [join(stateDir, "tickets"), binDir, checkout]) mkdirSync(made, { recursive: true });
  const hostPath = join(dir, "host.json");
  const host = captureHost({ checkout, stateDir, binDir, ...PORTS, keyPath: join(dir, "linear-key") });
  writeFileSync(hostPath, `${JSON.stringify(tracker === undefined ? host : withTracker(host, tracker), null, 2)}\n`, { mode: 0o600 });
  return { settings: readTicketSettings({ [HOST_FILE_ENV]: hostPath }, undefined, dir), hostPath };
}

/**
 * `host` with its tracker block replaced by `tracker`. PURE.
 * @param host the host file's object
 * @param tracker the tracker block that replaces the host's
 */
function withTracker(host: Record<string, unknown>, tracker: FixtureTracker["block"]): Record<string, unknown> {
  const tickets = host.tickets as { providers: Record<string, unknown> };
  return { ...host, tickets: { ...tickets, providers: { ...tickets.providers, tracker } } };
}

/** The update drain, held in memory: no update is draining unless a scenario writes one. */
function memoryDrain(): DrainStore {
  let current: ReturnType<DrainStore["read"]> = { kind: "none" };
  return { read: () => current, write: (record) => { current = { kind: "draining", record }; } };
}

export type FixtureInstance = ReturnType<typeof fixtureInstance>;
