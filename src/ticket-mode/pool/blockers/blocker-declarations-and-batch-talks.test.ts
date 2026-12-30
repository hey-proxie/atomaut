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
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { hasUnread } from "../../board-view/pull-status-and-notes/blocker-facts.ts";
import { terminalLink } from "../../board-view/pull-status-and-notes/terminal-links.ts";
import { waitNote } from "../../board-view/pull-status-and-notes/waits-text.ts";
import { isParked } from "../../board-view/waits/crashed-blockers.ts";
import type { Outcome } from "../../queue/queue-entries-and-outcomes.ts";
import { enqueue } from "../../queue/queue-entries-and-outcomes.ts";
import { pauseQueue } from "../../queue/queue-transitions.ts";
import { talkLeftover } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { answerNbf3, batchToTalkTo, batchTracker, batchWithQuestions } from "../fixtures/plan-and-ci-fixture/batch-with-questions.test.support.ts";
import { followed, PLAN_BODY, PLAN_NAME } from "../fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { blocks, captureStderr, endedOn, plannedBatch, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import type { World } from "../fixtures/run-setup-fixture.types.ts";
import { ticket } from "../fixtures/run-setup-fixture/default-tracker.test.support.ts";
import { closes } from "../fixtures/run-setup-fixture/herdr-screens-and-calls.test.support.ts";
import { BATCH, BATCH_PLANNER, ORDERED, PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { draftOfNbf1, endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

/** The address of pull request `number` of announcement-emulator, which A11-206's blockers merged. */
const EMULATOR_PULL = (number: number): string => `https://github.com/a11ign/announcement-emulator/pull/${number}`;

/** A tracker whose ticket A11-165 is In Progress with `pulls` merged, blocking each of `keys`, and a code host holding each pull request's `bodies` merged. */
function blockedByInProgress(keys: string[], bodies: Record<number, string>) {
  const world = followed(keys);
  const pulls = Object.fromEntries(Object.keys(bodies).map((number) => [EMULATOR_PULL(Number(number)), "merged" as const]));
  for (const key of keys) world.blocked.set(key, [blocks("A11-165", "started", { status: "In Progress", pulls: pulls })]);
  const host = createFakeCodeHost();
  for (const [number, body] of Object.entries(bodies)) host.seedPull("a11ign/announcement-emulator", Number(number), { state: "merged", findings: { title: `Pull request ${number}`, number: Number(number), body, sections: [] } });
  return { world, host, gh: { run: () => "", calls: [], codeHost: host, host } as World };
}

/**
 * The reads of a pull request's body the code host answered.
 * @param host the fake code host that answered
 * @param url the pull request whose body is read
 */
const bodyReads = (host: ReturnType<typeof createFakeCodeHost>, url: string): number => host.calls.filter((call) => call === `readMergedDescription ${url}`).length;

test("A11-206: a sweep records what each merged pull request of a blocker declared of its ticket, for a queued work run and a queued review round", async () => {
  const { world, gh } = blockedByInProgress(["NBF-1", "NBF-2"], {
    3: "Refs A11-165\n\nPartial: step 1 of 2: the control pull request", 4: "Closes A11-165", 5: "no declaration here", 6: "Refs A11-165\n\nPartial: the sibling pull request",
  });
  const made = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1", "NBF-2"], gh });
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-2" ? { ...storeEntry, review: [{ url: EMULATOR_PULL(3), repo: "announcement-emulator" }] } : storeEntry)) });
  await made.pool.refreshTracker();
  const expected = { [EMULATOR_PULL(3)]: { kind: "partial", remains: "step 1 of 2: the control pull request" }, [EMULATOR_PULL(4)]: { kind: "closes" }, [EMULATOR_PULL(5)]: { kind: "none" }, [EMULATOR_PULL(6)]: { kind: "none" } };
  assert.deepEqual(made.entry("NBF-1").blockersDeclared, expected, "a work run; a Partial: line in free words beside other pull requests is none (A11-181)");
  assert.deepEqual(made.entry("NBF-2").blockersDeclared, expected, "a review round");
  assert.equal(Object.keys(made.entry("NBF-1").learned ?? {}).length, 4, "findings are still learned by a work run");
  assert.equal(made.entry("NBF-2").learned, undefined, "and a review round still learns none");
});

test("A11-206: a pull request whose declaration is recorded is not read again, and one the code host cannot read records nothing and is asked again", async () => {
  const { world, host, gh } = blockedByInProgress(["NBF-1"], { 3: "Closes A11-165" });
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh });
  await made.pool.refreshTracker();
  await made.pool.refreshTracker();
  assert.equal(bodyReads(host, EMULATOR_PULL(3)), 1, "read once across two sweeps");
  const unreadable = blockedByInProgress(["NBF-1"], {});
  unreadable.world.blocked.set("NBF-1", [blocks("A11-165", "started", { status: "In Progress", pulls: { [EMULATOR_PULL(9)]: "merged" } })]);
  const other = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: unreadable.world.tracker, gh: unreadable.gh });
  await other.pool.refreshTracker();
  assert.equal(other.entry("NBF-1").blockersDeclared, undefined, "a null read records nothing");
  unreadable.host.seedPull("a11ign/announcement-emulator", 9, { state: "merged" });
  await other.pool.refreshTracker();
  assert.deepEqual(other.entry("NBF-1").blockersDeclared, { [EMULATOR_PULL(9)]: { kind: "none" } }, "and the next sweep asks again");
  const refusing = blockedByInProgress(["NBF-1"], { 3: "Closes A11-165" });
  refusing.host.readMergedDescription = async () => { throw new Error("gh exploded"); };
  const refused = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: refusing.world.tracker, gh: refusing.gh });
  const written = await captureStderr(() => refused.pool.refreshTracker());
  assert.ok(written.some((line) => line.includes("what A11-165's pull request declared could not be read, and is asked again at the next refresh: gh exploded")));
  assert.equal(refused.entry("NBF-1").blockersDeclared, undefined, "a refusal records nothing");
  let asked = 0;
  refusing.host.readMergedDescription = async () => { asked += 1; throw new Error("gh exploded"); };
  await captureStderr(() => refused.pool.refreshTracker());
  assert.equal(asked, 1, "and a refusal is asked about once in a sweep, though a work run both learns from the pull request and records what it declared");
});

test("HEY-409: what a blocker's pull request declared is recorded though the read of its diff is refused", async () => {
  const { world, host, gh } = blockedByInProgress(["NBF-1"], { 3: "Closes A11-165" });
  const answer = host.readMergedFindings;
  host.readMergedFindings = async () => { throw new Error("gh: diff too large (HTTP 406)"); };
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker, gh });
  await captureStderr(() => made.pool.refreshTracker());
  assert.deepEqual(made.entry("NBF-1").blockersDeclared, { [EMULATOR_PULL(3)]: { kind: "closes" } });
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "queued", "and the run still waits for what the pull request found");
  assert.equal(waitNote(made.entry("NBF-1"), made.store.get().entries), "Waits for A11-165 (its merged pull requests are not read yet)");
  const held = made.entry("NBF-1");
  const blocker = present(held.blockers, "the blockers recorded on NBF-1")[0];
  assert.deepEqual([held, { ...held, talk: true }, { ...held, review: [] }].map((entry) => hasUnread(entry, blocker)), [true, false, false], "a talk session and a review round learn nothing, so the mark holds neither");
  host.readMergedFindings = answer;
  await made.pool.refreshTracker();
  await made.pool.tick();
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").findingsUnread], ["running", undefined], "it starts once they are learned");
});

test("HEY-409: a code host of contract 5.7 is asked once a sweep for both what a blocker's pull request declared and what it found", async () => {
  const { world, host, gh } = blockedByInProgress(["NBF-1"], { 3: "Closes A11-165" });
  Reflect.deleteProperty(host, "readMergedDescription");
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker, gh });
  await made.pool.refreshTracker();
  assert.equal(host.calls.filter((call) => call === `readMergedFindings ${EMULATOR_PULL(3)}`).length, 1);
});

test("A11-206: a run whose blocker's merged pull request cannot be read yet does not start, and starts once it is read as complete", async () => {
  const world = followed(["NBF-1"]);
  world.blocked.set("NBF-1", [blocks("A11-165", "started", { status: "In Progress", pulls: { [EMULATOR_PULL(9)]: "merged" } })]);
  const host = createFakeCodeHost();
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker, codeHost: host });
  await made.pool.tick();
  await made.pool.refreshTracker();
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "queued", "an unread body holds it");
  assert.equal(waitNote(made.entry("NBF-1"), made.store.get().entries), "Waits for A11-165 (its merged pull requests are not read yet)");
  host.seedPull("a11ign/announcement-emulator", 9, { state: "merged" });
  await made.pool.refreshTracker();
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "running", "read as complete: A11-154's rule lets it go though the ticket is In Progress");
});

test("A11-206: a run whose blocker's merged pull request declared Partial: does not start", async () => {
  const { world, gh } = blockedByInProgress(["NBF-1"], { 3: "Refs A11-165\n\nPartial: step 1 of 2: the control pull request" });
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker, gh });
  await made.pool.refreshTracker();
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "queued");
  assert.equal(waitNote(made.entry("NBF-1"), made.store.get().entries), "Waits for A11-165 (step 1 of 2 merged)");
});

test("A11-206: a code host that reads no bodies records none, says so once, and lets a run go on A11-154's rule", async () => {
  const world = followed(["NBF-1"]);
  world.blocked.set("NBF-1", [blocks("A11-165", "started", { status: "In Progress", pulls: { [EMULATOR_PULL(9)]: "merged" } })]);
  const blind = { ...createFakeCodeHost(), readMergedDescription: undefined, readMergedFindings: undefined } as unknown as ReturnType<typeof createFakeCodeHost>;
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker, codeHost: blind });
  const written = await captureStderr(() => made.pool.refreshTracker());
  assert.deepEqual(made.entry("NBF-1").blockersDeclared, { [EMULATOR_PULL(9)]: { kind: "none" } });
  assert.equal(written.filter((line) => line.includes("this code host cannot read a pull request's body")).length, 1);
  await made.pool.refreshTracker();
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "running");
});

test("A11-206: a run does not start while its blocker's own run is working, though every pull request the blocker has so far merged", async () => {
  const world = followed(["NBF-0", "NBF-1"]);
  world.blocked.set("NBF-1", [blocks("NBF-0", "started", { status: "In Progress", pulls: { [EMULATOR_PULL(9)]: "merged" } })]);
  const host = createFakeCodeHost();
  host.seedPull("a11ign/announcement-emulator", 9, { state: "merged" });
  const made = setup({ max: 2, keys: ["NBF-0", "NBF-1"], tickets: {}, source: world.tracker, codeHost: host });
  await made.pool.refreshTracker();
  await made.pool.tick();
  assert.equal(made.entry("NBF-0").phase, "running");
  assert.equal(made.entry("NBF-1").phase, "queued", "it waits, and a slot was free");
  assert.equal(waitNote(made.entry("NBF-1"), made.store.get().entries), "Waits for NBF-0 (running)");
});

test("a plan the stamp would push past the size every reader skips beyond is attached as it is, unstamped, and so is never read as stale", async () => {
  const world = followed(["NBF-1"], "x".repeat(10));
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"] });
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  const directory = ticketDirectory(made.settings, "NBF-1");
  const body = `${PLAN_BODY}\n${"y".repeat(999_950 - PLAN_BODY.length)}\n`;
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), body);
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  assert.equal(present(world.files.get("NBF-1"), "the files of ticket NBF-1").get(PLAN_NAME("NBF-1")), body);
  assert.equal(made.entry("NBF-1").plannedAgainst, undefined);
});

/** The terminal template a host names, as the board links a pane with it. */
const TERMINAL_TEMPLATE = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
const linkOf = (run: Parameters<typeof terminalLink>[1]) => terminalLink(TERMINAL_TEMPLATE, run);

test("a single planner that ends needs-human keeps its pane, and its card links to it", async () => {
  const made = await endedOn({ kind: "needs-human", reason: "which colour?" }, { max: 1, keys: ["NBF-1"], tickets: BATCH_PLANNER, options: { planFirst: ["NBF-1"] } });
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").workspace, made.entry("NBF-1").pane, isParked(made.entry("NBF-1"))], ["finished", "w1", "w1:p1", true]);
  assert.equal(closes(made.fakeHerdr, "w1"), 0, "its workspace is not closed");
  assert.equal(linkOf(made.entry("NBF-1")), "http://127.0.0.1:7318/?ws=w1&pane=w1%3Ap1&view=terminal", "Open terminal goes to the pane that is still there");
});

test("a batch planner that leaves a QUESTION.md keeps its pane, parked for every ticket it handed back, and the planned tickets leave the batch", async () => {
  const { entry, fakeHerdr, attached } = await batchWithQuestions();
  assert.deepEqual(attached, ["NBF-1", "NBF-2"], "the plans were attached");
  assert.equal(closes(fakeHerdr, "w1"), 0, "the batch's workspace stays open for the person to answer in");
  for (const key of ["NBF-3", "NBF-4"]) {
    assert.deepEqual([entry(key).phase, entry(key).workspace, entry(key).pane, entry(key).batch, isParked(entry(key)), entry(key).outcome?.kind], ["finished", "w1", "w1:p1", BATCH, true, "needs-human"], key);
  }
  assert.equal(linkOf(entry("NBF-3")), linkOf(entry("NBF-4")), "the cards of the tickets handed back link to one pane");
  assert.ok(linkOf(entry("NBF-3")) !== null);
  for (const key of ["NBF-1", "NBF-2"]) assert.deepEqual([entry(key).phase === "queued" || entry(key).phase === "running", entry(key).batch, entry(key).workspace === "w1", entry(key).planned], [true, undefined, false, true], `${key} left the batch with its plan`);
});

test("a batch planner that hands nothing back still closes its workspace", async () => {
  const { entry, fakeHerdr } = await plannedBatch(batchTracker().tracker, ORDERED);
  assert.ok(closes(fakeHerdr, "w1") > 0, "every ticket has its plan: nobody is left to answer");
  assert.deepEqual(["NBF-1", "NBF-2"].map((key) => entry(key).workspace === "w1"), [false, false], "neither holds the planner's workspace any more");
});

test("a parked batch answered in its terminal settles its remaining tickets, reading the order against every ticket it planned", async () => {
  const made = await batchWithQuestions();
  const { entry, relations, attached, store } = made;
  assert.deepEqual([...relations], [["NBF-2", ["NBF-1"]]], "the first pass recorded NBF-2 after NBF-1");
  await answerNbf3(made, { "NBF-1": { repo: "nbl-ui-platform-libs", after: [] }, "NBF-2": { repo: "nbl-ui-netbox", after: ["NBF-1"] }, "NBF-3": { repo: "nbl-ui-netbox", after: ["NBF-2"] }, "NBF-4": { repo: null, after: [] } },
    () => assert.deepEqual(["NBF-3", "NBF-4"].map((key) => [entry(key).phase, entry(key).workspace]), [["running", "w1"], ["running", "w1"]], "answering resumes the tickets together"));
  assert.deepEqual(attached, ["NBF-1", "NBF-2", "NBF-3"], "NBF-3's plan is attached, and the plans planned before are not attached again");
  assert.deepEqual([...relations], [["NBF-2", ["NBF-1"]], ["NBF-3", ["NBF-2"]]], "the order was read against every ticket it planned, and recorded only for NBF-3");
  assert.deepEqual([entry("NBF-3").phase, entry("NBF-3").planned, entry("NBF-3").plannedRepo, entry("NBF-3").batch], ["queued", true, "nbl-ui-netbox", undefined]);
  assert.deepEqual([entry("NBF-4").phase, entry("NBF-4").workspace, entry("NBF-4").batch, entry("NBF-4").outcome?.kind], ["finished", "w1", BATCH, "needs-human"], "the ticket still asking stays parked on the pane");
  assert.equal(store.get().entries.find((storeEntry) => storeEntry.ticket.key === "NBF-4")?.phase, "finished");
});

test("a queued talk session or round never closes a parked run's pane: it waits, saying so", async () => {
  const { pool, fakeHerdr, entry, store, root } = await endedOn({ kind: "needs-human", reason: "which colour?" });
  store.set(enqueue(store.get(), [ticket("NBF-2")], { choice: { model: "sonnet", effort: "high" }, now: 0 }));
  assert.deepEqual([entry("NBF-1").workspace, entry("NBF-2").phase], ["w1", "queued"], "NBF-1 is parked on w1");
  mkdirSync(join(root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
  const finishedNbf2 = { ...entry("NBF-2"), phase: "finished" as const, outcome: { kind: "needs-human", reason: "q" } as Outcome, session: "session-t-nbf-1", finishedAt: 5 };
  store.set({ ...store.get(), max: 2, entries: store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-2" ? finishedNbf2 : storeEntry)) });
  pool.talk("NBF-2");
  fakeHerdr.extra.push(talkLeftover("idle", { workspace_id: "w9", label: "claude", without: ["name"] }));
  fakeHerdr.calls.length = 0;
  await pool.tick();
  assert.equal(closes(fakeHerdr, "w9"), 1, "an idle duplicate that is nobody's parked pane is still a leftover, and is closed");
  assert.equal(closes(fakeHerdr, "w1"), 0, "the parked run's pane is not a leftover to close");
  assert.deepEqual([entry("NBF-2").phase, entry("NBF-2").sessionWait], ["queued", "Waits for the person to answer in w1"]);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").workspace], ["finished", "w1"], "and NBF-1 is still parked on it");
});

test("Talk twice opens one pane", async () => {
  const { pool, fakeHerdr, entry, status, dir: directory } = await draftOfNbf1();
  pool.talk("NBF-1");
  await pool.tick();
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("create")).length, 1, "the first press opens a pane");
  pool.talk("NBF-1");
  await pool.tick();
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("create")).length, 1, "a second press while it runs opens none, and is not refused");
  await endWith({ pool, status }, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "needs-human", reason: "waiting for the person in the terminal" } });
  assert.equal(isParked(entry("NBF-1")), true, "the agent waits for the person");
  pool.talk("NBF-1");
  await pool.tick();
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("create")).length, 1, "a press while it waits for the person opens none either");
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("start")).length, 1, "and the session was started once");
});

test("Talk on two tickets of one batch opens one pane for both", async () => {
  const { pool, fakeHerdr, entry } = await batchToTalkTo();
  assert.deepEqual(["NBF-3", "NBF-4"].map((key) => [entry(key).phase, entry(key).workspace]), [["finished", undefined], ["finished", undefined]], "the person closed the pane, so both are finished");
  fakeHerdr.calls.length = 0;
  pool.talk("NBF-3");
  assert.deepEqual(["NBF-3", "NBF-4"].map((key) => [entry(key).phase, entry(key).talk]), [["queued", true], ["queued", true]], "Talk on one is Talk on both");
  await pool.tick();
  const batchCalls = (verb: string) => fakeHerdr.calls.filter((commandArguments) => commandArguments.includes(verb) && commandArguments.includes(herdrName(BATCH)));
  assert.equal(batchCalls("create").length, 1, "one pane");
  const starts = batchCalls("start");
  assert.deepEqual([starts.length, starts[0].includes("--resume"), starts[0].includes("session-batch")], [1, true, true], "resuming the batch's saved session");
  assert.deepEqual(["NBF-3", "NBF-4"].map((key) => [entry(key).phase, entry(key).workspace, entry(key).pane]), [["running", "w3", "w3:p1"], ["running", "w3", "w3:p1"]], "both run on the one new pane (NBF-1 and NBF-2 took w1 and w2)");
  pool.talk("NBF-4");
  await pool.tick();
  assert.equal(batchCalls("create").length, 1, "Talk on the other card opens no second pane");
  assert.equal(linkOf(entry("NBF-3")), linkOf(entry("NBF-4")), "both cards link the one pane");
});

test("HEY-448: a declaration that is read but cannot be written stays counted, and is an error after ten minutes", async () => {
  const { world, gh } = blockedByInProgress(["NBF-1"], { 3: "Closes A11-165" });
  const clock = { at: 100 };
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh, now: () => clock.at });
  refuseDeclarations(made.store);
  const written = await captureStderr(async () => {
    for (let at = 0; at < 5; at += 1) {
      clock.at += 3 * 60_000;
      await made.pool.refreshTracker();
    }
  });
  assert.equal(written.filter((line) => line.includes("what A11-165's pull request declared") && line.trimEnd().endsWith("level=error")).length, 1, written.join(""));
});

/** Makes `store` throw at a write that records what a blocker's pull request declared. */
function refuseDeclarations(store: ReturnType<typeof setup>["store"]): void {
  const set = store.set.bind(store);
  Object.assign(store, { set: (next: Parameters<typeof set>[0]) => {
    if (next.entries.some(({ blockersDeclared }) => blockersDeclared !== undefined)) throw new Error("disk full");
    set(next);
  } });
}
