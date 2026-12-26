// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock, the fleet job service and the restart reads are injected; the pool is driven over fakes and nothing is spawned
import { test } from "node:test";
import { herdrName } from "../pool/pool.ts";
import { resumeLine } from "../board-view/run-reason.ts";
import { clockOf } from "../board-view/update-banner.ts";
import { RESUME_PROMPT } from "./resume-prompt.ts";
import { agentEnded, agentStarted, LONE_AGENT_PANE } from "../background-work/background-transcript-fixture.ts";
import { MIN, T0, INTERRUPTED, PANES, createdWith, writeTranscript, restartIdle, stopOnIdleWatchRead, liveRuns } from "./pool-resume-fixture.ts";
import type { StopRun } from "./pool-resume-environment.types.ts";
import { runEnvironmentOf } from "../run-environment/run-environment.ts";
import assert from "node:assert/strict";

/** What every pane is given so that what runs in it stays in its scope (HEY-294). */
const BUS_OFF = { DBUS_SESSION_BUS_ADDRESS: "disabled:" };

/**
 * The `agent start` calls: the pane each started in and what followed `--` (the first prompt, then the flags).
 * @param calls the herdr calls made, each as its arguments
 */
const startsOf = (calls: readonly string[][]) => calls.filter((arguments_) => arguments_[2] === "agent" && arguments_[3] === "start").map((arguments_) => ({ pane: arguments_[arguments_.indexOf("--pane") + 1], tail: arguments_.slice(arguments_.indexOf("--") + 1) }));

const doNothing = (): void => {};

test("A11-279: herdr restarts under two live runs and restores both panes without their environment: both are started again with it, resume their sessions with the resume prompt, and carry on, with no person", async () => {
  const run = await liveRuns();
  const before = createdWith(run.herdr.calls).length;
  run.held.herdr = "2";
  run.herdr.restoreWithoutEnvironment();
  for (const key of ["NBF-1", "NBF-2"] as const) {
    run.status.set(herdrName(key), "idle");
    run.herdr.screens.set(PANES[key], INTERRUPTED);
  }
  await run.advance(30_000);
  const restarted = ["NBF-1", "NBF-2"] as const;
  for (const key of restarted) assertRestoredInNewPane(run, key);
  assert.equal(createdWith(run.herdr.calls).length - before, 2, "one new workspace for each run");
  const resumed = startsOf(run.herdr.calls).slice(-2);
  assert.deepEqual(resumed.map(({ tail }) => tail.slice(0, 3)), [[RESUME_PROMPT, "--resume", "session-t-nbf-1"], [RESUME_PROMPT, "--resume", "session-t-nbf-2"]], "each resumes its own session, its first prompt the resume prompt");
  assert.deepEqual(resumed.map(({ pane }) => pane), [run.entry("NBF-1").pane, run.entry("NBF-2").pane]);
  for (const key of restarted) run.status.set(herdrName(key), "working");
  await run.advance(30_000);
  await run.advance(30_000);
  assert.equal(createdWith(run.herdr.calls).length - before, 2, "not started again");
  for (const key of restarted) {
    run.write(key, { kind: "checked", reason: "carried on and checked" });
    run.status.set(herdrName(key), "idle");
  }
  await run.advance(30_000);
  for (const key of restarted) assert.deepEqual([run.entry(key).phase, run.entry(key).outcome?.kind], ["finished", "checked"], key);
});

test("A11-279: a pane that kept its environment is resumed where it is and never started again", async () => {
  const run = await liveRuns(["NBF-1"]);
  const before = createdWith(run.herdr.calls).length;
  run.held.herdr = "2";
  run.status.set(herdrName("NBF-1"), "idle");
  run.herdr.screens.set("w1:p1", INTERRUPTED);
  await run.advance(30_000);
  assert.deepEqual(run.resumes("w1:p1"), [RESUME_PROMPT]);
  assert.deepEqual([createdWith(run.herdr.calls).length, run.entry("NBF-1").pane, run.entry("NBF-1").resume?.environment], [before, "w1:p1", undefined]);
});

test("A11-279: an environment that cannot be read leaves the run alone, and a run with no session to resume is prompted where it is with its card saying the environment is missing", async () => {
  const unread = await liveRuns(["NBF-1"], { paneEnv: () => null });
  await restartIdle(unread);
  assert.deepEqual([unread.resumes("w1:p1").length, unread.entry("NBF-1").pane, unread.entry("NBF-1").resume?.environment], [1, "w1:p1", undefined], "resumed in place, not started again");

  const made = await liveRuns(["NBF-1"], {}, (herdr) => herdr.loseSessions());
  await restartIdle(made);
  assert.equal(made.resumes("w1:p1").length, 1, "the prompt is sent where it is: the run is not killed");
  assert.equal(made.entry("NBF-1").pane, "w1:p1");
  assert.equal(made.entry("NBF-1").resume?.environment, "missing");
  assert.ok(resumeLine(made.entry("NBF-1"))?.endsWith("environment missing: the gh wrapper will refuse its pull request until it is restarted"));
});

test("A11-279: a workspace herdr will not close is not started a second time: the run is prompted where it is, its environment missing", async () => {
  const { run, before } = await restoredWithoutEnvironment();
  run.herdr.closing.refusal = "pane is busy";
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.deepEqual([createdWith(run.herdr.calls).length, run.resumes("w1:p1").length, run.entry("NBF-1").resume?.environment], [before, 1, "missing"]);
});

test("A11-511: a run whose folders Claude Code's config no longer trusts is not started again: its workspace is not closed, and it is prompted where it is, its environment missing", async () => {
  const trust = { refusal: null as string | null };
  const trustDirectories = () => { if (trust.refusal !== null) throw new Error(trust.refusal); };
  const run = await liveRuns(["NBF-1"], { trustDirs: trustDirectories });
  const before = createdWith(run.herdr.calls).length;
  const closes = () => run.herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("close")).length;
  const closedBefore = closes();
  trust.refusal = "Claude Code's config does not trust /state/tickets/NBF-1";
  await restartIdle(run);
  assert.deepEqual([createdWith(run.herdr.calls).length, closes(), run.entry("NBF-1").phase], [before, closedBefore, "running"], "the live run is kept, its workspace open");
  assert.deepEqual([run.resumes("w1:p1").length, run.entry("NBF-1").resume?.environment], [1, "missing"]);
});

test("A11-279: a run that is working when herdr restores its pane without the environment is left working, and started again with it once its agent first sits at a prompt", async () => {
  const { run, before } = await restoredWithoutEnvironment();
  await run.advance(30_000);
  assert.deepEqual([createdWith(run.herdr.calls).length, run.entry("NBF-1").pane, run.entry("NBF-1").resume], [before, "w1:p1", undefined], "a working agent is not interrupted");
  await run.advance(30_000);
  assert.equal(createdWith(run.herdr.calls).length, before, "still working, still not started again");
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.deepEqual(run.herdr.envs.get(run.entry("NBF-1").pane ?? "")?.ATOMAUT_TICKET, "NBF-1");
  assert.deepEqual([createdWith(run.herdr.calls).length - before, run.entry("NBF-1").resume?.environment], [1, "restored"]);
});

test("A11-279: the environment start() gives a run's workspace is runEnvOf's, for a ticket's run, and a batch's run carries no ticket", async () => {
  const run = await liveRuns(["NBF-1"]);
  const entry = run.entry("NBF-1");
  const [opened] = createdWith(run.herdr.calls);
  assert.deepEqual(opened, { ...BUS_OFF, ...runEnvironmentOf({ hostFile: "/work/.agent-org/host.json" }, entry) });
  assert.deepEqual(runEnvironmentOf({ hostFile: "/work/.agent-org/host.json" }, { ...entry, batch: "b-1" }), { ATOMAUT_TICKET_HOST: "/work/.agent-org/host.json" });
  assert.deepEqual(runEnvironmentOf({ hostFile: undefined }, { ...entry, batch: "b-1" }), {});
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
  let stopRun: StopRun = doNothing;
  const run = await liveRuns(["NBF-1"], { wait: async () => { stopRun(); } });
  stopRun = () => run.pool.stop("NBF-1");
  await restartIdle(run);
  const isClosed = run.herdr.calls.filter((arguments_) => arguments_.includes("workspace") && arguments_.includes("close")).map((arguments_) => arguments_[arguments_.indexOf("close") + 1]);
  assert.ok(isClosed.includes("w2"), `the new workspace was closed (${isClosed.join(", ")})`);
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

/** A run noted as lacking its environment while it worked, now idle with a lone background agent in its transcript and one pass run; its note's wait ends at `until`, when given. */
async function lostEnvironmentOnAgent(until?: number) {
  const { run, before } = await restoredWithoutEnvironment();
  await run.advance(30_000);
  if (until !== undefined) run.write("NBF-1", { kind: "working", reason: "the review runs", until: new Date(until).toISOString() });
  writeTranscript(run.root, "NBF-1", agentStarted);
  run.herdr.screens.set("w1:p1", LONE_AGENT_PANE);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  const reseats = () => createdWith(run.herdr.calls).length - before;
  return { run, reseats };
}

/** One live run whose pane herdr restored without its environment after a restart of herdr's service, and the number of workspaces opened so far. */
async function restoredWithoutEnvironment() {
  const run = await liveRuns(["NBF-1"]);
  const before = createdWith(run.herdr.calls).length;
  run.held.herdr = "2";
  run.herdr.restoreWithoutEnvironment();
  return { run, before };
}

/** One live run whose pane holds `environment` after a restart of herdr's service, one pass run with its agent idle, and the number of workspaces opened before it. */
async function restartedHolding(environment: Record<string, string>) {
  const run = await liveRuns(["NBF-1"]);
  run.held.herdr = "2";
  run.herdr.envs.set("w1:p1", environment);
  const before = createdWith(run.herdr.calls).length;
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  return { run, opened: createdWith(run.herdr.calls).length - before };
}

function assertRestoredInNewPane(run: Awaited<ReturnType<typeof liveRuns>>, key: "NBF-1" | "NBF-2"): void {
  const entry = run.entry(key);
  assert.notEqual(entry.pane, PANES[key], `${key} is in a new pane`);
  assert.deepEqual(run.herdr.envs.get(entry.pane ?? ""), { ...BUS_OFF, ATOMAUT_TICKET: key, ATOMAUT_TICKET_BRANCH: key.toLowerCase(), ATOMAUT_TICKET_HOST: "/work/.agent-org/host.json" }, `${key}: the environment inside the resumed pane`);
  assert.equal(run.herdr.envs.has(PANES[key]), false, `${key}: its old pane is gone`);
  assert.deepEqual(run.entry(key).resume, { at: T0 + 30_000, after: "restart", environment: "restored" });
  assert.equal(resumeLine(run.entry(key)), `Resumed after a restart at ${clockOf(T0 + 30_000)}; its environment was restored`);
  assert.deepEqual(run.resumes(PANES[key]), [], `${key}: nothing is typed into the pane that lost its environment`);
}
