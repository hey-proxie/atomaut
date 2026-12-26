// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, git, the tracker, the clock and the restart reads are all injected; nothing is spawned
import { createSettledPool } from "../pool-settle/pool-settled-fixture.ts";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import type { QueueStore } from "./pool.ts";
import type { PoolDependencies } from "./pool-seams.types.ts";
import { enqueue } from "../queue/queue-entries-and-outcomes.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import type { Ticket, TicketSource } from "../ticket-source/source.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { fakeHerdr } from "../herdr-events/fake-herdr.ts";
import { programStandIns } from "./fixtures/program-stand-ins.test.support.ts";
import type { FixtureOptions, MemoryDrain, DrainMemory, QueuedWithOptions } from "./pool-fixture.types.ts";
import type { DrainStore } from "../pool-start/pool-drain.types.ts";
export { fakeHerdr } from "../herdr-events/fake-herdr.ts";

const fake = createFakeTracker();
const source: TicketSource = { assigned: fake.assigned, read: fake.read, download: fake.download, keywords: fake.keywords };
const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/** The drain store a test holds in memory, with every write kept. */
export function memoryDrain(): MemoryDrain {
  const held: DrainMemory = { current: { kind: "none" }, writes: [] };
  return Object.assign(held, {
    read: () => held.current,
    write: (record: Parameters<DrainStore["write"]>[0]) => { held.writes.push(record); held.current = { kind: "draining", record }; },
  });
}

/**
 * A pool of `keys` queued and started, over fakes. `restart` is a pool over the same queue and state folder with another `hook`, as an instance restarted onto another version is.
 * @param options the fixture's options, each named below
 * @param options.keys the keys of the tickets queued and started
 * @param options.max how many runs may be held at once
 * @param options.hook the version folder the runs are started on
 * @param options.now the clock, in milliseconds
 * @param options.wait what the pool's waits resolve on
 * @param options.tickets the board's ticket settings
 * @param options.pluginRecord the file the plugins are recorded in
 * @param options.drain the store an update drain is kept in
 * @param options.startUpdate what starts an update
 * @param options.source the tracker the pool reads and writes, the in-memory fake's when absent
 * @param options.planFirst the keys planned first, by a planning run of their own
 * @param options.descriptions the description each queued ticket carries, by key
 * @param options.restartReads what the pool reads a restart from
 * @param options.clones the repositories the host file's clones name, by name
 * @param options.privateTmpBase the folder each run's private TMPDIR is made under
 * @param options.calls the ledger of the board's calls the pool reads to tell the network is back
 */
export function poolFixture({ keys = ["NBF-1"], max = 3, hook = { node: "/node", bin: "/tool/versions/v0.273.0/src/bin.ts" }, now = () => 100, tickets = {}, pluginRecord, drain, startUpdate, source: tracker = source, planFirst = [], descriptions = {},
  wait = async () => {}, restartReads = { bootId: () => "boot-1", herdrStart: () => "1" }, clones = { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, privateTmpBase, calls = createCallLedger(now) }: FixtureOptions = {}) {
  const root = temporaryDirectory("ticket-pin-");
  const settings = parseTicketSettings({ clones, stateDir: join(root, "state"), tickets });
  const store = storeOf(queuedWith({ keys, max, descriptions, planFirst }));
  const { status, herdr, claudeStarts } = herdrFakes();
  const dependencies = (over: Partial<PoolDependencies>): PoolDependencies => ({ settings, source: tracker, ...programStandIns(), hook, herdr: herdr.run, hostFile: "/work/.agent-org/host.json", now, load: () => ({ load: 1, cores: 14 }),
    transcriptsRoot: join(root, "transcripts"), codexSessionsRoot: join(root, "codex-sessions"), wait, pluginRecord: pluginRecord ?? join(root, "no-plugin-record.json"), codeHost: createFakeCodeHost(), restartReads, calls, paneEnv: (pane) => herdr.envs.get(pane) ?? null, paneClaudeStart: (pane) => claudeStarts.get(pane) ?? null,
    ...optionalDependenciesOf({ privateTmpBase, drain, startUpdate }), ...over });
  const pool = createSettledPool(store, dependencies({}));
  return { root, settings, store, status, herdr, claudeStarts, pool, calls, deps: dependencies, restart: (over: Partial<PoolDependencies>) => createSettledPool(store, dependencies(over)), entry: (key: string) => store.get().entries.find((item) => item.ticket.key === key)! };
}

function queuedWith({ keys, max, descriptions, planFirst }: QueuedWithOptions): Queue {
  const plan = planFirst.length === 0 ? null : { keys: new Set(planFirst), choice: { model: "opus", effort: "max" }, batch: false };
  return resumeQueue(enqueue(emptyQueue(max), keys.map((key) => ({ ...ticket(key), description: descriptions[key] ?? "" })), { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: plan ?? undefined }));
}

function storeOf(initial: Queue): QueueStore {
  let queue = initial;
  return { get: () => queue, set: (next: Queue) => { queue = next; } };
}

function herdrFakes() {
  const status = new Map<string, string>();
  return { status, herdr: fakeHerdr(status), claudeStarts: new Map<string, number>() };
}

function optionalDependenciesOf({ privateTmpBase, drain, startUpdate }: Pick<FixtureOptions, "privateTmpBase" | "drain" | "startUpdate">) {
  return {
    ...(privateTmpBase === undefined ? {} : { privateTmpBase }),
    ...(drain === undefined ? {} : { drain }), ...(startUpdate === undefined ? {} : { startUpdate }),
  };
}
