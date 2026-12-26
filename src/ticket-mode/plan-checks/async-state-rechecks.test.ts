// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are injected; nothing is spawned
/**
 * The board thread's herdr calls hold no loop, so the queue moves between a call and the code that follows it: a person stops a run, or another settle ends it.
 * The checks that make that code recheck the run are stillResumable (pool-resume.ts), stillRunning (pool-watch.ts), the parked set read again for each run (pool-sessions.ts) and isSameRun (pool-settle.ts).
 * A Talk session must not start beside the agent that holds its name, so that idle agent's workspace is a leftover that is closed.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryDrain, poolFixture } from "../pool/pool-fixture.ts";
import { herdrName } from "../pool/pool.ts";
import { logOf } from "../queue/run-log.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { EndsItOption, HerdrHook, ParksItOption, StopsItOption } from "./async-state-rechecks.types.ts";

/**
 * 2026-10-21 at `hour:minute` in the viewer's zone.
 * @param hour the hour of the day, from 0 to 23
 * @param minute the minute of the hour
 */
const at = (hour: number, minute: number): number => new Date(2026, 9, 21, hour, minute).getTime();
const KEY = "NBF-1";
const OTHER = "NBF-2";

/** `queue` with every run of `keys` ended, as a stop or another settle leaves it. */
const endedRuns = (queue: Queue, keys: readonly string[]): Queue => ({ ...queue, entries: queue.entries.map((entry) => (keys.includes(entry.ticket.key) ? { ...entry, phase: "finished" as const, workspace: undefined, pane: undefined } : entry)) });

const isWorkspaceList = (arguments_: string[]): boolean => arguments_.includes("workspace") && arguments_.includes("list");

const isPaneRead = (arguments_: string[]): boolean => arguments_.includes("agent") && arguments_.includes("read");

const waiting = async ({ stopsIt }: StopsItOption) => {
  const run = await restartedRun((arguments_, made) => { if (stopsIt && arguments_.includes("agent") && arguments_.includes("read")) made.store.set(endedRuns(made.store.get(), [KEY])); });
  run.made.status.set(herdrName(KEY), "blocked");
  await run.pool.tick();
  return { entry: run.made.entry(KEY), needsYou: logOf(run.made.store.get(), KEY).filter((event) => event.kind === "needs-you").length };
};

const outcomeKindAfter = async ({ stopsIt }: StopsItOption) => {
  const run = await restartedRun((arguments_, made) => {
    if (!arguments_.includes("prompt")) return;
    if (stopsIt) made.store.set(endedRuns(made.store.get(), [KEY]));
    throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { code: "agent_blocked", message: "agent_blocked" } }) });
  });
  run.made.store.set({ ...run.made.store.get(), entries: run.made.store.get().entries.map((entry) => ({ ...entry, declined: { count: 1, at: 100, told: false, command: "rm -f $X/*", warning: "" } })) });
  run.made.status.set(herdrName(KEY), "done");
  await run.pool.tick();
  return run.made.entry(KEY).outcome?.kind;
};

const closesOf = async ({ parksIt }: ParksItOption) => {
  const made = poolFixture({ keys: [KEY, OTHER], max: 2 });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => (entry.ticket.key === KEY ? { ...entry, talk: true } : entry)) });
  made.status.set(herdrName(KEY), "idle");
  let listings = 0;
  const pool = made.restart({ herdrAsync: async (arguments_) => {
    if (isWorkspaceList(arguments_)) listings += 1;
    if (parksIt && listings === 2 && isWorkspaceList(arguments_)) {
      made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((entry) => (entry.ticket.key === OTHER ? { ...entry, phase: "finished" as const, workspace: "w1", outcome: { kind: "needs-human" as const, reason: "r" } } : entry)) });
    }
    return made.herdr.run(arguments_);
  } });
  await pool.tick();
  return made.herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("close") && arguments_.includes("w1")).length;
};

/** A run of NBF-1 started and seen working by one instance, and a second instance over the same queue whose herdr answers through `hook`: `hook(args)` runs INSIDE the answer, before it is given.
 * @param hook what runs inside each herdr answer, before it is given: the call's arguments and the fixture
 * @param over the options the restarted pool is given besides its herdr answer
 */
async function restartedRun(hook: HerdrHook, over: Parameters<ReturnType<typeof poolFixture>["restart"]>[0] = {}) {
  const made = await startedFixture(poolFixture({ keys: [KEY], max: 1 }));
  made.herdr.calls.length = 0;
  const pool = made.restart({ herdrAsync: async (arguments_) => { hook(arguments_, made); return made.herdr.run(arguments_); }, ...over });
  return { made, pool, prompts: () => made.herdr.calls.filter((arguments_) => arguments_.includes("prompt")) };
}

/** `made`, whose run of NBF-1 one instance has started and seen working. */
async function startedFixture(made: ReturnType<typeof poolFixture>) {
  const first = made.restart({});
  await first.tick();
  made.status.set(herdrName(KEY), "working");
  await first.tick();
  return made;
}

test("after a restart, a run stopped while its pane is read is not sent the resume prompt (CONTROL: left alone, it is)", async () => {
  const control = await restartedRun(() => {});
  control.made.status.set(herdrName(KEY), "idle");
  await control.pool.tick();
  assert.equal(control.prompts().length, 1, "CONTROL: an idle run with no outcome is resumed after a restart");

  let isRead = false;
  let environmentReads = 0;
  const run = await restartedRun((arguments_, made) => {
    if (isRead || !isPaneRead(arguments_)) return;
    isRead = true;
    made.store.set(endedRuns(made.store.get(), [KEY]));
  },
    { paneEnv: () => { environmentReads += 1; return null; } });
  run.made.status.set(herdrName(KEY), "idle");
  await run.pool.tick();
  assert.ok(isRead, "the pane was read");
  assert.deepEqual(run.prompts(), [], "the run ended while herdr answered, so nothing is sent to it");
  assert.equal(environmentReads, 0, "and the environment of its pane is not read either");
});

test("after a restart, a run stopped while its environment is read is not sent the resume prompt, nor started again", async () => {
  let reads = 0;
  let isStopWhileReading = false;
  const run = await restartedRun(() => {}, { paneEnv: async () => { reads += 1; if (isStopWhileReading) run.made.store.set(endedRuns(run.made.store.get(), [KEY])); return null; } });
  run.made.status.set(herdrName(KEY), "idle");
  isStopWhileReading = true;
  await run.pool.tick();
  assert.ok(reads >= 1, "the environment of the pane was read");
  assert.deepEqual(run.prompts(), [], "the run ended while the environment was read, so it is not prompted");
  assert.equal(run.made.herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("create")).length, 0, "and not started again");
});

test("a run that ends while its pane's dialog is read is not observed as waiting for a person (CONTROL: left alone, it is)", async () => {
  const control = await waiting({ stopsIt: false });
  assert.deepEqual([control.entry.phase, control.entry.waiting, control.needsYou], ["running", true, 1], "CONTROL: a run on a dialog is seen waiting for a person");
  const ended = await waiting({ stopsIt: true });
  assert.deepEqual([ended.entry.phase, ended.entry.waiting, ended.needsYou], ["finished", false, 0], "the run ended while herdr answered, so it is not marked waiting, and no Needs-you is logged for it");
});

test("a run that ends while its worker is told of a declined prompt is not called over for having no outcome afterwards (CONTROL: left alone, it is)", async () => {
  assert.equal(await outcomeKindAfter({ stopsIt: false }), "no-outcome", "CONTROL: an agent that is done with no outcome ends the run no-outcome");
  assert.equal(await outcomeKindAfter({ stopsIt: true }), undefined, "the run ended while the prompt was sent, so nothing ends it again");
});

test("a leftover agent's workspace is not closed when its run was parked while herdr listed (CONTROL: left alone, it is closed)", async () => {
  assert.ok(await closesOf({ parksIt: false }) >= 1, "CONTROL: an idle agent holding a queued Talk session's name is a leftover, and its workspace is closed");
  assert.equal(await closesOf({ parksIt: true }), 0, "a workspace a run parked in while herdr listed is a person's pane, and is never closed as a leftover");
});

test("a run that ends while its workspace is closed for an update is not stopped for it, nor queued again, nor recorded as stopped (CONTROL: left alone, it is)", async () => {
  const stoppedFor = async ({ endsIt }: EndsItOption) => {
    const drain = memoryDrain();
    const made = await startedFixture(poolFixture({ keys: [KEY], max: 1, drain, now: () => at(14, 31), startUpdate: () => {} }));
    drain.current = { kind: "draining", record: { target: "v0.280.0", since: new Date(at(12, 30)).toISOString(), deadline: new Date(at(14, 30)).toISOString(), stopped: [] } };
    const pool = made.restart({ herdrAsync: async (arguments_) => {
      if (endsIt && arguments_.includes("workspace") && arguments_.includes("close")) made.store.set(endedRuns(made.store.get(), [KEY]));
      return made.herdr.run(arguments_);
    } });
    await pool.tick();
    return { phase: made.entry(KEY).phase, stoppedForUpdate: made.entry(KEY).stoppedForUpdate, recorded: drain.writes.at(-1)?.stopped };
  };
  assert.deepEqual(await stoppedFor({ endsIt: false }), { phase: "queued", stoppedForUpdate: { at: at(14, 31), target: "v0.280.0" }, recorded: [KEY] }, "CONTROL: at the deadline the live run is stopped, queued again and recorded");
  assert.deepEqual(await stoppedFor({ endsIt: true }), { phase: "finished", stoppedForUpdate: undefined, recorded: [] }, "the run ended while herdr closed its workspace, so it was not stopped for the update");
});
