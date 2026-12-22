/**
 * Split out of `src/ticket-mode/pool-resume.test.ts` (part 2) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { FROZEN_FILE } from "./host-pressure/relief.ts";
import { runUnitName } from "./run-scope/scope.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { herdrName } from "./pool.ts";
import { resumeLine } from "./board-view/run-reason.ts";
import { IDLE_RESUME_MS } from "./pool-resume.ts";
import { runEnvOf } from "./run-env.ts";
import { agentEnded } from "./background-transcript-fixture.ts";

import {
  FIRST_RETRY_MS, MIN, NEXT_PASS_MS, T0, createdWith, liveRuns, lostEnvironmentOnAgent,
  reseatWithCreate, restartIdle, restartedHolding, restoredWithoutEnvironment,
  stopOnIdleWatchRead, writeTranscript,
} from "./pool-resume.test.support.ts";

test("A11-436: a reseat whose new workspace herdr never answers ends crashed with the board's retry scheduled, as a failed first start does, and the board starts it again with no person", async () => {
  const { run, before, create } = await reseatWithCreate("cut");
  const crashed = run.entry("NBF-1");
  assert.equal(crashed.outcome?.kind, "crashed", "its workspace was closed, so the run cannot carry on where it was");
  assert.deepEqual(crashed.crashRetry, { count: 1, retryAt: run.now() + FIRST_RETRY_MS }, "a transient failure: the board's retry is scheduled, not a person's");
  create.answer = "fake";
  await run.advance(FIRST_RETRY_MS);
  await run.advance(NEXT_PASS_MS);
  assert.ok(createdWith(run.herdr.calls).length > before, "started again in a new workspace by the board");
  assert.notEqual(run.entry("NBF-1").outcome?.kind, "crashed");
});

test("A11-436, A11-494: a reseat whose new workspace herdr refuses for a reason that is not transient gets the ticket's one automatic retry; with it used, it stays crashed for a person", async () => {
  const fresh = (await reseatWithCreate("refused")).run.entry("NBF-1");
  assert.deepEqual([fresh.outcome?.kind, fresh.crashRetry?.fallback, fresh.crashRetry?.count], ["crashed", true, 0]);
  const { run } = await reseatWithCreate("refused", ["failed-retry"]);
  assert.deepEqual([run.entry("NBF-1").outcome?.kind, run.entry("NBF-1").crashRetry], ["crashed", undefined]);
});

test("A11-494: a person who stops a run while its reseat starts keeps the stop: a failed start does not overwrite it, and nothing retries it", async () => {
  const { run } = await reseatWithCreate("stopped");
  assert.deepEqual([run.entry("NBF-1").outcome?.kind, run.entry("NBF-1").crashRetry], ["stopped", undefined]);
});

test("A11-279: a run that is working when herdr restores its pane without the environment is left working, and started again with it once its agent first sits at a prompt", async () => {
  const { run, before } = await restoredWithoutEnvironment();
  await run.advance(30_000);
  assert.deepEqual([createdWith(run.herdr.calls).length, run.entry("NBF-1").pane, run.entry("NBF-1").resume], [before, "w1:p1", undefined], "a working agent is not interrupted");
  await run.advance(30_000);
  assert.equal(createdWith(run.herdr.calls).length, before, "still working, still not started again");
  // Its turn ends with its working note and no newer outcome.
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.deepEqual(run.herdr.envs.get(run.entry("NBF-1").pane ?? "")?.ATOMAUT_TICKET, "NBF-1");
  assert.deepEqual([createdWith(run.herdr.calls).length - before, run.entry("NBF-1").resume?.environment], [1, "restored"]);
});

test("A11-279: the environment start() gives a run's workspace is runEnvOf's, for a ticket's run, and a batch's run carries no ticket", async () => {
  const run = await liveRuns(["NBF-1"]);
  const entry = run.entry("NBF-1");
  const [opened] = createdWith(run.herdr.calls);
  assert.deepEqual(opened, runEnvOf({ hostFile: "/work/.agent-org/host.json" }, entry));
  assert.deepEqual(runEnvOf({ hostFile: "/work/.agent-org/host.json" }, { ...entry, batch: "b-1" }), { ATOMAUT_TICKET_HOST: "/work/.agent-org/host.json" });
  assert.deepEqual(runEnvOf({ hostFile: undefined }, { ...entry, batch: "b-1" }), {});
});

test("A11-279: a run noted as lacking its environment while it worked is not started again while its pane shows background work, and is once that is gone", async () => {
  const { run, before } = await restoredWithoutEnvironment();
  await run.advance(30_000);
  run.herdr.screens.set("w1:p1", "> \n  ⏵⏵ bypass permissions on · 1 shell");
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.equal(createdWith(run.herdr.calls).length, before, "a new Claude would end the shell");
  run.herdr.screens.set("w1:p1", "> ");
  await run.advance(30_000);
  assert.equal(createdWith(run.herdr.calls).length - before, 1);
});

test("HEY-126: a run noted as lacking its environment is not started again while its transcript shows a lone background agent, and is once the agent has ended", async () => {
  const { run, reseats } = await lostEnvironmentOnAgent();
  assert.equal(reseats(), 0, "a new Claude would end the agent");
  writeTranscript(run.root, "NBF-1", agentEnded);
  await run.advance(30_000);
  assert.equal(reseats(), 1);
});

test("HEY-126: past its note's `until` a run lacking its environment is started again, though its transcript still shows an agent", async () => {
  const { run, reseats } = await lostEnvironmentOnAgent(T0 + 5 * MIN);
  assert.equal(reseats(), 0, "held inside its wait");
  await run.advance(5 * MIN);
  assert.equal(reseats(), 1);
});

test("HEY-126: a run lacking its environment that is stopped while its background work is read gets no idle clock", async () => {
  const { run } = await restoredWithoutEnvironment();
  await run.advance(30_000);
  run.herdr.screens.set("w1:p1", "> \n  ⏵⏵ bypass permissions on · 1 shell");
  run.status.set(herdrName("NBF-1"), "idle");
  stopOnIdleWatchRead(run);
  await run.advance(30_000);
  assert.deepEqual([run.entry("NBF-1").phase, run.entry("NBF-1").idleSince], ["finished", undefined]);
});

test("A11-279: a pane that kept its environment under a moved host file is resumed where it is: the host file's path only has to be there", async () => {
  const { run, opened } = await restartedHolding({ ATOMAUT_TICKET: "NBF-1", ATOMAUT_TICKET_BRANCH: "nbf-1", ATOMAUT_TICKET_HOST: "/old/host.json" });
  assert.deepEqual([run.resumes("w1:p1").length, opened], [1, 0]);
});

test("A11-279: a run a person stops while the board starts it again keeps the stop: the workspace just opened is closed", async () => {
  let stopRun: () => void = () => {};
  const run = await liveRuns(["NBF-1"], { wait: async () => { stopRun(); } });
  stopRun = () => run.pool.stop("NBF-1");
  await restartIdle(run);
  const closed = run.herdr.calls.filter((args) => args.includes("workspace") && args.includes("close")).map((args) => args[args.indexOf("close") + 1]);
  assert.ok(closed.includes("w2"), `the new workspace was closed (${closed.join(", ")})`);
  assert.notEqual(run.entry("NBF-1").phase, "running");
});

test("A11-279: a card whose prompt herdr refused still says the environment is missing", async () => {
  const run = await liveRuns(["NBF-1"]);
  const entry = { ...run.entry("NBF-1"), resume: { at: T0, after: "restart" as const, refused: "agent target w1:p1 is busy", environment: "missing" as const } };
  assert.equal(resumeLine(entry as never), "could not be prompted: agent target w1:p1 is busy; environment missing: the gh wrapper will refuse its pull request until it is restarted");
});

test("A11-279: a pane that holds another run's ticket is started again with its own: the environment is checked by value, as the board set it at start", async () => {
  const { run, opened } = await restartedHolding({ ATOMAUT_TICKET: "NBF-9", ATOMAUT_TICKET_BRANCH: "nbf-1", ATOMAUT_TICKET_HOST: "/work/.agent-org/host.json" });
  assert.equal(opened, 1);
  assert.equal(run.herdr.envs.get(run.entry("NBF-1").pane ?? "")?.ATOMAUT_TICKET, "NBF-1");
});

test("HEY-143: a run frozen for the host's memory is not idle-resumed, and its idle clock starts again once it is thawed", async () => {
  const run = await liveRuns(["NBF-1"]);
  const file = join(run.settings.stateDir, FROZEN_FILE);
  writeFileSync(file, JSON.stringify([{ unit: runUnitName("NBF-1"), scopes: ["s.scope"], bytes: 1, since: T0, phase: "running" }]));
  run.status.set(herdrName("NBF-1"), "idle");
  for (let at = 0; at < 25; at += 1) await run.advance(MIN);
  assert.deepEqual([run.resumes("w1:p1").length, run.entry("NBF-1").idleSince], [0, undefined]);
  writeFileSync(file, "[]");
  await run.advance(MIN);
  await run.advance(IDLE_RESUME_MS);
  assert.equal(run.resumes("w1:p1").length, 1);
});
