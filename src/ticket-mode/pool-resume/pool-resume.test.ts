/**
 * herdr 0.9.3 refuses an agent called by its name, so every call that reaches an agent names its pane.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import { createFakeTracker } from "../../plugins/fakes/tracker.ts";
import { agentEnded, agentStarted, LONE_AGENT_PANE, ONE_SHELL_PANE } from "../background-work/background-transcript-fixture.ts";
import { IDLE_RESUME_MS } from "../background-work/idle-limit.ts";
import { reasonOf } from "../board-view/run-reason.ts";
import { resumeLine } from "../board-view/run-reason/worker-words.ts";
import { clockOf } from "../board-view/run-view/update-banner.ts";
import { lostText } from "../brief-text/brief-ticket-text.ts";
import { FROZEN_FILE } from "../host-pressure/relief.ts";
import { replacedLine } from "../outside-calls/fallback-once.ts";
import { programStandIns } from "../pool/fixtures/program-stand-ins.test.support.ts";
import { herdrName } from "../pool/pool.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { runUnitName } from "../run-scope/scope.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { BRIEF_FILE } from "../worker-files/worker-files.ts";
import { agentTargetAsync, sendToAgentAsync } from "./agent-pane.ts";
import type { DuringReadAct, FakeHerdrRun } from "./pool-resume.types.ts";
import { INTERRUPTED, liveRuns, MIN, movableReads, stopOnIdleWatchRead, T0, writeTranscript } from "./pool-resume-fixture.ts";
import type { HerdrSetup } from "./pool-resume-fixture.types.ts";
import { readRestart } from "./restart-reading.ts";
import type { RestartReads } from "./restart-reading.types.ts";
import { RESUME_PROMPT, resumePrompt } from "./resume-prompt.ts";

const entry = (working?: Entry["working"]) => ({ ...poolFixture().entry("NBF-1"), ...(working !== undefined && { working }) }) as Entry;

test("A11-279: herdr restarts under two live runs: both are resumed at their panes in the next pass, carry on, and end on their own outcomes, with no person", async () => {
  const run = await liveRuns();
  run.held.herdr = "2";
  for (const key of ["NBF-1", "NBF-2"] as const) {
    run.status.set(herdrName(key), "idle");
    run.herdr.screens.set(run.panes[key], INTERRUPTED);
  }
  await run.advance(30_000);
  for (const key of ["NBF-1", "NBF-2"] as const) assertResumedAtItsPane(run, key);
  for (const key of ["NBF-1", "NBF-2"]) run.status.set(herdrName(key), "working");
  await run.advance(30_000);
  await run.advance(30_000);
  for (const key of ["NBF-1", "NBF-2"] as const) assert.equal(run.resumes(run.panes[key]).length, 1, `${key}: one resume`);
  for (const key of ["NBF-1", "NBF-2"]) {
    run.write(key, { kind: "checked", reason: "carried on and checked" });
    run.status.set(herdrName(key), "idle");
  }
  await run.advance(30_000);
  for (const key of ["NBF-1", "NBF-2"]) assert.deepEqual([run.entry(key).phase, run.entry(key).outcome?.kind, run.entry(key).resume], ["finished", "checked", undefined], key);
  assert.ok(run.agentCalls().length > 0);
  for (const arguments_ of run.agentCalls()) assert.match(arguments_[4] ?? "", /^w\d+:p\d+$/, arguments_.join(" "));
});

test("A11-279: an instance that starts up resumes the idle run with no outcome and leaves the working one alone, and does not end the idle one for having none", async () => {
  let clock = T0;
  const made = poolFixture({ keys: ["NBF-1", "NBF-2"], max: 3, now: () => clock });
  await made.pool.tick();
  const [idlePane, workingPane] = [made.entry("NBF-1").pane, made.entry("NBF-2").pane];
  for (const key of ["NBF-1", "NBF-2"]) made.status.set(herdrName(key), "working");
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "idle");
  clock += MIN;
  const next = made.restart({});
  await next.tick();
  const prompts = (pane: string) => made.herdr.calls.filter((arguments_) => arguments_[3] === "prompt" && arguments_[4] === pane);
  assert.equal(prompts(present(idlePane, "the pane of NBF-1")).length, 1, "the idle run is resumed");
  assert.equal(prompts(present(workingPane, "the pane of NBF-2")).length, 0, "the working run is sent nothing");
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").resume?.after], ["running", "restart"], "not ended `no-outcome` by the status read before its prompt");
  await next.tick();
  assert.equal(prompts(present(idlePane, "the pane of NBF-1")).length, 1, "the instance's start is one restart");
});

test("A11-279: on a new boot a run whose workspace is gone is queued again at the front, and its brief says its worktree holds the earlier work", async () => {
  let clock = T0;
  const { held, reads } = movableReads();
  const made = poolFixture({ keys: ["NBF-1", "NBF-2", "NBF-3"], max: 2, now: () => clock, restartReads: reads });
  await made.pool.tick();
  assert.deepEqual(["NBF-1", "NBF-2", "NBF-3"].map((key) => made.entry(key).phase), ["running", "running", "queued"]);
  held.boot = "boot-2";
  made.status.set(herdrName("NBF-2"), "working");
  clock += MIN;
  const next = made.restart({ restartReads: reads });
  await next.reconcile();
  assert.deepEqual(made.store.get().entries.map((entry) => entry.ticket.key), ["NBF-1", "NBF-2", "NBF-3"], "the lost run is first, ahead of the one that was only queued");
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").lostInRestart], ["queued", { at: clock }]);
  await next.tick();
  assert.equal(made.entry("NBF-1").phase, "running", "it takes the free slot before NBF-3");
  assert.equal(made.entry("NBF-3").phase, "queued");
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-1"), BRIEF_FILE), "utf8");
  assert.ok(brief.includes(lostText(clock)), "the brief opens with the restart section");
  assert.ok(brief.includes("carry on from the earlier run's work rather than starting again"));
});

test("A11-279, A11-490: an idle run with no outcome is resumed once after ten minutes, with the card saying since when; ten minutes after that its agent is replaced by a fresh one on the same branch, once, and the fresh agent idle as long is handed to a person, its pane kept", async () => {
  const run = await liveRuns(["NBF-1"]);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  const since = T0 + MIN;
  assert.equal(run.entry("NBF-1").idleSince, since, "its idle clock starts");
  await run.advance(IDLE_RESUME_MS - 1);
  assert.equal(run.resumes("w1:p1").length, 0, "not before ten minutes");
  await run.advance(1);
  const resumedAt = since + IDLE_RESUME_MS;
  assert.deepEqual(run.resumes("w1:p1"), [RESUME_PROMPT], "resumed once");
  assert.deepEqual(run.entry("NBF-1").resume, { at: resumedAt, after: "idle", idleSince: since });
  assert.equal(resumeLine(run.entry("NBF-1")), `Idle since ${clockOf(since)}, resumed at ${clockOf(resumedAt)}`);
  assert.ok(reasonOf(run.entry("NBF-1"), run.now()).line?.startsWith(`Idle since ${clockOf(since)}, resumed at ${clockOf(resumedAt)}`), "the card says it, not only running");
  await run.advance(IDLE_RESUME_MS - 1);
  assert.equal(run.entry("NBF-1").phase, "running", "not before ten more minutes");
  assert.equal(run.resumes("w1:p1").length, 1, "resumed once only");
  await run.advance(1);
  const replacedAt = resumedAt + IDLE_RESUME_MS;
  assert.ok(run.herdr.calls.some((arguments_) => arguments_[2] === "workspace" && arguments_[3] === "close" && arguments_[4] === "w1"), "the idle agent's workspace is closed");
  assert.ok(logOf(run.store.get(), "NBF-1").some((event) => event.kind === "requeued" && event.why === "fallback" && event.at === replacedAt), "the requeue is logged as a fallback");
  assert.equal(logOf(run.store.get(), "NBF-1").some((event) => event.kind === "needs-you"), false, "no person is asked");
  await run.advance(MIN);
  const fresh = run.entry("NBF-1");
  assert.deepEqual([fresh.phase, fresh.fallbacks, fresh.freshAgent, fresh.session], ["running", ["idle-after-resume"], { why: "it sat idle at a prompt after the board's resume prompt", at: replacedAt }, undefined]);
  assert.notEqual(fresh.workspace, "w1", "a fresh agent, in a workspace of its own");
  const brief = readFileSync(join(ticketDirectory(run.settings, "NBF-1"), BRIEF_FILE), "utf8");
  assert.ok(brief.includes(replacedLine("it sat idle at a prompt after the board's resume prompt")), "its brief says why the agent before it was replaced");
  run.status.set(herdrName("NBF-1"), "working");
  await run.advance(MIN);
  run.write("NBF-1", { kind: "working", reason: "step 2 of 7", currentStep: 2 });
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  const again = run.now();
  await run.advance(IDLE_RESUME_MS);
  assert.equal(run.entry("NBF-1").resume?.after, "idle", "the fresh agent gets its own resume");
  await run.advance(IDLE_RESUME_MS);
  const ended = run.entry("NBF-1");
  assert.deepEqual([ended.phase, ended.outcome?.kind, ended.workspace, ended.pane], ["finished", "needs-human", fresh.workspace, fresh.pane], "Needs you, with its pane kept for the chairman's session");
  assert.equal(ended.outcome?.kind === "needs-human" ? ended.outcome.reason : "", `Off the escalation list: idle at a prompt since ${new Date(again).toISOString().slice(11, 16)}Z; the board's resume prompt at ${new Date(again + IDLE_RESUME_MS).toISOString().slice(11, 16)}Z did not start it`);
  assert.deepEqual([ended.resume, ended.idleSince], [undefined, undefined], "the idle clock and the resume end with the run");
});

test("A11-279: a run that writes a new outcome after its resume has the resume spent, and its next idle spell is resumed again rather than handed back", async () => {
  const run = await liveRuns(["NBF-1"]);
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  await run.advance(IDLE_RESUME_MS);
  assert.equal(run.resumes("w1:p1").length, 1);
  run.status.set(herdrName("NBF-1"), "working");
  await run.advance(MIN);
  run.write("NBF-1", { kind: "working", reason: "step 3 of 7", currentStep: 3 });
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  assert.equal(run.entry("NBF-1").resume, undefined, "spent by the newer outcome");
  await run.advance(IDLE_RESUME_MS);
  assert.deepEqual([run.entry("NBF-1").phase, run.resumes("w1:p1").length], ["running", 2]);
});

test("A11-279: a run on a declared fleet job inside its `until` is not idle-resumed, and after a herdr restart its resume names the wait", async () => {
  const until = new Date(T0 + 3 * 60 * MIN).toISOString();
  const run = await liveRuns(["NBF-1"], { waitSeams: { fleetJobStatus: async () => JSON.stringify({ id: "fj-1", state: "running", progress: { done: 1, total: 6 } }) } });
  run.write("NBF-1", { kind: "working", reason: "the capture runs", waitingOn: [{ fleetJob: "fj-1" }], until });
  run.status.set(herdrName("NBF-1"), "idle");
  for (let i = 0; i < 25; i += 1) await run.advance(MIN);
  assert.equal(run.resumes("w1:p1").length, 0, "waiting on its job is not idle");
  assert.equal(run.entry("NBF-1").phase, "running");
  run.held.herdr = "2";
  run.herdr.screens.set("w1:p1", INTERRUPTED);
  await run.advance(30_000);
  assert.deepEqual(run.resumes("w1:p1"), [`${RESUME_PROMPT} You declared a wait on: fleet job fj-1. Check each again before you declare it again.`]);
});

test("A11-279: a run whose pane shows background work running is not idle, however long it sits at its prompt", async () => {
  const run = await liveRuns(["NBF-1"]);
  run.herdr.screens.set("w1:p1", "> \n  ⏵⏵ bypass permissions on · 1 shell");
  run.status.set(herdrName("NBF-1"), "idle");
  for (let i = 0; i < 25; i += 1) await run.advance(MIN);
  assert.deepEqual([run.entry("NBF-1").phase, run.resumes("w1:p1").length], ["running", 0]);
  assert.equal(run.entry("NBF-1").idleBackground, true, "HEY-5: kept on the run, so needs_attention does not list it as idle");
  run.status.set(herdrName("NBF-1"), "working");
  await run.advance(MIN);
  assert.deepEqual([run.entry("NBF-1").idleSince, run.entry("NBF-1").idleBackground], [undefined, undefined], "both go when it works again");
});

test("HEY-5: a run that ends while its pane is read for background work is not marked as waiting on any", async () => {
  const run = await liveRuns(["NBF-1"]);
  run.herdr.screens.set("w1:p1", "> \n  ⏵⏵ bypass permissions on · 1 shell");
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  stopOnIdleWatchRead(run);
  await run.advance(IDLE_RESUME_MS);
  assert.deepEqual([run.entry("NBF-1").phase, run.entry("NBF-1").idleBackground], ["finished", undefined]);
});

test("HEY-5: a run a person types into while its pane is read is not sent the resume prompt as well", async () => {
  let fake: FakeHerdrRun | undefined;
  let duringRead: DuringReadAct | undefined;
  const herdrAsync = async (arguments_: string[]): Promise<string> => {
    const act = arguments_[2] === "agent" && arguments_[3] === "read" ? duringRead : undefined;
    if (act !== undefined) {
      duringRead = undefined;
      await act();
    }
    return present(fake, "the fake pane runner").run(arguments_);
  };
  const run = await liveRuns(["NBF-1"], { herdrAsync, wait: async () => {} }, (herdr) => { fake = herdr; });
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  duringRead = () => run.pool.typeIntoPane("NBF-1", { kind: "text", text: "go on" });
  await run.advance(IDLE_RESUME_MS);
  assert.ok(run.prompts("w1:p1").includes("go on"), "the person's text reached the pane");
  assert.deepEqual(run.resumes("w1:p1"), []);
  assert.equal(run.entry("NBF-1").resume, undefined);
});

test("A11-279: a resume prompt herdr refuses is on the card, is not counted as the run's one resume, and is tried again", async () => {
  const run = await liveRuns(["NBF-1"]);
  run.held.herdr = "2";
  run.status.set(herdrName("NBF-1"), "idle");
  run.refusing.reason = "agent target w1:p1 is busy";
  await run.advance(30_000);
  assert.equal(run.entry("NBF-1").resume?.refused, "agent target w1:p1 is busy");
  assert.equal(resumeLine(run.entry("NBF-1")), "could not be prompted: agent target w1:p1 is busy");
  for (let i = 0; i < 12; i += 1) await run.advance(MIN);
  assert.equal(run.entry("NBF-1").phase, "running", "not handed back: no prompt reached it");
  const tries = run.refusing.tried;
  assert.ok(tries >= 2 && tries <= 4, `tried again, at most once a minute (${tries} tries)`);
  run.refusing.reason = null;
  await run.advance(MIN);
  assert.deepEqual([run.resumes("w1:p1").length, run.entry("NBF-1").resume?.refused, run.entry("NBF-1").resume?.after], [1, undefined, "idle"], "taken: now it is the run's one resume");
});

test("A11-279: the restart is read from the boot id and herdr's start: the instance's first pass, then each change once, and nothing in between", async () => {
  const made = poolFixture();
  const { held, reads } = movableReads();
  const context = newPoolContext(made.store, { settings: made.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: {} as never, ...programStandIns(), hook: { node: "n", bin: "b" }, restartReads: reads });
  assert.equal(await readRestart(context), "instance");
  assert.equal(await readRestart(context), null);
  held.herdr = "2";
  assert.equal(await readRestart(context), "herdr");
  assert.equal(await readRestart(context), null);
  held.boot = "boot-2";
  held.herdr = "3";
  assert.equal(await readRestart(context), "boot", "a boot starts herdr too: it is said as the boot");
  const unread: RestartReads = { bootId: () => null, herdrStart: () => null };
  const blind = newPoolContext(made.store, { ...context.deps, restartReads: unread });
  assert.equal(await readRestart(blind), "instance", "a new instance is a restart whatever it can read");
  assert.equal(await readRestart(blind), null, "a value that cannot be read is no change");
});

test("A11-279: an agent is reached by its pane, or the root pane of the workspace herdr lists under its label, and never by its name", async () => {
  const made = poolFixture();
  made.status.set("t-nbf-7", "idle");
  const context = newPoolContext(made.store, { settings: made.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: {} as never, ...programStandIns(), hook: { node: "n", bin: "b" }, herdr: made.herdr.run });
  assert.equal(await agentTargetAsync(context, { name: "t-nbf-7", pane: "w3:p1" }), "w3:p1");
  assert.equal(await agentTargetAsync(context, { name: "t-nbf-7" }), "w7:p1");
  await assert.rejects(agentTargetAsync(context, { name: "t-nbf-8" }), /herdr lists no workspace for t-nbf-8/);
  assert.equal(await sendToAgentAsync(context, { name: "t-nbf-7" }, "hello"), null);
  assert.deepEqual(made.herdr.calls.at(-1), ["--session", "tickets", "agent", "prompt", "w7:p1", "hello"]);
  assert.match(await sendToAgentAsync(context, { name: "t-nbf-8" }, "hello") ?? "", /no workspace for t-nbf-8/, "a run herdr does not list is a refusal, not a throw");
  const refusing = newPoolContext(made.store, { ...context.deps, herdr: () => { throw Object.assign(new Error("herdr exited 1"), { stderr: "error: agent_blocked\n" }); } });
  assert.equal(await sendToAgentAsync(refusing, { name: "t-nbf-7", pane: "w7:p1" }, "hello"), "error: agent_blocked", "herdr's own reason");
});

test("A11-279: the resume prompt is one line, and names a declared wait or a job the worker waits on", () => {
  assert.equal(resumePrompt(entry()), RESUME_PROMPT);
  assert.equal(RESUME_PROMPT.includes("\n"), false, "a new line typed into a pane would submit it early");
  assert.equal(resumePrompt(entry({ reason: "r", at: 1, waits: [{ kind: "ciRun", repository: "a11ign/agent-org", runId: 9 }] })), `${RESUME_PROMPT} You declared a wait on: CI run a11ign/agent-org#9. Check each again before you declare it again.`);
  assert.equal(resumePrompt(entry({ reason: "r", at: 1, waitingOn: "the nightly build" })), `${RESUME_PROMPT} You declared a wait on: the nightly build. Check each again before you declare it again.`);
});

test("A11-279: a run the board already woke for its declared wait keeps A11-245's one wake: the idle watch sends it nothing more", async () => {
  const run = await liveRuns(["NBF-1"], { waitSeams: { fleetJobStatus: async () => JSON.stringify({ id: "fj-1", state: "running", progress: { done: 1, total: 6 } }) } });
  run.write("NBF-1", { kind: "working", reason: "the capture runs", waitingOn: [{ fleetJob: "fj-1" }], until: new Date(T0 + 5 * MIN).toISOString() });
  run.status.set(herdrName("NBF-1"), "idle");
  for (let i = 0; i < 40; i += 1) await run.advance(MIN);
  assert.equal(run.prompts("w1:p1").length, 1, "the one wake at its deadline, and no resume after it");
  assert.deepEqual([run.entry("NBF-1").phase, run.entry("NBF-1").working?.stalled], ["running", true], "stalled on the card, as A11-245 has it");
});

test("A11-279: a run that worked on for ten minutes after its resume has spent it: idle again, it is resumed again, not handed back", async () => {
  const run = await liveRuns(["NBF-1"]);
  run.held.herdr = "2";
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(30_000);
  assert.equal(run.resumes("w1:p1").length, 1);
  run.status.set(herdrName("NBF-1"), "working");
  for (let i = 0; i < 3 * 60; i += 1) await run.advance(MIN);
  assert.equal(run.entry("NBF-1").resume, undefined, "worked on past it: spent");
  run.status.set(herdrName("NBF-1"), "idle");
  for (let i = 0; i < 11; i += 1) await run.advance(MIN);
  assert.deepEqual([run.entry("NBF-1").phase, run.resumes("w1:p1").length], ["running", 2]);
});

test("A11-279: after a herdr restart a run whose undeclared wait is past its bound gets one prompt in that pass, the resume, which names the wait", async () => {
  const run = await liveRuns(["NBF-1"]);
  run.write("NBF-1", { kind: "working", reason: "the nightly", waitingOn: "the nightly build", until: new Date(T0 + 5 * MIN).toISOString() });
  run.status.set(herdrName("NBF-1"), "idle");
  await run.advance(MIN);
  assert.equal(run.entry("NBF-1").working?.waitingOn, "the nightly build");
  run.held.herdr = "2";
  run.status.set(herdrName("NBF-1"), "idle");
  run.herdr.screens.set("w1:p1", INTERRUPTED);
  const before = run.prompts("w1:p1").length;
  await run.advance(10 * MIN);
  assert.deepEqual(run.prompts("w1:p1").slice(before), [`${RESUME_PROMPT} herdr restarted at about 15:11Z, and the background command you were waiting on (\`the nightly build\`) ended with it: nothing will wake you for it. Start it again if you still need it, or finish and write your outcome.`],
    "one prompt: the wake is not sent beside it");
});

test("A11-279: an instance-only restart leaves alone a run stalled after its wait's one wake, and one whose pane shows background work", async () => {
  const run = await liveRuns(["NBF-1", "NBF-2"], { waitSeams: { fleetJobStatus: async () => JSON.stringify({ id: "fj-1", state: "running", progress: { done: 1, total: 6 } }) } });
  run.write("NBF-1", { kind: "working", reason: "the capture runs", waitingOn: [{ fleetJob: "fj-1" }], until: new Date(T0 + 5 * MIN).toISOString() });
  run.status.set(herdrName("NBF-1"), "idle");
  run.herdr.screens.set(run.panes["NBF-2"], "> \n  ⏵⏵ bypass permissions on · 1 shell");
  run.status.set(herdrName("NBF-2"), "idle");
  for (let i = 0; i < 8; i += 1) await run.advance(MIN);
  assert.equal(run.entry("NBF-1").working?.woke?.why, "late", "NBF-1 was woken once at its deadline");
  const before = [run.prompts(run.panes["NBF-1"]).length, run.prompts(run.panes["NBF-2"]).length];
  const next = run.restart({ restartReads: { bootId: () => "boot-1", herdrStart: () => "1" } });
  await next.tick();
  assert.deepEqual([run.prompts(run.panes["NBF-1"]).length, run.prompts(run.panes["NBF-2"]).length], before, "the instance's start sends neither a prompt");
});

for (const [first, second] of [["NBF-1", "NBF-2"], ["NBF-2", "NBF-1"]] as const) {
  test(`HEY-126: an instance-only restart leaves alone an idle run waiting on a lone background agent, and resumes the one whose agent has ended, with ${first} opened first`, async () => {
    const order = openingFirst(first, second);
    const run = await liveRuns(["NBF-1", "NBF-2"], { source: order.source }, order.watch);
    assert.deepEqual([run.panes[first], run.panes[second]], ["w1:p1", "w2:p1"], "the starts reached herdr in the order asked for");
    writeTranscript(run.root, "NBF-1", agentStarted);
    writeTranscript(run.root, "NBF-2", agentEnded);
    for (const [key, pane] of Object.entries(run.panes)) {
      run.herdr.screens.set(pane, LONE_AGENT_PANE);
      run.status.set(herdrName(key), "idle");
    }
    await run.advance(MIN);
    const next = run.restart({ restartReads: { bootId: () => "boot-1", herdrStart: () => "1" } });
    await next.tick();
    assert.deepEqual([run.resumes(run.panes["NBF-1"]).length, run.resumes(run.panes["NBF-2"]).length], [0, 1]);
  });
}

/** A tracker that holds the read of `second` back until herdr has been asked for the workspace of `first`, so that the two starts of one pass reach herdr in that order; `watch` is given that herdr. */
function openingFirst(first: string, second: string) {
  const asked = Promise.withResolvers<null>();
  const tracker = createFakeTracker();
  const read: TicketSource["read"] = async (key) => {
    if (key === second) await asked.promise;
    return tracker.read(key);
  };
  const source: TicketSource = { assigned: tracker.assigned, download: tracker.download, keywords: tracker.keywords, read };
  const watch: HerdrSetup = (herdr) => {
    const answer = herdr.run;
    Object.assign(herdr, { run: (arguments_: string[]) => {
      if (arguments_.includes("create") && arguments_.includes(herdrName(first))) asked.resolve(null);
      return answer(arguments_);
    } });
  };
  return { source, watch };
}

test("HEY-126: a restart's resume prompt herdr refused is tried again though the transcript still shows the agent the restart killed, and a pane that counts a shell still holds it", async () => {
  const run = await liveRuns(["NBF-1", "NBF-2"]);
  writeTranscript(run.root, "NBF-1", agentStarted);
  writeTranscript(run.root, "NBF-2", agentStarted);
  run.herdr.screens.set(run.panes["NBF-1"], LONE_AGENT_PANE);
  run.herdr.screens.set(run.panes["NBF-2"], ONE_SHELL_PANE);
  for (const key of ["NBF-1", "NBF-2"]) run.status.set(herdrName(key), "idle");
  run.held.herdr = "2";
  run.refusing.reason = "agent target is busy";
  await run.advance(30_000);
  assert.deepEqual([run.resumes(run.panes["NBF-1"]).length, run.entry("NBF-1").resume?.refused], [0, "agent target is busy"]);
  run.refusing.reason = null;
  const startIdleClockPastTheRestartPass = () => run.advance(MIN);
  await startIdleClockPastTheRestartPass();
  await run.advance(IDLE_RESUME_MS);
  assert.deepEqual([run.resumes(run.panes["NBF-1"]).length, run.resumes(run.panes["NBF-2"]).length], [1, 0]);
});

test("A11-279: a run whose workspace came back under a new id is reached at its new pane, and one whose workspace is still listed keeps its own", async () => {
  const run = await liveRuns(["NBF-1", "NBF-2"]);
  const label = herdrName("NBF-1");
  const other = [run.entry("NBF-2").workspace, run.panes["NBF-2"]];
  const status = present(run.status.get(label), "the workspace status of the NBF-1 run");
  run.status.delete(label);
  run.status.set("t-nbf-31", status);
  const listing = run.herdr.run;
  const moved = (arguments_: string[]): string => {
    const out = listing(arguments_);
    if (!(arguments_.includes("workspace") && arguments_.includes("list"))) return out;
    const parsed = JSON.parse(out);
    for (const w of parsed.result.workspaces) if (w.label === "t-nbf-31") w.label = label;
    return JSON.stringify(parsed);
  };
  const next = run.restart({ herdr: moved, restartReads: { bootId: () => "boot-1", herdrStart: () => "2" } });
  run.status.set("t-nbf-31", "idle");
  run.herdr.screens.set("w31:p1", INTERRUPTED);
  await next.tick();
  assert.deepEqual([run.entry("NBF-1").workspace, run.entry("NBF-1").pane], ["w31", "w31:p1"]);
  assert.deepEqual([run.entry("NBF-2").workspace, run.entry("NBF-2").pane], other);
  assert.equal(run.resumes("w31:p1").length, 1, "the resume reaches the agent where it is now");
});

test("A11-279: a restart read that fails once keeps the record, so the next good read is no restart", async () => {
  const made = poolFixture();
  let herdr: string | null = "1";
  const context = newPoolContext(made.store, { settings: made.settings, source: { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] }, codeHost: {} as never, ...programStandIns(), hook: { node: "n", bin: "b" },
    restartReads: { bootId: () => "boot-1", herdrStart: () => herdr } });
  assert.equal(await readRestart(context), "instance");
  herdr = null;
  assert.equal(await readRestart(context), null);
  herdr = "1";
  assert.equal(await readRestart(context), null, "the service manager timed out once: herdr did not restart");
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

function assertResumedAtItsPane(run: Awaited<ReturnType<typeof liveRuns>>, key: "NBF-1" | "NBF-2"): void {
  assert.deepEqual(run.resumes(run.panes[key]), [RESUME_PROMPT], `${key} is sent the resume prompt once, at its pane, in the pass that sees the restart`);
  assert.deepEqual(run.entry(key).resume, { at: T0 + 30_000, after: "restart" });
  assert.equal(reasonOf(run.entry(key)).line, `Resumed after a restart at ${clockOf(T0 + 30_000)}; ${key}: step 2 of 7`, "the card says so");
}
