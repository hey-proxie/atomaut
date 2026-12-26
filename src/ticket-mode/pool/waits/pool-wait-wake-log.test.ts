// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host, the `fleet` job service and the clock are injected; nothing is spawned
/** HEY-43: each prompt the board sends a worker for its wait, taken or refused by herdr, is a `wake` event in the run's log, so it can be read after the run and from another host */
import { test } from "node:test";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import type { CiRun } from "../../../plugins/contracts/code-host.ts";
import { poolFixture } from "../pool-fixture.ts";
import { enqueue } from "../../queue/queue-entries-and-outcomes.ts";
import type { Ticket } from "../../ticket-source/source.ts";
import { herdrName } from "../pool.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import { batchDirectory } from "../pool-paths.ts";
import type { TickablePool, WaitRunOptions, WakeEvent } from "./pool-wait-wake-log.types.ts";
import type { Release } from "../index.types.ts";
import { logOf } from "../../queue/run-log.ts";
import { captureStderr } from "../fixtures/run-setup-fixture.test.support.ts";
import { shapeOf } from "../../../monitoring/own-journal/rules.ts";
import assert from "node:assert/strict";

const MIN = 60_000;
const T0 = Date.UTC(2026, 9, 25, 13, 50, 0);
const REPO = "a11ign/agent-org";
const REFUSAL = '{"error":{"code":"agent_busy","message":"the pane is busy"}}';
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const job = (state: string): string => JSON.stringify({ id: "job-4471", state, progress: { done: 4, total: 6 } });

const ciRun = (conclusion: CiRun["conclusion"]): CiRun => ({ status: "completed", conclusion, url: `https://github.com/${REPO}/actions/runs/8812`, name: "ci", jobs: { done: 5, total: 5 } });

/** A code host that holds CI run `a11ign/agent-org#8812`, concluded as `conclusion`. */
function hostWithRun(conclusion: CiRun["conclusion"]) {
  const codeHost = createFakeCodeHost();
  codeHost.ciRuns.runs.set(`${REPO}#8812`, ciRun(conclusion));
  return codeHost;
}

/** The run of `key` wrote `working` declaring `waitingOn` (with `until`, when given), and went idle. The job service answers `fleet`, the code host is `codeHost`, and herdr refuses the first `refusals` prompts; `onPrompt` runs while herdr is answering one. */
async function waitingRun(key: string, waitingOn: unknown, { fleet = job("running"), codeHost = createFakeCodeHost(), until, refusals = 0, onPrompt }: WaitRunOptions = {}) {
  let clock = T0;
  const made = poolFixture({ keys: [key], now: () => clock });
  const taken: string[] = [];
  let left = refusals;
  const prompted = (text: string): void => {
    if (left > 0) {
      left -= 1;
      throw Object.assign(new Error("herdr exited 1"), { stderr: `${REFUSAL}\n` });
    }
    taken.push(text);
    onPrompt?.();
  };
  const herdr = (arguments_: string[]): string => {
    if (arguments_.includes("prompt")) prompted(String(arguments_.at(-1)));
    return made.herdr.run(arguments_);
  };
  const seams = { codeHost, herdr, waitSeams: { fleetJobStatus: async () => fleet } };
  const pool = made.restart(seams);
  const name = herdrName(key);
  await pool.tick();
  made.status.set(name, "working");
  await pool.tick();
  const file = join(ticketDirectory(made.settings, key), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting for the capture", waitingOn, ...(until === undefined ? {} : { until: new Date(until).toISOString() }) }));
  utimesSync(file, new Date(clock), new Date(clock));
  made.status.set(name, "idle");
  await tickAndRead(pool);
  const passes = async (count: number) => {
    for (let pass = 0; pass < count; pass += 1) {
      clock += MIN;
      await tickAndRead(pool);
    }
  };
  const log = () => logOf(made.store.get(), key);
  const wakes = () => log().filter((event): event is WakeEvent => event.kind === "wake");
  return { ...made, pool, seams, name, file, taken, passes, log, wakes, now: () => clock };
}

/** One pass of `pool`, and the reading of a wait it started taken in. */
async function tickAndRead(pool: TickablePool): Promise<void> {
  await pool.tick();
  await flush();
}

test("HEY-43: a finished fleet job's wake is one accepted `wake` event, at the time the prompt was taken, naming why and what was waited on", async () => {
  const run = await waitingRun("A11-229", [{ fleetJob: "job-4471" }], { fleet: job("done") });
  await run.passes(5);
  assert.equal(run.taken.length, 1);
  assert.deepEqual(run.wakes(), [{ kind: "wake", at: T0 + MIN, why: "finished", wait: "fleetJob job-4471", accepted: true }]);
});

test("HEY-43: a failed CI run's wake is logged with `failed` and the run's name", async () => {
  const run = await waitingRun("A11-231", [{ ciRun: `${REPO}#8812` }], { codeHost: hostWithRun("failure") });
  const logged = await captureStderr(() => run.passes(5));
  const said = logged.filter((line) => line.includes("was prompted once because what it waited on failed"));
  assert.deepEqual(run.wakes().map(({ why, wait, accepted }) => [why, wait, accepted]), [["failed", `ciRun ${REPO}#8812`, true]]);
  assert.deepEqual(said.map((line) => shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service" }, line.trimEnd()).level), ["info"], "the board did its part: its line is no error");
});

test("HEY-43: a wake at the deadline, 14:00Z, is logged as `late` with what was still pending", async () => {
  const until = T0 + 10 * MIN;
  const run = await waitingRun("A11-229", [{ fleetJob: "job-4471" }], { until });
  await run.passes(9);
  assert.deepEqual(run.wakes(), [], "inside until: nothing was sent, and nothing is logged");
  await run.passes(30);
  assert.deepEqual(run.wakes().map(({ why, wait, pending, accepted }) => [why, wait, pending, accepted]), [["late", "fleetJob job-4471", "fleet job job-4471", true]]);
});

test("HEY-43: a prompt herdr refuses is a `wake` event with its refusal, and the retry herdr takes is a second, accepted one", async () => {
  const run = await waitingRun("A11-229", [{ fleetJob: "job-4471" }], { fleet: job("done"), refusals: 1 });
  await run.passes(6);
  assert.deepEqual(run.wakes(), [
    { kind: "wake", at: T0 + MIN, why: "finished", wait: "fleetJob job-4471", accepted: false, refusal: REFUSAL },
    { kind: "wake", at: T0 + 2 * MIN, why: "finished", wait: "fleetJob job-4471", accepted: true },
  ]);
});

test("HEY-233: a CI run rerun under the same ID and declared again, already past its deadline at its first reading, wakes the worker as late", async () => {
  const run = await waitingRun("A11-231", [{ ciRun: `${REPO}#8812` }], { codeHost: hostWithRun("failure") });
  await run.passes(3);
  assert.equal(run.taken.length, 1);
  run.seams.codeHost.ciRuns.runs.set(`${REPO}#8812`, { ...ciRun(null), status: "in_progress" });
  run.status.set(run.name, "working");
  const until = new Date(run.now() + 30_000).toISOString();
  writeFileSync(run.file, JSON.stringify({ kind: "working", reason: "waiting for the rerun", waitingOn: [{ ciRun: `${REPO}#8812` }], until }));
  utimesSync(run.file, new Date(run.now()), new Date(run.now()));
  await run.passes(3);
  run.status.set(run.name, "idle");
  await run.passes(5);
  assert.equal(run.taken.length, 2);
  assert.match(run.taken[1] ?? "", /deadline/);
  assert.match(run.taken[1] ?? "", /CI run a11ign\/agent-org#8812/);
  assert.deepEqual(run.wakes().map(({ why, accepted }) => [why, accepted]), [["failed", true], ["late", true]]);
});

test("HEY-43: a board that restarts after a wake watches the run again and logs no second accepted `wake` event", async () => {
  const run = await waitingRun("A11-231", [{ ciRun: `${REPO}#8812` }], { codeHost: hostWithRun("success") });
  await run.passes(3);
  const restarted = run.restart(run.seams);
  for (let pass = 0; pass < 3; pass += 1) await tickAndRead(restarted);
  assert.equal(run.taken.length, 1);
  assert.equal(run.wakes().filter((event) => event.accepted).length, 1);
});

test("HEY-43: the `wake` event is still in the ticket's log, with its time, after the run finished and its card was dismissed", async () => {
  const run = await waitingRun("A11-229", [{ fleetJob: "job-4471" }], { fleet: job("done") });
  await run.passes(3);
  writeFileSync(run.file, JSON.stringify({ kind: "checked", reason: "the capture is there" }));
  utimesSync(run.file, new Date(run.now()), new Date(run.now()));
  run.status.set(run.name, "working");
  await run.passes(1);
  run.status.set(run.name, "idle");
  await run.passes(1);
  assert.equal(run.entry("A11-229").phase, "finished");
  await run.pool.dismiss("A11-229");
  assert.equal(run.entry("A11-229"), undefined);
  assert.deepEqual(run.wakes().map(({ at, wait }) => [at, wait]), [[T0 + MIN, "fleetJob job-4471"]]);
});

test("HEY-43: a run a person stops while herdr answers the wake prompt keeps its end as the newest event of its log", async () => {
  let stop: Release | undefined;
  const run = await waitingRun("A11-229", [{ fleetJob: "job-4471" }], { fleet: job("done"), onPrompt: () => stop?.() });
  stop = () => run.pool.stop("A11-229");
  await run.passes(3);
  assert.equal(run.taken.length, 1, "the prompt was on its way");
  assert.equal(run.log().at(-1)?.kind, "finished");
  assert.deepEqual(run.wakes(), []);
});

test("HEY-43: logging the wake leaves the prompt the worker is sent as it was", async () => {
  const run = await waitingRun("A11-229", [{ fleetJob: "job-4471" }], { fleet: job("done") });
  await run.passes(5);
  assert.deepEqual(run.taken, ["What you waited on has finished: fleet job job-4471 is done. Act on it: write the outcome the run ended on, or a new working outcome for anything you still wait on, and do not declare the same wait again."]);
});

test("HEY-43: every declared item is named in `wait`, and a `;` in a person's ask does not read as a new item", async () => {
  const codeHost = createFakeCodeHost();
  const { url } = codeHost.seedPull(REPO, 7, { state: "closed" });
  const run = await waitingRun("A11-229", [{ fleetJob: "job-4471" }, { pullRequest: url, until: "merged" }, { session: "Run `doctor`; say what it prints", escalation: "access" }], { codeHost });
  await run.passes(5);
  assert.deepEqual(run.wakes().map(({ why, wait }) => [why, wait]), [["failed", `fleetJob job-4471; pullRequest ${url}; session Run \`doctor\`, say what it prints`]]);
});

test("HEY-43: a wake for the worker's own background work names what it said it waits on", async () => {
  const run = await waitingRun("A11-229", "the capture shells", { until: T0 + 5 * MIN });
  await run.passes(10);
  assert.deepEqual(run.wakes().map(({ why, wait, pending, accepted }) => [why, wait, pending, accepted]), [["late", "background the capture shells", undefined, true]]);
});

test("HEY-43: a batch's run is prompted once, and the wake is in the log of each of its tickets", async () => {
  const keys = ["NBF-1", "NBF-2"];
  let clock = T0;
  const planner = { run: "Run the planner with: unattended: plan {keys} into {dir}", state: "Planned" };
  const made = poolFixture({ keys: [], now: () => clock, tickets: { plan: String.raw`-plan-[^/]*\.md$`, planner } });
  const tickets = keys.map((key) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket);
  made.store.set(enqueue(made.store.get(), tickets, { choice: { model: "sonnet", effort: "high" }, now: 0, planFirst: { keys: new Set(keys), choice: { model: "opus", effort: "max" }, batch: true } }));
  const pool = made.restart({ waitSeams: { fleetJobStatus: async () => job("done") } });
  await pool.tick();
  const started = made.herdr.calls.filter((arguments_) => arguments_.includes("agent") && arguments_.includes("start"));
  assert.equal(started.length, 1, "one run for the two tickets");
  const name = String(started[0]![started[0]!.indexOf("start") + 1]);
  made.status.set(name, "working");
  await pool.tick();
  const file = join(batchDirectory(made.settings, made.entry("NBF-1").batch!), "outcome.json");
  writeFileSync(file, JSON.stringify({ kind: "working", reason: "waiting for the capture", waitingOn: [{ fleetJob: "job-4471" }] }));
  utimesSync(file, new Date(clock), new Date(clock));
  made.status.set(name, "idle");
  for (let pass = 0; pass < 4; pass += 1) {
    await tickAndRead(pool);
    clock += MIN;
  }
  assert.equal(made.herdr.calls.filter((arguments_) => arguments_.includes("prompt") && String(arguments_.at(-1)).startsWith("What you waited on")).length, 1);
  for (const key of keys) assert.deepEqual(logOf(made.store.get(), key).filter((event) => event.kind === "wake").length, 1, key);
});
