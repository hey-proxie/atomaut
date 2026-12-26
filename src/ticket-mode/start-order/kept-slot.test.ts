// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are all injected; nothing is spawned
/** module: an urgent run goes from its planning to its first step in one slot (HEY-276), over a pool whose tracker answers when a test lets it. HEY-1 is planned first; HEY-2 is ready to start the whole time */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { createPool, herdrName } from "../pool/pool.ts";
import { fakeHerdr } from "../pool/pool-fixture.ts";
import { emptyQueue, keptSlots, nextStarts, queueWriter } from "../queue-store/queue.ts";
import { enqueue, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { markRunning, markStarting, pauseQueue, planDone, resumeQueue } from "../queue/queue-transitions.ts";
import { parseTicketSettings } from "../settings/settings.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { startPlaces } from "./start-place.ts";
import type { Gate } from "./kept-slot.types.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";

const START = Date.UTC(2026, 11, 22, 15, 3);
const [URGENT, HIGH] = [1, 2];
const [PLANNED, OTHER] = ["HEY-1", "HEY-2"];
const PLAN = "# The plan\n\n## Paths\n\n- `atomaut:src/fit.ts`\n";
const settle = async (): Promise<void> => { for (let turn = 0; turn < 5; turn += 1) await new Promise((resolve) => setImmediate(resolve)); };

/** A pool on one slot whose planner for HEY-1, of `priority`, has just left its plan. The tracker answers no read of blockers until `answer` is called, with an error to have it fail. */
async function planning(priority = URGENT) {
  const root = temporaryDirectory("ticket-kept-slot-");
  const settings = parseTicketSettings({ clones: { atomaut: "/repos/atomaut" }, stateDir: join(root, "state"), tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner: { run: "Run the planner with: unattended: plan {key} into {dir}", state: "Planned" } } });
  const tracker = createFakeTracker([fakeTicket(PLANNED, { priority }), fakeTicket(OTHER, { priority: HIGH })]);
  const gate: Gate = { open: () => {} };
  const opened = new Promise<void>((resolve) => { gate.open = resolve; });
  const source = { ...tracker, blockers: async (keys: readonly string[]) => { await opened; if (gate.error !== undefined) throw gate.error; return new Map(keys.map((key) => [key, []])); } };
  const held = { queue: changed(plannedFirst(priority), OTHER, { phase: "finished" }) };
  const status = new Map<string, string>();
  const clock = { now: START };
  const pool = createPool({ get: () => held.queue, set: (next) => { held.queue = next; } }, { settings, source, ...programStandIns(), hook: { node: "/node", bin: "/tool/src/bin.ts" }, herdr: fakeHerdr(status).run, hostFile: "/work/.agent-org/host.json", now: () => clock.now,
    load: () => ({ load: 1, cores: 14 }), transcriptsRoot: join(root, "transcripts"), wait: async () => {}, pluginRecord: join(root, "no-plugin-record.json"), codeHost: createFakeCodeHost(), restartReads: { bootId: () => "boot-1", herdrStart: () => "1" } });
  await pool.tick();
  held.queue = changed(held.queue, OTHER, { phase: "queued" });
  const directory = ticketDirectory(settings, PLANNED);
  mkdirSync(join(directory, "plan"), { recursive: true });
  writeFileSync(join(directory, "plan", `${PLANNED}-0001-plan-fit.md`), PLAN);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  status.set(herdrName(PLANNED), "idle");
  const phaseOf = (key: string): string | undefined => held.queue.entries.find((entry) => entry.ticket.key === key)?.phase;
  const pass = async (): Promise<void> => { clock.now += 1000; await pool.tick(); await settle(); };
  const answer = async (error?: Error): Promise<void> => {
    gate.error = error;
    gate.open();
    await pool.startReadsSettled();
    await settle();
  };
  return { held, pass, answer, phaseOf };
}

/** `queue` with the run `key` changed by `over`. */
const changed = (queue: Queue, key: string, over: Partial<Entry>): Queue => ({ ...queue, entries: queue.entries.map((entry) => (entry.ticket.key === key ? { ...entry, ...over } : entry)) });

/** HEY-1, of `priority`, queued to be planned first, and HEY-2, high and queued before it, on `max` slots. Both have their blockers read. */
function plannedFirst(priority: number, max = 1): Queue {
  const tickets = [fakeTicket(OTHER, { priority: HIGH }), fakeTicket(PLANNED, { priority })];
  const queue = resumeQueue(enqueue(emptyQueue(max), tickets, { choice: { model: "sonnet", effort: "high" }, now: START, planFirst: { keys: new Set([PLANNED]), choice: { model: "opus", effort: "max" }, batch: false } }));
  return { ...queue, entries: queue.entries.map((entry) => ({ ...entry, blockers: [], blockersReadAt: START, ...(entry.plan === undefined ? { paths: [] } : {}) })) };
}

test("HEY-276: an urgent run goes from its planning to step 1 in the same slot, though its reads end later and another run could start", async () => {
  const { held, pass, answer, phaseOf } = await planning();
  await pass();
  await pass();
  assert.deepEqual([phaseOf(PLANNED), phaseOf(OTHER)], ["queued", "queued"], "HEY-1 is planned and its blockers are unread, and HEY-2 did not take the free slot");
  await answer();
  assert.equal(phaseOf(OTHER), "queued");
  assert.ok(["starting", "running"].includes(phaseOf(PLANNED) ?? ""), "HEY-1 took it as its reads ended");
  assert.equal(held.queue.entries.find((entry) => entry.ticket.key === PLANNED)?.plan, undefined, "to be worked, not planned again");
});

test("HEY-276: another urgent run, queued earlier, does not take the slot before the reads end or as they end", async () => {
  const { held, pass, answer, phaseOf } = await planning();
  held.queue = changed(held.queue, OTHER, { ticket: fakeTicket(OTHER, { priority: URGENT }), queuedAt: START - 60_000 });
  await pass();
  assert.deepEqual([phaseOf(PLANNED), phaseOf(OTHER)], ["queued", "queued"]);
  await answer();
  assert.equal(phaseOf(OTHER), "queued");
  assert.ok(["starting", "running"].includes(phaseOf(PLANNED) ?? ""));
});

test("HEY-276: a read that fails gives the kept slot to the next run", async () => {
  const { pass, answer, phaseOf } = await planning();
  await pass();
  await answer(new Error("Linear answered 503"));
  assert.equal(phaseOf(PLANNED), "queued");
  assert.ok(["starting", "running"].includes(phaseOf(OTHER) ?? ""));
});

test("HEY-276: a run that is not urgent keeps no slot after its planning", async () => {
  const { pass, answer, phaseOf } = await planning(HIGH);
  await pass();
  assert.ok(["starting", "running"].includes(phaseOf(OTHER) ?? ""), "HEY-2 took the slot HEY-1's planner freed");
  await answer();
});

testEach("HEY-276: a waiting request of a person's does not take a kept slot, and takes one that is not kept", [
  { name: "a publish run", ask: (queue: Queue): Queue => ({ ...queue, publish: { id: "p1", keys: [], prs: [], phase: "queued", queuedAt: START } }), isWaiting: (queue: Queue) => queue.publish?.phase === "queued" },
  { name: "a new-ticket request", ask: (queue: Queue): Queue => queueWriter(queue, { id: "w1", request: "file it", mode: "quick", placement: "team", form: {}, model: "opus", effort: "high" } as unknown as Parameters<typeof queueWriter>[1], START), isWaiting: (queue: Queue) => queue.writers?.[0].phase === "queued" },
], async ({ ask, isWaiting }) => {
  const isWaitingAfterPlanning = async (priority: number): Promise<boolean> => {
    const { held, pass, answer } = await planning(priority);
    held.queue = ask(changed(held.queue, OTHER, { phase: "finished" }));
    await pass();
    const waited = isWaiting(held.queue);
    await answer();
    return waited;
  };
  assert.equal(await isWaitingAfterPlanning(URGENT), true, "the slot is kept for HEY-1");
  assert.equal(await isWaitingAfterPlanning(HIGH), false, "with no slot kept, the request is taken up in the same pass");
});

/** The queue of {@link plannedFirst}, on `max` slots and with HEY-1 of `priority`, once HEY-1's planning ended: it is planned, and its plan and blockers are unread. */
const justPlanned = (max = 1, priority = URGENT): Queue => planDone(markStarting(plannedFirst(priority, max), PLANNED, { now: START }), PLANNED, { now: START + 1 });
/** The queued run of `justPlanned` once it started its work and was queued again. */
const queuedAgainAfterStart = (): Queue => {
  const started = markStarting(justPlanned(), PLANNED, { now: START + 1 });
  return changed(markRunning(started, PLANNED, { workspace: "w1", pane: "w1:p1" }), PLANNED, { phase: "queued" });
};
const startsOf = (queue: Queue): string[] => nextStarts(queue, { load: 0, cores: 4, now: START + 2 }).map((entry) => entry.ticket.key);

test("HEY-276: the kept slot is one slot, and another free one goes to the next run", () => {
  assert.deepEqual(startsOf(justPlanned(1)), []);
  assert.deepEqual(startsOf(justPlanned(2)), [OTHER]);
});

test("HEY-276: the slot is kept while another run is at work in the same repository, until the plan is read and overlaps it", () => {
  const working = changed(justPlanned(2), OTHER, { phase: "running", repos: ["atomaut"], paths: ["atomaut:src/fit.ts"] });
  const inOneRepository = changed(working, PLANNED, { projectRepo: "atomaut" });
  assert.equal(keptSlots(inOneRepository, START + 2), 1);
  assert.equal(keptSlots(changed(inOneRepository, PLANNED, { paths: ["atomaut:src/other.ts"] }), START + 2), 1, "its plan touches other files, and its blockers are still unread");
  assert.equal(keptSlots(changed(inOneRepository, PLANNED, { paths: ["atomaut:src/fit.ts"] }), START + 2), 0);
});

testEach("HEY-276: no slot is kept", [
  { name: "for a run with a named blocker", queue: changed(justPlanned(), PLANNED, { blockers: [{ key: "HEY-9", state: "started", status: "In Progress" }] as unknown as Entry["blockers"] }) },
  { name: "after a failed read of its blockers", queue: changed(justPlanned(), PLANNED, { blockersFailure: { error: "503", retryAt: START } }) },
  { name: "after a failed read of its plan", queue: changed(justPlanned(), PLANNED, { pathsFailure: "gone" }) },
  { name: "for a run that is not urgent", queue: justPlanned(1, HIGH) },
  { name: "once both reads have ended", queue: changed(justPlanned(), PLANNED, { blockersReadAt: START, paths: [] }) },
  { name: "for a run queued again after it started its work", queue: queuedAgainAfterStart() },
  { name: "while the Claude allowance is spent", queue: { ...justPlanned(), allowance: { text: "spent", until: START + 60_000 } } },
  { name: "while the queue is paused", queue: pauseQueue(justPlanned()) },
], ({ queue }) => {
  assert.equal(keptSlots(justPlanned(), START + 2), 1, "the same run keeps one otherwise");
  assert.equal(keptSlots(queue, START + 2), 0);
});

test("HEY-276: the place served to a run that keeps its slot says so, and one with no free slot to keep has no place", () => {
  assert.equal(startPlaces(justPlanned(), START + 2).get(PLANNED)?.keepsSlot, true);
  assert.equal(startPlaces(justPlanned(), START + 2).get(OTHER)?.place, 2);
  const full = changed(justPlanned(), OTHER, { phase: "running" });
  assert.equal(startPlaces(full, START + 2).get(PLANNED), undefined);
  const third = { ...full.entries[0], ticket: fakeTicket("HEY-3", { priority: HIGH }), phase: "queued" as const, paths: [] };
  assert.equal(startPlaces({ ...full, entries: [...full.entries, third] }, START + 2).get("HEY-3")?.place, 1, "the run that can start is next, and none is second to a run with no place");
});
