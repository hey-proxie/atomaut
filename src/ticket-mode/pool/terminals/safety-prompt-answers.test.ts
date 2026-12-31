/**
 * The host's own programs are named in protected-paths.json, where the hook refuses a worker's write to them.
 * The transcript of a session is found by its session id, not by the project folder it is filed under.
 * A worker mid-turn can wait on a prompt while its pane quotes the trust dialog for its own folder, which a restarted pool could misread.
 * Herdr has a service, and a machine without one spawns the server directly, so the session's server is started with no systemd-run.
 * The stop hook judges an outcome file stale by its time, so a file written before the run parked is refused at a stop.
 * A test holding a blockers read must not wait with `settled()`, since that waits for this very read.
 * The runs a tick starts are listed working, so the extra passes it takes to start them do not read them as gone.
 * The tracker read is what re-reads a waiting run's blockers, so a branch's push is seen on the next read, as on the server's cadence.
 * A pane that cannot be read leaves the idle clock to decide alone: with a shell shown on it the run would be waiting.
 * The stop hook records the question a Grill turn ended with, beside the outcome file the agent did not write.
 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import { promptNote } from "../../board-view/run-reason.ts";
import { declineMessage } from "../../pane-screen/safety-prompt/decline-message.ts";
import { ASK_USER, DANGEROUS_RM, MAIN_RM, PARSE_COMMAND, PARSE_RM, PARSE_WARNING_TEXT, SUBAGENT_RM } from "../../pane-screen/safety-prompt-fixture.ts";
import { createSettledPool } from "../../pool-settle/pool-settled-fixture.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { enqueue, type Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { finish, pauseQueue, resumeQueue } from "../../queue/queue-transitions.ts";
import { emptyQueue } from "../../queue-store/queue.ts";
import { parseTicketSettings } from "../../settings/settings-parse.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { stopDuringStart } from "../fixtures/herdr-stand-in-fixture.test.support.ts";
import { batchTracker } from "../fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { programStandIns } from "../fixtures/program-stand-ins.test.support.ts";
import { agentIs, blockedOn, setup, startedRun } from "../fixtures/run-setup-fixture.test.support.ts";
import { source, ticket } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { keysSent, promptsSent } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { BATCH, BATCH_PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { spendNoOutcomeFallback } from "../fixtures/run-setup-fixture/queue-store.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

/** NBF-1 worked, then blocked on the dangerous-rm prompt, which one pass declined: herdr refused the message as the agent read blocked, so it is untold (A11-174). */
async function declinedButUntold() {
  const made = await startedRun();
  await agentIs(made, herdrName("NBF-1"), "working");
  made.status.set(herdrName("NBF-1"), "blocked");
  made.screen.text = DANGEROUS_RM;
  made.fakeHerdr.refused.add("prompt");
  made.fakeHerdr.reasons.set("prompt", "agent_blocked");
  await made.pool.tick();
  return made;
}

const SEND_KEYS = (...keys: string[]) => ["--session", "tickets", "agent", "send-keys", "w1:p1", ...keys];

test("A11-174: a run on the dangerous-rm prompt is answered esc, never enter or a digit, told once which command and to guard it with ${VAR:?}, and recorded as declined, not waiting", async () => {
  const { pool, status, entry, fakeHerdr, screen } = await blockedOn(DANGEROUS_RM);
  await pool.tick();
  assert.deepEqual(keysSent(fakeHerdr.calls), [SEND_KEYS("esc")], "the one key is esc: never enter, never a digit, so a reordered menu cannot be answered Yes");
  const told = promptsSent(fakeHerdr.calls);
  assert.equal(told.length, 1, "one message");
  assert.deepEqual(told[0].slice(0, 5), ["--session", "tickets", "agent", "prompt", "w1:p1"]);
  assert.equal(told[0][5], declineMessage({ command: "rm -f $SC/*.done Remove the done markers", warning: "Dangerous rm operation on possibly-empty variable path" }));
  for (const part of ["rm -f $SC/*.done", "Dangerous rm operation on possibly-empty variable path", "${VAR:?}"]) assert.ok(told[0][5].includes(part), part);
  assert.deepEqual(entry("NBF-1").declined, { command: "rm -f $SC/*.done Remove the done markers", warning: "Dangerous rm operation on possibly-empty variable path", at: 100, count: 1, told: true });
  assert.notEqual(entry("NBF-1").waiting, true);
  assert.equal(promptNote(entry("NBF-1")), "A safety prompt was declined automatically: rm -f $SC/*.done Remove the done markers", "the board line");
  status.set(herdrName("NBF-1"), "working");
  screen.text = "";
  await pool.tick();
  assert.deepEqual([keysSent(fakeHerdr.calls).length, promptsSent(fakeHerdr.calls).length], [1, 1], "a pane that has moved on is sent nothing more");
});

const RM_COMMAND = 'S=/tmp/scratch/cap; cd "$S/x" && rm -rf *';
const RM_WARNING = "Dangerous rm operation on statically-unresolvable target: /tmp/scratch/cap/*";

/** NBF-1 blocked on `pane`, one pass later: the one key sent, and the one message told (A11-209). */
async function declinedOn(pane: string) {
  const made = await blockedOn(pane);
  await made.pool.tick();
  assert.deepEqual(keysSent(made.fakeHerdr.calls), [SEND_KEYS("esc")], "the one key is esc, as for the main agent");
  assert.equal(promptsSent(made.fakeHerdr.calls).length, 1, "one message");
  return { entry: made.entry, message: promptsSent(made.fakeHerdr.calls)[0][5] };
}

test("A11-209: a run on a general-purpose subagent's prompt is answered esc, told once which subagent ran which command and to name a guarded path, and the card says the subagent", async () => {
  const { entry, message } = await declinedOn(SUBAGENT_RM);
  assert.equal(message, declineMessage({ command: RM_COMMAND, warning: RM_WARNING, agent: "general-purpose" }));
  for (const part of ["`general-purpose` subagent", RM_COMMAND, "statically-unresolvable target", "${VAR:?}", "never a bare * after cd"]) assert.ok(message.includes(part), part);
  assert.deepEqual(entry("NBF-1").declined, { command: RM_COMMAND, warning: RM_WARNING, agent: "general-purpose", at: 100, count: 1, told: true });
  assert.notEqual(entry("NBF-1").waiting, true, "the run is not waiting on a person");
  assert.equal(promptNote(entry("NBF-1")), `A safety prompt from the general-purpose subagent was declined automatically: ${RM_COMMAND}`);
});

test("A11-209: a main agent's prompt in the same Claude Code version is declined with no subagent in its message, record or card", async () => {
  const { entry, message } = await declinedOn(MAIN_RM);
  assert.equal(message, declineMessage({ command: RM_COMMAND, warning: RM_WARNING }));
  assert.ok(!message.includes("subagent"));
  assert.deepEqual(entry("NBF-1").declined, { command: RM_COMMAND, warning: RM_WARNING, at: 100, count: 1, told: true });
  assert.equal(promptNote(entry("NBF-1")), `A safety prompt was declined automatically: ${RM_COMMAND}`);
});

test("A11-509: a run on Claude Code 2.1.337's parse-safety prompt is answered esc on the first pass, never enter or a digit, and told once to rewrite the command in plain bash", async () => {
  const { entry, message } = await declinedOn(PARSE_RM);
  assert.equal(message, declineMessage({ command: PARSE_COMMAND, warning: PARSE_WARNING_TEXT }));
  assert.match(message, /Claude Code could not parse the command, so rewrite it in plain bash/);
  assert.ok(!message.includes("1:33"), "the countdown is not quoted");
  assert.deepEqual(entry("NBF-1").declined, { command: PARSE_COMMAND, warning: PARSE_WARNING_TEXT, at: 100, count: 1, told: true });
  assert.notEqual(entry("NBF-1").waiting, true, "the run is not waiting on a person");
});

test("A11-209: a subagent's prompt counts toward the run's bound together with the main agent's", async () => {
  const { pool, status, entry, fakeHerdr, screen } = await blockedOn(SUBAGENT_RM);
  await pool.tick();
  const blockOn = async (pane: string) => {
    await eachCaseAsync(([["working", ""], ["blocked", pane]] as const), async ([state, text]) => {
      status.set(herdrName("NBF-1"), state);
      screen.text = text;
      await pool.tick();
    });
  };
  await blockOn(MAIN_RM);
  await blockOn(SUBAGENT_RM);
  assert.equal(entry("NBF-1").declined?.count, 3);
  await blockOn(SUBAGENT_RM);
  assert.deepEqual([keysSent(fakeHerdr.calls).length, entry("NBF-1").waiting, entry("NBF-1").declined?.count], [3, true, 3], "the fourth is left for a person");
});

test("A11-174: an unrecognised dialog is not answered: no key and no message are sent, the run is waiting, and its first line is recorded", async () => {
  const { pool, status, entry, fakeHerdr, screen, store } = await blockedOn(ASK_USER);
  store.set({ ...store.get(), entries: store.get().entries.map((each) => ({ ...each, fallbacks: ["unknown-dialog" as const] })) });
  await pool.tick();
  assert.deepEqual([keysSent(fakeHerdr.calls), promptsSent(fakeHerdr.calls)], [[], []]);
  assert.deepEqual([entry("NBF-1").waiting, entry("NBF-1").prompt, entry("NBF-1").declined], [true, "Which database should the migration use?", undefined]);
  assert.equal(promptNote(entry("NBF-1")), "Off the escalation list: Waiting on a person: Which database should the migration use?");
  screen.text = "";
  await pool.tick();
  assert.equal(promptNote(entry("NBF-1")), "Off the escalation list: Waiting on a person", "a pane with no readable dialog is waiting with no first line");
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  assert.deepEqual([entry("NBF-1").waiting, entry("NBF-1").prompt], [false, undefined], "the first line clears when the run stops waiting");
});

test("A11-174: a message herdr refuses while the agent is blocked is sent on the next pass that finds it not blocked, and the idle run is not ended as no-outcome meanwhile", async () => {
  const { pool, status, entry, fakeHerdr, screen, store } = await declinedButUntold();
  spendNoOutcomeFallback(store);
  assert.deepEqual([keysSent(fakeHerdr.calls).length, entry("NBF-1").declined?.told], [1, false]);
  status.set(herdrName("NBF-1"), "idle");
  screen.text = "";
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "an agent idle with no outcome is not over while its decline is untold");
  assert.equal(entry("NBF-1").declined?.told, false);
  fakeHerdr.refused.delete("prompt");
  await pool.tick();
  assert.equal(entry("NBF-1").declined?.told, true);
  assert.equal(promptsSent(fakeHerdr.calls).length, 3, "refused twice, then sent once");
  assert.equal(entry("NBF-1").phase, "running", "the status read before the message is not the agent's answer to it");
  await agentIs({ pool, status }, herdrName("NBF-1"), "working");
  await agentIs({ pool, status }, herdrName("NBF-1"), "idle");
  assert.deepEqual(entry("NBF-1").outcome, { kind: "no-outcome" }, "told, an idle run with no outcome ends as it always has");
  assert.equal(promptsSent(fakeHerdr.calls).length, 3, "told once");
});

test("A11-174: an idle run that has written its outcome is settled as it was: the message its decline still owes is not sent to a run that is ending", async () => {
  const { pool, status, entry, fakeHerdr, screen, settings } = await declinedButUntold();
  fakeHerdr.refused.delete("prompt");
  screen.text = "";
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "asked" }));
  await agentIs({ pool, status }, herdrName("NBF-1"), "idle");
  assert.equal(entry("NBF-1").outcome?.kind, "needs-human");
  assert.equal(promptsSent(fakeHerdr.calls).length, 1, "only the refused attempt: nothing was sent to the run that ended");
});

test("A11-174: the fourth safety prompt on a run is left waiting for a person, with its first line", async () => {
  const { pool, entry, fakeHerdr } = await blockedOn(DANGEROUS_RM);
  for (let i = 0; i < 4; i += 1) await pool.tick();
  assert.equal(keysSent(fakeHerdr.calls).length, 3, "three declines, then the bound");
  assert.deepEqual([entry("NBF-1").declined?.count, entry("NBF-1").waiting, entry("NBF-1").prompt], [3, true, "Do you want to proceed?"]);
  assert.equal(promptNote(entry("NBF-1")), "Off the escalation list: Waiting on a person: Do you want to proceed?");
});

test("A11-174: a talk session is never declined: a person is at its terminal, so the prompt is theirs", async () => {
  const { pool, status, entry, fakeHerdr, screen, store } = setup({ max: 1, keys: ["NBF-1"] });
  await pool.tick();
  store.set({ ...store.get(), entries: store.get().entries.map((entry) => ({ ...entry, talk: true })) });
  status.set(herdrName("NBF-1"), "blocked");
  screen.text = DANGEROUS_RM;
  await pool.tick();
  assert.deepEqual([keysSent(fakeHerdr.calls), promptsSent(fakeHerdr.calls)], [[], []]);
  assert.deepEqual([entry("NBF-1").waiting, entry("NBF-1").declined], [true, undefined]);
});

test("A11-174: a batch run's decline is recorded on every ticket of the batch, and the agent is told once", async () => {
  const { tracker } = batchTracker();
  const { pool, status, entry, fakeHerdr, screen } = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: tracker, planFirst: ["NBF-1", "NBF-2"], batch: true });
  await pool.tick();
  status.set(herdrName(BATCH), "blocked");
  screen.text = DANGEROUS_RM;
  await pool.tick();
  assert.deepEqual(keysSent(fakeHerdr.calls), [SEND_KEYS("esc")], "A11-279: the batch's agent is reached by its pane");
  assert.equal(promptsSent(fakeHerdr.calls).length, 1);
  for (const key of ["NBF-1", "NBF-2"]) assert.deepEqual([entry(key).declined?.count, entry(key).declined?.told, entry(key).waiting], [1, true, false], key);
});

test("a retry's earlier outcome does not end it before it starts", async () => {
  const { pool, status, entry, settings, store } = await startedRun();
  status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  spendNoOutcomeFallback(store);
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.deepEqual(entry("NBF-1").outcome, { kind: "no-outcome" });
  await pool.close("NBF-1");
  writeFileSync(join(ticketDirectory(settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "stale" }));
  store.set(retry(store.get(), "NBF-1", { now: 200 }));
  status.set(herdrName("NBF-1"), "idle");
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "running", "the stale outcome was cleared, so an idle agent that has not worked yet is not finished");
  const outcomeFile = join(ticketDirectory(settings, "NBF-1"), "outcome.json");
  assert.ok(!existsSync(outcomeFile));
});

test("a run stopped while it was starting stays stopped, and the workspace its start raced is closed", async () => {
  const root = temporaryDirectory("ticket-race-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: root });
  const queued = enqueue(emptyQueue(1), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 });
  const racing = stopDuringStart(resumeQueue(queued), "NBF-1", {
    settings, source, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "n", bin: "b" }, wait: async () => {}, load: () => ({ load: 0, cores: 1 }),
  });
  await racing.pool.tick();
  assert.deepEqual(racing.store.get().entries[0].outcome, { kind: "stopped" });
  assert.ok(racing.fakeHerdr.calls.some((arguments_) => arguments_.includes("close") && arguments_.includes("w1")), "the raced workspace is closed");
});

test("a tick asked for during a tick runs once more after it, so a ticket queued meanwhile does not wait for the next interval", async () => {
  const { pool, entry, store } = setup({ max: 2, keys: ["NBF-1"] });
  const first = pool.tick();
  store.set(enqueue(store.get(), [ticket("NBF-2")], { choice: { model: "sonnet", effort: "high" }, now: 1 }));
  await pool.tick();
  await first;
  assert.equal(entry("NBF-2").phase, "running");
});

test("a paused queue starts nothing, however much room there is", async () => {
  const { pool, store, entry, fakeHerdr } = setup({ max: 3, keys: ["NBF-1"] });
  store.set(pauseQueue(store.get()));
  await pool.tick();
  assert.equal(entry("NBF-1").phase, "queued");
  assert.ok(fakeHerdr.calls.every((arguments_) => !arguments_.includes("create")), "no workspace was opened");
});

test("the tracker is asked about finished runs only, its answer is recorded, and a refused read changes nothing", async () => {
  const asked: string[][] = [];
  let answer: Map<string, string> | Error = new Map([["NBF-1", "completed"]]);
  const tracker: TicketSource = { ...source, stateTypes: async (keys) => { asked.push([...keys]); if (Error.isError(answer)) throw answer; return answer; } };
  const root = temporaryDirectory("ticket-pool-tracker-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(root, "state") });
  let queue: Queue = finish(enqueue(emptyQueue(2), [ticket("NBF-1"), ticket("NBF-2")], { choice: { model: "sonnet", effort: "high" }, now: 0 }), "NBF-1", { outcome: { kind: "draft-pr", prs: [] }, now: 5 });
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const pool = createSettledPool(store, { settings, source: tracker, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "/node", bin: "/b" }, herdr: () => "{}", now: () => 9, load: () => ({ load: 0, cores: 1 }), transcriptsRoot: root, wait: async () => {} });
  await pool.refreshTracker();
  assert.deepEqual(asked, [["NBF-1"]], "the queued NBF-2 is not asked about");
  assert.equal(present(queue.entries.find((entry) => entry.ticket.key === "NBF-1"), "the queue entry of NBF-1").trackerState, "completed");
  await pool.refreshTracker();
  assert.equal(asked.length, 1, "a completed ticket is not asked about again");
  queue = finish(queue, "NBF-2", { outcome: { kind: "crashed", reason: "r" }, now: 6 });
  answer = new Error("Linear answered 500");
  await pool.refreshTracker();
  assert.equal(present(queue.entries.find((entry) => entry.ticket.key === "NBF-2"), "the queue entry of NBF-2").trackerState, undefined);
});

test("a run whose pull request merged reads as completed while its ticket is still in progress, and is not asked about again", async () => {
  const url = "https://github.com/netboxlabs/nbl-ui-platform-libs/pull/775";
  const asked: string[][] = [];
  const tracker: TicketSource = {
    ...source,
    stateTypes: async (keys) => new Map(keys.map((key) => [key, "started"])),
    pullStates: async (keys) => { asked.push([...keys]); return new Map([["NBF-1", { [url]: "merged" as const }]]); },
  };
  const root = temporaryDirectory("ticket-pool-pulls-");
  const settings = parseTicketSettings({ clones: { "nbl-ui-netbox": "/repos/nbl-ui-netbox" }, stateDir: join(root, "state") });
  let queue: Queue = finish(enqueue(emptyQueue(2), [ticket("NBF-1")], { choice: { model: "sonnet", effort: "high" }, now: 0 }), "NBF-1", { outcome: { kind: "draft-pr", prs: [{ repo: "r", url }] }, now: 5 });
  const store = { get: () => queue, set: (next: Queue) => { queue = next; } };
  const pool = createSettledPool(store, { settings, source: tracker, codeHost: createFakeCodeHost(), ...programStandIns(), hook: { node: "/node", bin: "/b" }, herdr: () => "{}", now: () => 9, load: () => ({ load: 0, cores: 1 }), transcriptsRoot: root, wait: async () => {} });
  await pool.refreshTracker();
  assert.equal(runStatus(queue.entries[0]), "completed");
  await pool.refreshTracker();
  assert.equal(asked.length, 1);
});
