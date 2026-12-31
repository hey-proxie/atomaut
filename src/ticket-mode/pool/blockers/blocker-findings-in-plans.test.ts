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
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { learnsLine } from "../../board-view/run-view/ticket-change.ts";
import { stopVerdict } from "../../hook.ts";
import { stampedPlan } from "../../plan-claims/plan-stamp.ts";
import { retry } from "../../queue/person-actions/queue-retry.ts";
import { pauseQueue, resumeQueue } from "../../queue/queue-transitions.ts";
import { descriptionHash } from "../../ticket-source/ticket-read.ts";
import { FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE } from "../../worker-files/worker-files.ts";
import { editedBehind, freeTheSlot, queuedBehind } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { attachStamped, FIT, FIT_AND_REPLAY, followed, PLAN_BODY, PLAN_NAME, T09 } from "../fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { ANNOUNCEMENT_PULL, blockedByMerged, FINDINGS, NAMES_PULL, plannedWithFindings } from "../fixtures/plan-and-ci-fixture/planned-with-findings.test.support.ts";
import { blocks, captureStderr, settled, setup } from "../fixtures/run-setup-fixture.test.support.ts";
import type { World } from "../fixtures/run-setup-fixture.types.ts";
import { BATCH, BATCH_PLANNER, PLANNER, put } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { sentBackWords } from "../fixtures/tracker-and-writer-fixture/planning-run.test.support.ts";
import { batchDirectory, herdrName, ticketDirectory } from "../pool.ts";
import type { GivenUrls } from "./blocker-findings-in-plans.types.ts";

/**
 * The addresses a brief's fenced line form holds: the ones the plan must name.
 * @param brief the brief the run was given
 */
const formAddresses = (brief: string): string[] => (/```markdown\n## What the blockers found\n\n([\s\S]*?)\n```/.exec(brief)?.[1] ?? "").matchAll(/^- (\S+): </gm).map((match) => match[1]).toArray();
const OPEN_BLOCKER_PULL = "https://github.com/a11ign/announcement-emulator/pull/4";

test("A11-207: the planning brief lists every blocker and pull request with its state, title and address, and the addresses its line form holds are the ones the plan is checked against", async () => {
  const { world, gh } = blockedByMerged(["NBF-1"]);
  world.blocked.set("NBF-1", [{ ...blocks("A11-165", "completed", { status: "Done", pulls: { [ANNOUNCEMENT_PULL]: "merged", [OPEN_BLOCKER_PULL]: "open" } }), titles: { [OPEN_BLOCKER_PULL]: "feat: next step" } }, blocks("A11-170", "completed", { status: "Done" })]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh });
  await made.pool.refreshTracker();
  await made.pool.tick();
  const directory = ticketDirectory(made.settings, "NBF-1");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  for (const line of ["- A11-165, Done:", `  - merged, "feat: scripted replay", ${ANNOUNCEMENT_PULL}: needs a line.`, `  - open, "feat: next step", ${OPEN_BLOCKER_PULL}: needs no line.`, "- A11-170, Done: no pull request linked: needs no line."]) {
    assert.ok(brief.includes(line), `the brief says ${line}`);
  }
  assert.deepEqual(formAddresses(brief), [ANNOUNCEMENT_PULL], "the form holds the check's own list");
  assert.deepEqual(made.entry("NBF-1").findingsGiven, formAddresses(brief), "which is what the settle step checks");
  const givenPath = join(directory, FINDINGS_GIVEN_FILE);
  assert.deepEqual(JSON.parse(readFileSync(givenPath, "utf8")), [{ key: "NBF-1", planDir: join(directory, "plan"), urls: [ANNOUNCEMENT_PULL] }], "and what the stop hook checks");
});
/**
 * The planner writing its outcome again after the hook's retry, as the refusal tells it to: a file newer than the stale mark the retry left.
 * @param directory the run's folder
 */
function plannerWritesAgain(directory: string): void {
  const later = Date.now() / 1000 + 5;
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  utimesSync(join(directory, "outcome.json"), later, later);
}

test("A11-207: a plan that misses a blocker pull request is sent back once in its own session by the stop hook, and the plan it then writes is attached with no one asked", async () => {
  const { made, world, dir: directory, plan, end } = await plannedWithFindings("");
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2, "the hook refuses the stop before the planner ends");
  assert.ok(refused.say.join("\n").includes(ANNOUNCEMENT_PULL), "naming the pull request it misses");
  assert.equal(made.entry("NBF-1").phase, "running", "nothing has gone to a person");
  writeFileSync(plan, PLAN_BODY.replace("## Paths", () => `${NAMES_PULL}## Paths`));
  plannerWritesAgain(directory);
  assert.equal(stopVerdict(directory).code, 0, "the planner's second plan is allowed");
  await end();
  assert.equal(made.entry("NBF-1").phase, "queued", "and attached");
  assert.equal(made.entry("NBF-1").outcome, undefined, "with no Needs you");
  assert.equal(present(world.files.get("NBF-1"), "the files of ticket NBF-1").size, 1);
});

test("A11-207: a second miss is sent back to the planner by the board (A11-484), naming the pull request and that one automatic retry was made", async () => {
  const { made, world, dir: directory, end } = await plannedWithFindings("");
  assert.equal(stopVerdict(directory).code, 2, "the one retry");
  plannerWritesAgain(directory);
  assert.equal(stopVerdict(directory).code, 0, "the plan still misses it, and the stop is allowed");
  await end();
  assert.equal(made.entry("NBF-1").outcome, undefined, "no Needs-you card");
  const reason = sentBackWords(directory);
  assert.ok(reason.includes(`has no "## What the blockers found" section, though it was given what its blockers' pull requests found (${ANNOUNCEMENT_PULL})`), reason);
  assert.ok(reason.includes(`One automatic retry was made, naming ${ANNOUNCEMENT_PULL}, and the plan still misses ${ANNOUNCEMENT_PULL}`), reason);
  assert.equal(present(world.files.get("NBF-1"), "the files of ticket NBF-1").size, 0, "nothing is attached");
  const other = await plannedWithFindings("## What the blockers found\n\n- https://github.com/a11ign/announcement-emulator/pull/33: not it.\n\n");
  assert.equal(stopVerdict(other.dir).code, 2);
  plannerWritesAgain(other.dir);
  await other.end();
  assert.match(sentBackWords(other.dir), new RegExp(`does not name ${ANNOUNCEMENT_PULL}: .*One automatic retry was made, naming ${ANNOUNCEMENT_PULL},`));
});

test("A11-207: a plan refused with no retry made says nothing of a retry", async () => {
  const { dir: directory, end } = await plannedWithFindings("");
  await end();
  const reason = sentBackWords(directory);
  assert.ok(reason.includes(ANNOUNCEMENT_PULL) && !reason.includes("automatic retry"), reason);
});

test("A11-207: a new planning run of the same ticket gets its own single retry: the mark belongs to the run it was made in", async () => {
  const { made, dir: directory } = await plannedWithFindings("");
  assert.equal(stopVerdict(directory).code, 2);
  assert.ok(existsSync(join(directory, FINDINGS_RETRIED_FILE)));
  made.pool.stop("NBF-1");
  const retried = retry(made.store.get(), "NBF-1", { now: 200 });
  made.store.set(resumeQueue(retried));
  await made.pool.refreshTracker();
  await made.pool.tick();
  assert.equal(made.entry("NBF-1").phase, "running");
  assert.equal(existsSync(join(directory, FINDINGS_RETRIED_FILE)), false, "the new run starts without it");
  const givenPath = join(directory, FINDINGS_GIVEN_FILE);
  assert.deepEqual((JSON.parse(readFileSync(givenPath, "utf8")) as GivenUrls[]).map(({ urls }) => urls), [[ANNOUNCEMENT_PULL]], "and with the list its brief wrote");
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  assert.equal(stopVerdict(directory).code, 2, "so the planner is sent back once again");
});

test("A11-207: a blocker with no pull requests needs no line: its plan with no section is neither sent back nor refused", async () => {
  const { made, world, dir: directory, end } = await plannedWithFindings("", [blocks("A11-165", "completed", { status: "Done" })]);
  const givenPath = join(directory, FINDINGS_GIVEN_FILE);
  assert.deepEqual(JSON.parse(readFileSync(givenPath, "utf8")), [{ key: "NBF-1", planDir: join(directory, "plan"), urls: [] }]);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(brief.includes("- A11-165, Done: no pull request linked: needs no line.") && brief.includes("the plan needs no `## What the blockers found` section"));
  assert.equal(stopVerdict(directory).code, 0, "not sent back");
  assert.equal(existsSync(join(directory, FINDINGS_RETRIED_FILE)), false);
  await end();
  assert.equal(made.entry("NBF-1").phase, "queued", "and not refused by the board either");
  assert.equal(present(world.files.get("NBF-1"), "the files of ticket NBF-1").size, 1);
});

test("A11-207: a batch's run writes one list entry per ticket with its own plan folder, is sent back for the ticket that missed, and the board sends the run back to its planner naming it (A11-484)", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  for (const key of ["NBF-1", "NBF-2"]) world.blocked.set(key, [blocks("A11-165", "completed", { status: "Done", pulls: { [ANNOUNCEMENT_PULL]: "merged" } })]);
  const host = createFakeCodeHost();
  host.seedPull("a11ign/announcement-emulator", 3, { state: "merged", findings: FINDINGS });
  const made = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: BATCH_PLANNER, source: world.tracker, planFirst: ["NBF-1", "NBF-2"], batch: true, gh: { run: () => "", calls: [], codeHost: host, host } as World });
  await made.pool.refreshTracker();
  await made.pool.tick();
  const run = batchDirectory(made.settings, BATCH);
  const plan = join(run, "plan");
  const givenPath = join(run, FINDINGS_GIVEN_FILE);
  assert.deepEqual(JSON.parse(readFileSync(givenPath, "utf8")), [
    { key: "NBF-1", planDir: join(plan, "NBF-1"), urls: [ANNOUNCEMENT_PULL] }, { key: "NBF-2", planDir: join(plan, "NBF-2"), urls: [ANNOUNCEMENT_PULL] }]);
  assert.ok(readFileSync(join(run, "brief.md"), "utf8").includes("### Its blockers and what they found"));
  put(join(plan, "NBF-1", PLAN_NAME("NBF-1")), PLAN_BODY.replace("## Paths", () => `${NAMES_PULL}## Paths`));
  put(join(plan, "NBF-2", PLAN_NAME("NBF-2")), PLAN_BODY);
  writeFileSync(join(run, "outcome.json"), JSON.stringify({ kind: "planned" }));
  const refused = stopVerdict(run);
  assert.equal(refused.code, 2);
  assert.ok(refused.say.join("\n").includes("NBF-2") && !refused.say.join("\n").includes("NBF-1 "), "only the ticket that missed is named");
  plannerWritesAgain(run);
  assert.equal(stopVerdict(run).code, 0, "the second stop is allowed whatever the plan says");
  made.status.set(herdrName(BATCH), "idle");
  await made.pool.tick();
  await settled();
  assert.deepEqual([made.entry("NBF-1").outcome, made.entry("NBF-2").outcome], [undefined, undefined], "no Needs-you card");
  const words = sentBackWords(run);
  assert.match(words, new RegExp(`One automatic retry was made, naming ${ANNOUNCEMENT_PULL}, and the plan still misses ${ANNOUNCEMENT_PULL}`));
  assert.ok(!words.includes("NBF-1"), "only the ticket that missed is sent back");
  assert.deepEqual([present(world.files.get("NBF-1"), "the files of ticket NBF-1").size, present(world.files.get("NBF-2"), "the files of ticket NBF-2").size], [0, 0], "no plan of the run is attached until the planner writes planned again (A11-288)");
});

test("a dependent planned before its blocker merged is re-planned with the findings, and its run says learns from the blocker", async () => {
  const world = followed(["NBF-1"]);
  world.blocked.set("NBF-1", [blocks("A11-165", "completed", { status: "Done", pulls: { [ANNOUNCEMENT_PULL]: "open" } })]);
  const host = createFakeCodeHost();
  const gh = { run: () => "", calls: [], codeHost: host, host } as World;
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh });
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  assert.equal(made.entry("NBF-1").phase, "queued");
  assert.equal(made.entry("NBF-1").learned, undefined);
  host.seedPull("a11ign/announcement-emulator", 3, { state: "merged", findings: FINDINGS });
  world.blocked.set("NBF-1", [blocks("A11-165", "completed", { status: "Done", pulls: { [ANNOUNCEMENT_PULL]: "merged" } })]);
  await made.pool.refreshTracker();
  assert.equal(learnsLine(made.entry("NBF-1")), "learns from A11-165 (#3 merged)");
  assert.equal(made.entry("NBF-1").ticketChange, undefined, "the description did not change");
  made.fakeHerdr.calls.length = 0;
  made.store.set(resumeQueue(made.store.get()));
  await made.pool.tick();
  await settled();
  assert.deepEqual(world.detached.map(({ key }) => key), ["NBF-1"], "the plan written before the merge is detached");
  assert.deepEqual([made.entry("NBF-1").phase, made.entry("NBF-1").plan !== undefined], ["running", true]);
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(brief.includes("## This is a re-plan") && brief.includes("A pull request of a blocker merged after that plan was written") && brief.includes("## Its blockers and what they found"));
  assert.equal(brief.includes("These lines differ"), false, "no description change is claimed");
});

test("a plan stamped and attached by another instance, that names the pull request a blocker merged, is not re-planned for it, and its worker's brief names the findings file", async () => {
  const { world, gh } = blockedByMerged(["NBF-2"]);
  world.text.set("NBF-1", { description: FIT, updatedAt: T09 });
  world.files.set("NBF-1", new Map());
  const section = `## What the blockers found\n\n- ${ANNOUNCEMENT_PULL}: cookie dialogs drop pages, so the replay clears them first.\n\n`;
  present(world.files.get("NBF-2"), "the files of ticket NBF-2").set(PLAN_NAME("NBF-2"), stampedPlan(PLAN_BODY.replace("## Paths", () => `${section}## Paths`), { updatedAt: T09, hash: descriptionHash(FIT), files: [PLAN_NAME("NBF-2")], description: FIT }));
  const made = await queuedBehind(world, { gh });
  assert.deepEqual(made.entry("NBF-2").plannedAgainst?.named, [ANNOUNCEMENT_PULL], "the stamp is read with the pull requests the plan's section names");
  await made.pool.refreshTracker();
  assert.equal(learnsLine(made.entry("NBF-2")), "learns from A11-165 (#3 merged)");
  await freeTheSlot(made);
  assert.deepEqual([made.entry("NBF-2").phase, made.entry("NBF-2").plan], ["running", undefined], "the plan already says how each finding applies");
  assert.deepEqual(world.detached, []);
  const brief = readFileSync(join(ticketDirectory(made.settings, "NBF-2"), "brief.md"), "utf8");
  assert.ok(brief.includes(`What their merged pull requests found is saved in these files.`) && brief.includes("A11-165-a11ign-announcement-emulator-3.md"));
});

test("a re-plan that cannot detach the stale plan ends the run crashed, saying so, and leaves the plan attached", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  attachStamped(world, "NBF-2", { description: FIT });
  const failing: TicketSource = { ...world.tracker, detachPlan: async () => { throw new Error("Linear answered 500"); } };
  const made = await queuedBehind(world, { source: failing });
  world.edit("NBF-2", FIT_AND_REPLAY);
  await freeTheSlot(made);
  const outcome = made.entry("NBF-2").outcome;
  assert.deepEqual([made.entry("NBF-2").phase, outcome?.kind], ["finished", "crashed"]);
  assert.equal(outcome?.kind === "crashed" ? outcome.reason : "", "its stale plan could not be written again: Linear answered 500");
  assert.ok(present(world.files.get("NBF-2"), "the files of ticket NBF-2").has(PLAN_NAME("NBF-2")), "the plan is still attached");
});

test("a re-plan that fails because the network did has the transient retry, and one the tracker refused has its one retry", async () => {
  const retryAfter = async (failure: Error) => {
    const world = followed(["NBF-1", "NBF-2"]);
    attachStamped(world, "NBF-2", { description: FIT });
    const made = await queuedBehind(world, { source: { ...world.tracker, detachPlan: async () => { throw failure; } } });
    world.edit("NBF-2", FIT_AND_REPLAY);
    await freeTheSlot(made);
    const { count, fallback } = made.entry("NBF-2").crashRetry ?? {};
    return { count, fallback };
  };
  assert.deepEqual(await retryAfter(new TypeError("fetch failed")), { count: 1, fallback: undefined });
  assert.deepEqual(await retryAfter(new Error("no such plan")), { count: 0, fallback: true });
});

test("a run an update stopped while it worked is not planned again for a change its worker was told of, and a live worker that is waiting on a dialog is not prompted", async () => {
  const { made } = await editedBehind();
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-2" ? { ...storeEntry, stoppedForUpdate: { at: 5, target: "v0.280.0" } } : storeEntry)) });
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-2").ticketChange, undefined, "no stale mark");
  await freeTheSlot(made);
  assert.equal(made.entry("NBF-2").plan, undefined, "it resumes on the plan it has");
  made.store.set({ ...made.store.get(), entries: made.store.get().entries.map((storeEntry) => (storeEntry.ticket.key === "NBF-2" ? { ...storeEntry, waiting: true } : storeEntry)) });
  made.fakeHerdr.calls.length = 0;
  await made.pool.refreshTracker();
  assert.equal(made.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("prompt")), false, "a worker waiting on a dialog is not typed into");
});

test("a re-plan detaches the file that carries the stamp last, so an attempt cut off part way leaves the stamp", async () => {
  const { world, made } = await editedBehind();
  await freeTheSlot(made);
  assert.deepEqual(world.detached[0].titles, ["NBF-2-adr-0001-zoom.md", PLAN_NAME("NBF-2")]);
});

test("what a blocker's pull request found is read once for the dependents that wait on it, and a read that throws is said and does not fail the refresh", async () => {
  const { world, gh } = blockedByMerged(["NBF-1", "NBF-2"]);
  const made = setup({ max: 1, keys: ["NBF-1", "NBF-2"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1", "NBF-2"], gh });
  await made.pool.refreshTracker();
  assert.equal(gh.host.calls.filter((call) => call === `readMergedFindings ${ANNOUNCEMENT_PULL}`).length, 1, "one read for both");
  assert.deepEqual([made.entry("NBF-1").learned?.[ANNOUNCEMENT_PULL]?.number, made.entry("NBF-2").learned?.[ANNOUNCEMENT_PULL]?.number], [3, 3]);
  const failing = blockedByMerged(["NBF-1"]);
  failing.gh.codeHost.readMergedFindings = async () => { throw new Error("gh exploded"); };
  const other = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: failing.world.tracker, planFirst: ["NBF-1"], gh: failing.gh });
  const written = await captureStderr(() => other.pool.refreshTracker());
  assert.ok(written.some((line) => line.includes("what A11-165's pull request found could not be read: gh exploded")));
  assert.equal(other.entry("NBF-1").learned, undefined);
});
