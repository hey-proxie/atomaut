// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker and the memory reading are injected; the pool is driven over fakes and its signals are a file in a throwaway folder
/** HEY-141: the pool starts nothing at 85% of memory used until it is under 80%, names the largest run on one card and tells that run's worker once */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { attentionItems } from "../../mcp/needs-attention.ts";
import { explainedBy } from "../stalls/detect.ts";
import { idleFillOf } from "../server.ts";
import { logOf } from "../queue/run-log.ts";
import { type BoardSignal, boardSignalsPath, loadSignals, setSignals } from "../board-signals/store.ts";
import { poolFixture } from "../pool-fixture.ts";
import { herdrName } from "../pool.ts";
import type { MemoryReading } from "./reading.ts";
import { keepsHold, startsHold } from "./words.ts";

const GB = 1024 ** 3;
const NAME = herdrName("NBF-1");

/** A pool of `keys` whose memory reading is whatever `host.reading` holds. */
function watched(keys: readonly string[] = ["NBF-1"]) {
  const made = poolFixture({ keys });
  const host: { reading: MemoryReading } = { reading: at(50) };
  const pool = made.restart({ memory: async () => host.reading });
  const signals = (): BoardSignal[] => loadSignals(made.settings.stateDir).filter(({ kind }) => kind === "host-memory");
  const told = (): string[] => made.herdr.calls.filter((args) => args.includes("prompt") && args.at(-1)!.startsWith("The host's memory")).map((args) => args.at(-1)!);
  const opened = (): number => made.herdr.calls.filter((args) => args.includes("create")).length;
  const pass = async (reading: MemoryReading = host.reading): Promise<void> => {
    host.reading = reading;
    await pool.tick();
    await pool.memoryToldSettled();
    made.status.set(NAME, "working");
  };
  return { ...made, pool, host, pass, signals, told, opened };
}

/** A 100 GB host with `percent` of it used, and each run of `runs` using its GB, the largest first. */
function at(percent: number, runs: Readonly<Record<string, number>> = { "agent-org-run-NBF_1": 62, "agent-org-run-NBF_2": 3 }): MemoryReading {
  return { totalBytes: 100 * GB, availableBytes: (100 - percent) * GB, swapTotalBytes: 8 * GB, swapFreeBytes: 7 * GB,
    runs: Object.entries(runs).map(([unit, gb]) => ({ unit, bytes: gb * GB })) };
}

test("HEY-141: a hold starts at 85% used and not at 84.9%, stays at 82% and ends at 79.9%", () => {
  assert.equal(startsHold(84.9), false);
  assert.equal(startsHold(85), true);
  assert.equal(keepsHold(82), true);
  assert.equal(keepsHold(80), true);
  assert.equal(keepsHold(79.9), false);
  assert.equal(startsHold(82), false);
});

test("HEY-141: a pass at 85% used starts nothing and records why it holds, until memory is under 80%", async () => {
  const run = watched();
  await run.pass(at(85));
  assert.equal(run.opened(), 0);
  assert.equal(run.entry("NBF-1").phase, "queued");
  assert.equal(run.pool.figures().runs.holding, "held for memory: the host's memory is 85% used (85.0 of 100.0 GB), swap 1.0 of 8.0 GB, at or past 85%; nothing starts until it is under 80%");
  await run.pass(at(82));
  assert.equal(run.opened(), 0);
  assert.match(run.pool.figures().runs.holding ?? "", /is 82% used .*, which reached 85%; nothing starts until it is under 80%$/);
  await run.pass(at(79.9));
  assert.equal(run.opened(), 1);
  assert.equal(run.entry("NBF-1").phase, "running");
  assert.equal(run.pool.figures().runs.holding, null);
});

test("HEY-141: a publish run and a new-ticket run are held with the rest", async () => {
  const run = watched([]);
  run.store.set({ ...run.store.get(), publish: { phase: "queued", urls: ["https://github.com/a11ign/nbl-ui-netbox/pull/1"], queuedAt: 0 } as never,
    writers: [{ id: "w1", phase: "queued", queuedAt: 0 } as never] });
  await run.pass(at(90));
  assert.equal(run.opened(), 0);
});

test("HEY-141: one card names the largest run while the hold stands, and it is cleared when the hold ends", async () => {
  const run = watched();
  await run.pass();
  await run.pass(at(91));
  await run.pass(at(91));
  assert.deepEqual(run.signals(), [{ kind: "host-memory", key: "NBF-1", since: 100,
    reason: "held for memory: the host's memory is 91% used (91.0 of 100.0 GB), swap 1.0 of 8.0 GB, at or past 85%; nothing starts until it is under 80%; the largest run is NBF-1 at 62.0 GB",
    act: "`stop` that run if its memory does not fall; the hold lifts by itself under 80%", told: "NBF-1" }]);
  await run.pass(at(70));
  assert.deepEqual(run.signals(), []);
});

test("HEY-141: who was told is kept apart from what the card is about, and is no part of its item", async () => {
  const run = watched();
  await run.pass();
  await run.pass(at(91));
  await run.pass(at(91, { "agent-org-run-publish": 70, "agent-org-run-NBF_1": 2 }));
  const [signal] = run.signals();
  assert.deepEqual([signal!.key, signal!.told, signal!.target], [null, "NBF-1", undefined]);
  const [item] = attentionItems({ asks: [], queue: { entries: [], max: 5 }, health: null, signals: run.signals() } as never, 100);
  assert.equal(Object.hasOwn(item!, "told"), false);
});

test("HEY-141: the line typed to the worker is recorded as the board's, not a person's", async () => {
  const run = watched();
  await run.pass();
  const said = await logged(() => run.pass(at(91)));
  const typed = logOf(run.store.get(), "NBF-1").filter((event) => event.kind === "pane-input");
  assert.deepEqual(typed.map((event) => event.by), ["board"]);
  assert.ok(said.some((line) => /\bboard: NBF-1 pane /.test(line)), said.join(""));
  assert.ok(!said.some((line) => /\boperator: NBF-1 pane /.test(line)), said.join(""));
});

test("HEY-141: the largest run's worker is told once for a hold, and again for the next hold", async () => {
  const run = watched();
  await run.pass();
  assert.deepEqual(run.told(), []);
  for (const percent of [91, 93, 82]) await run.pass(at(percent));
  assert.deepEqual(run.told(), ["The host's memory is 91% used and your run is the largest (62.0 GB). Stop or shrink the heavy command you are running now, and run heavy parallel commands under systemd-run as your brief says."]);
  assert.deepEqual(run.entry("NBF-1").phase, "running", "the board stops no run for memory");
  await run.pass(at(70));
  await run.pass(at(88));
  assert.equal(run.told().length, 2);
});

test("HEY-141: a message the pane refuses stays owed: it is said once, typed on a later pass, and only then kept as told", async () => {
  const run = watched();
  await run.pass();
  const running = run.entry("NBF-1");
  run.store.set({ ...run.store.get(), entries: [{ ...running, workspace: undefined }] });
  const said = await logged(async () => {
    await run.pass(at(91));
    await run.pass(at(92));
  });
  assert.deepEqual(run.told(), []);
  assert.equal(run.signals()[0]!.told, undefined);
  assert.equal(said.filter((line) => line.includes("NBF-1's worker was not told, so it is tried again")).length, 1, said.join(""));
  run.store.set({ ...run.store.get(), entries: [running] });
  await run.pass(at(93));
  await run.pass(at(93));
  assert.equal(run.told().length, 1);
  assert.equal(run.signals()[0]!.told, "NBF-1");
});

test("HEY-141: a largest run that is no ticket's is named on the card with no key, and no worker is told", async () => {
  const run = watched();
  await run.pass();
  await run.pass(at(91, { "agent-org-run-publish": 40, "agent-org-run-NBF_1": 2 }));
  assert.equal(run.signals()[0]!.key, null);
  assert.match(run.signals()[0]!.reason, /; the largest run is agent-org-run-publish at 40\.0 GB$/);
  assert.equal(run.signals()[0]!.act, "no board action: the hold lifts by itself under 80%");
  assert.deepEqual(run.told(), []);
});

test("HEY-141: with no run scope to read, the hold and its card stand and name no run, and the worker is told once one can be read", async () => {
  const run = watched();
  await run.pass();
  await run.pass(at(91, {}));
  assert.equal(run.signals()[0]!.key, null);
  assert.doesNotMatch(run.signals()[0]!.reason, /largest run/);
  assert.deepEqual(run.told(), []);
  await run.pass(at(91));
  assert.equal(run.told().length, 1);
});

test("HEY-141: an instance restarted while the hold stands takes it up at 82% and does not tell the worker again", async () => {
  const run = watched();
  await run.pass();
  await run.pass(at(91));
  const restarted = run.restart({ memory: async () => at(82) });
  await restarted.tick();
  assert.match(restarted.figures().runs.holding ?? "", /^held for memory: /);
  assert.equal(run.signals()[0]!.since, 100);
  assert.equal(run.told().length, 1);
});

test("HEY-141: a card left from before is cleared by an instance that finds memory fine", async () => {
  const run = watched();
  setSignals(run.settings.stateDir, "host-memory", [{ kind: "host-memory", key: null, reason: "held for memory: old", since: 1, act: "none" }]);
  await run.pass(at(50));
  assert.deepEqual(run.signals(), []);
  assert.equal(run.opened(), 1);
});

test("HEY-141: a reading that cannot be made holds nothing, lifts a hold that stood, and is said once", async () => {
  const run = watched(["NBF-1", "NBF-2"]);
  await run.pass(at(91));
  assert.equal(run.opened(), 0);
  const said = await logged(async () => {
    await run.pass({ unavailable: "the memory figures could not be read (ENOENT)" });
    await run.pass({ unavailable: "the memory figures could not be read (ENOENT)" });
  });
  assert.equal(run.opened(), 2);
  assert.deepEqual(run.signals(), []);
  assert.equal(said.filter((line) => line.includes("host memory: the memory figures could not be read (ENOENT), so no start is held for memory")).length, 1, said.join(""));
});

test("HEY-141: a reading that throws holds nothing", async () => {
  const run = poolFixture();
  await run.restart({ memory: async () => { throw new Error("boom"); } }).tick();
  assert.equal(run.entry("NBF-1").phase, "running");
});

test("HEY-141: needs_attention lists the memory card once, without a second item for the hold it causes", async () => {
  const run = watched();
  await run.pass(at(91));
  const runs = { startable: 1, freeSlots: 3, sinceLastStartMs: null, holding: run.pool.figures().runs.holding, holdingForMs: 60 * 60_000 };
  const items = attentionItems({ asks: [], queue: run.store.get() as never, health: { figures: { at: 100, runs, fill: { held: [], lastEarlyReturn: null } } } as never, signals: run.signals() }, 100);
  assert.deepEqual(items.map(({ kind }) => kind), ["host-memory"]);
});

test("HEY-141: a parked run is never typed into, since that would take up the question it waits on; the card still names it", async () => {
  const run = watched();
  await run.pass();
  const parked = { ...run.entry("NBF-1"), phase: "finished" as const, outcome: { kind: "needs-human" as const, reason: "a question", escalation: "access" as const }, finishedAt: 100 };
  run.store.set({ ...run.store.get(), entries: [parked] });
  const said = await logged(async () => {
    for (const percent of [91, 92]) {
      run.status.set(NAME, "idle");
      await run.pass(at(percent));
    }
  });
  assert.deepEqual(run.told(), []);
  assert.equal(run.entry("NBF-1").outcome?.kind, "needs-human", "the question still waits for the person");
  assert.equal(run.signals()[0]!.key, "NBF-1");
  assert.equal(run.signals()[0]!.act, "no board action: the hold lifts by itself under 80%");
  assert.equal(said.filter((line) => line.includes("the largest run, NBF-1, is not a running ticket run, so no worker is told")).length, 1, said.join(""));
});

test("HEY-141: a largest run that has ended gets no stop on its card, and the message stays owed to a running run", async () => {
  const run = watched();
  await run.pass();
  const ended = { ...run.entry("NBF-1"), phase: "finished" as const, outcome: { kind: "checked" as const, reason: "done" }, finishedAt: 100 };
  const running = run.entry("NBF-1");
  run.store.set({ ...run.store.get(), entries: [ended] });
  run.status.set(NAME, "idle");
  await run.pass(at(91));
  assert.deepEqual(run.told(), []);
  assert.equal(run.signals()[0]!.act, "no board action: the hold lifts by itself under 80%");
  run.store.set({ ...run.store.get(), entries: [running] });
  await run.pass(at(91));
  assert.equal(run.told().length, 1);
});

test("HEY-141: an instance restarted before any worker was told still tells one", async () => {
  const run = watched();
  await run.pass();
  await run.pass(at(91, {}));
  const restarted = run.restart({ memory: async () => at(91) });
  await restarted.tick();
  await restarted.memoryToldSettled();
  assert.equal(run.told().length, 1);
});

test("HEY-141: a talk session queued while memory is being read is still settled against the agent that holds its name", async () => {
  const run = watched();
  run.status.set(NAME, "working");
  const pool = run.restart({ memory: async () => {
    run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, talk: true })) });
    return at(50);
  } });
  await pool.tick();
  assert.equal(run.opened(), 0);
  assert.match(run.entry("NBF-1").sessionWait ?? "", /^Waits for the Talk session in /);
});

test("HEY-141: a card that cannot be written is said once, not on every pass", async () => {
  const run = watched();
  await run.pass();
  mkdirSync(dirname(boardSignalsPath(run.settings.stateDir)), { recursive: true });
  writeFileSync(boardSignalsPath(run.settings.stateDir), "{ not json");
  const said = await logged(async () => {
    await run.pass(at(91));
    await run.pass(at(92));
  });
  assert.equal(said.filter((line) => line.includes("host memory: the card could not be written")).length, 1, said.join(""));
});

test("HEY-141: the idle fill reads no ready ticket while the pool holds for memory, and reads them once it does not", async () => {
  const run = watched([]);
  let clock = 0;
  let reads = 0;
  const settings = { ...run.settings, idleFill: { enabled: true, perDay: 5 }, providers: { blocks: { tracker: { settings: { ticketLabel: { value: "agent" } } } } } };
  const sweep = idleFillOf({ store: run.store, queueTickets: () => ({}) as never, pool: run.pool as never },
    { settings, source: { labelled: async () => { reads += 1; return []; } }, now: () => clock, poolDeps: { load: () => ({ load: 0, cores: 8 }) } } as never);
  const idleFor = async (minutes: number): Promise<void> => {
    await sweep();
    clock += minutes * 60_000;
    await sweep();
  };
  await run.pass(at(91));
  await idleFor(16);
  assert.equal(reads, 0);
  await run.pass(at(50));
  await idleFor(16);
  assert.equal(reads, 1);
});

test("HEY-141: the memory card explains no stall of the run it names", () => {
  assert.equal(explainedBy("NBF-1", [{ kind: "host-memory", key: "NBF-1", reason: "held for memory" }]), false);
  assert.equal(explainedBy("NBF-1", [{ kind: "crashed", key: "NBF-1", reason: "crashed" }]), true);
});

/** What the board logs while `work` runs. */
async function logged(work: () => Promise<void>): Promise<string[]> {
  const written: string[] = [];
  const write = process.stderr.write;
  process.stderr.write = ((chunk: string) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
  await work().finally(() => { process.stderr.write = write; });
  return written;
}
