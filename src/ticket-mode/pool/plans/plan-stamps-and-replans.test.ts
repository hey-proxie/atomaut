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
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../../lib/present.ts";
import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import { reasonOf } from "../../board-view/run-reason.ts";
import { learnsFrom, learnsLine } from "../../board-view/run-view/ticket-change.ts";
import { withBoardRecord } from "../../decisions/board-records.ts";
import { parsePaths } from "../../plan-claims/overlap.ts";
import { parseStamp, stampedPlan } from "../../plan-claims/plan-stamp.ts";
import { approve, pauseQueue, resumeQueue } from "../../queue/queue-transitions.ts";
import { ticketDirectory as ticketDirectoryFor } from "../../ticket-source/ticket-paths.ts";
import { descriptionHash, ticketReadOf } from "../../ticket-source/ticket-read.ts";
import { eachCaseAsync } from "../fixtures/each-case.test.support.ts";
import { clock, editedBehind, freeTheSlot, queuedBehind } from "../fixtures/plan-and-ci-fixture.test.support.ts";
import { attachStamped, FIT, FIT_AND_REPLAY, followed, PLAN_BODY, PLAN_NAME, T09, T11 } from "../fixtures/plan-and-ci-fixture/followed-tracker.test.support.ts";
import { ANNOUNCEMENT_PULL, blockedByMerged, NAMES_PULL, plannedWithFindings } from "../fixtures/plan-and-ci-fixture/planned-with-findings.test.support.ts";
import { blocks, captureStderr, settled, setup, startedRun } from "../fixtures/run-setup-fixture.test.support.ts";
import { PLANNER } from "../fixtures/run-setup-fixture/planner-settings.test.support.ts";
import { approvedPr } from "../fixtures/run-setup-fixture/pull-urls.test.support.ts";
import { endWith } from "../fixtures/tracker-and-writer-fixture.test.support.ts";
import { sentBackWords } from "../fixtures/tracker-and-writer-fixture/planning-run.test.support.ts";
import { herdrName, ticketDirectory } from "../pool.ts";

/**
 * Plans a run over the blocker findings given, and ends it.
 * @param section the section of blocker findings the plan carries
 */
const planWith = async (section: string) => {
  const planned = await plannedWithFindings(section);
  await planned.end();
  return planned;
};

test("the planning brief carries the ticket as the tracker has it at start, with its updatedAt", async () => {
  const world = followed(["NBF-1"]);
  world.edit("NBF-1", FIT_AND_REPLAY, T11);
  const { dir: directory } = await startedRun({ tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], now: () => Date.UTC(2026, 9, 21, 12, 0, 0) });
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(brief.includes(`Read from the tracker at 2026-10-21T12:00:00.000Z; the ticket was last updated ${T11}.\n\n${FIT_AND_REPLAY}`), "the text the tracker has now, not the empty one the ticket was queued with");
});

test("the worker brief carries the ticket text as read at start, with its updatedAt, and the run is recorded as briefed against it", async () => {
  const world = followed(["NBF-1"]);
  world.edit("NBF-1", FIT_AND_REPLAY, T11);
  const { dir: directory, entry } = await startedRun({ tickets: {}, source: world.tracker, now: () => Date.UTC(2026, 9, 21, 12, 0, 0) });
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(brief.includes(`Read from the tracker at 2026-10-21T12:00:00.000Z; the ticket was last updated ${T11}.\n\n${FIT_AND_REPLAY}`));
  assert.ok(brief.includes(`Worked against the ticket as updated ${T11}`));
  assert.deepEqual(entry("NBF-1").briefedAgainst, ticketReadOf({ description: FIT_AND_REPLAY, updatedAt: T11 }, Date.UTC(2026, 9, 21, 12, 0, 0)));
});

test("an attached plan is stamped with the updatedAt and description hash its planning run was briefed with, before its Paths, and its other files are attached as they were written", async () => {
  const world = followed(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"] });
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  world.edit("NBF-1", FIT_AND_REPLAY);
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  writeFileSync(join(directory, "plan", "NBF-1-adr-0001-zoom.md"), "# ADR\n");
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  const plan = present(present(world.files.get("NBF-1"), "the files attached to NBF-1").get(PLAN_NAME("NBF-1")), "the plan file named for NBF-1");
  const stamp = present(parseStamp(plan), "the stamp read from the attached plan");
  assert.deepEqual([stamp.updatedAt, stamp.hash, stamp.description, stamp.files], [T09, descriptionHash(FIT), FIT, [PLAN_NAME("NBF-1"), "NBF-1-adr-0001-zoom.md"]]);
  assert.ok(plan.indexOf("## Planned against") > plan.indexOf("## Approach") && plan.indexOf("## Planned against") < plan.indexOf("## Paths"));
  assert.deepEqual(parsePaths(plan), ["nbl-ui-netbox:src/a.ts"], "the stamp changes no path");
  assert.equal(present(world.files.get("NBF-1"), "the files attached to NBF-1").get("NBF-1-adr-0001-zoom.md"), "# ADR\n");
  assert.equal(made.entry("NBF-1").plannedAgainst?.hash, descriptionHash(FIT), "the run keeps the stamp it wrote");
  assert.deepEqual(made.entry("NBF-1").plannedWith, { model: "opus", effort: "max" }, "and the choice it was planned with");
});

test("a ticket edited after planning is re-planned before its worker starts, and the run says ticket changed since plan, re-planning first", async () => {
  const world = followed(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], now: () => Date.UTC(2026, 9, 21, 12, 0, 0) });
  const { pool, store, entry, settings, fakeHerdr } = made;
  await pool.tick();
  store.set(pauseQueue(store.get()));
  const directory = ticketDirectory(settings, "NBF-1");
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  assert.equal(entry("NBF-1").phase, "queued");
  assert.equal(entry("NBF-1").ticketChange, undefined, "the ticket has not changed since its plan");
  world.edit("NBF-1", FIT_AND_REPLAY);
  await pool.refreshTracker();
  assert.deepEqual(world.asked.at(-1), ["NBF-1"], "the queued ticket's text is asked for in one call");
  assert.deepEqual(entry("NBF-1").ticketChange, { at: Date.UTC(2026, 9, 21, 12, 0, 0), from: FIT, to: FIT_AND_REPLAY });
  assert.equal(reasonOf(entry("NBF-1")).line, "ticket changed since plan, re-planning first");
  assert.equal(entry("NBF-1").phase, "queued");
  assert.deepEqual(world.detached, [], "nothing is detached until the re-plan starts");
  fakeHerdr.calls.length = 0;
  store.set(resumeQueue(store.get()));
  await pool.tick();
  await settled();
  assert.equal(entry("NBF-1").phase, "running");
  assert.deepEqual(entry("NBF-1").plan, { model: "opus", effort: "max" }, "a planning run, on the model it was first planned with");
  const start = present(fakeHerdr.calls.find((commandArguments) => commandArguments.includes("start")), "the herdr call starting the re-plan run");
  assert.deepEqual([start[start.indexOf("--model") + 1], start[start.indexOf("--effort") + 1]], ["opus", "max"]);
  assert.equal(reasonOf(entry("NBF-1")).line, "planning (ticket changed)");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.match(brief, /^# Plan NBF-1: NBF-1\n/);
  assert.ok(brief.includes("## This is a re-plan") && brief.includes("- Done-when: it fits.\n+ Done-when: it fits, and it replays."), "the planner is shown what changed");
  assert.ok(brief.includes(`the ticket was last updated ${T11}.\n\n${FIT_AND_REPLAY}`), "and the latest text");
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  await endWith(made, { dir: directory, name: herdrName("NBF-1"), outcome: { kind: "planned" } });
  await settled();
  const attachedFiles = present(world.files.get("NBF-1"), "the files attached to NBF-1");
  const planFile = present(attachedFiles.get(PLAN_NAME("NBF-1")), "the plan file named for NBF-1");
  const stamp = present(parseStamp(planFile), "the stamp read from the NBF-1 plan");
  assert.deepEqual([stamp.hash, stamp.updatedAt], [descriptionHash(FIT_AND_REPLAY), T11]);
  assert.deepEqual([entry("NBF-1").phase, entry("NBF-1").plan, entry("NBF-1").ticketChange], ["running", undefined, undefined], "the worker runs on the new plan, the mark gone");
  assert.ok(readFileSync(join(directory, "brief.md"), "utf8").includes(FIT_AND_REPLAY), "and is briefed with the new text");
});

test("a re-plan detaches the stale plan and the files its stamp lists, and no other, and gives the planner a copy and the diff", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  attachStamped(world, "NBF-2", { description: FIT, extra: { "notes.md": "a person's own file" } });
  const made = await queuedBehind(world);
  assert.equal(made.entry("NBF-2").plannedAgainst?.hash, descriptionHash(FIT), "the stamp is read from the plan files with their paths");
  world.edit("NBF-2", FIT_AND_REPLAY);
  await made.pool.refreshTracker();
  assert.equal(reasonOf(made.entry("NBF-2")).line, "ticket changed since plan, re-planning first");
  await freeTheSlot(made);
  assert.deepEqual(world.detached, [{ key: "NBF-2", titles: ["NBF-2-adr-0001-zoom.md", PLAN_NAME("NBF-2")] }], "the two files its stamp lists, the stamped plan last");
  assert.deepEqual(present(world.files.get("NBF-2"), "the files attached to NBF-2").keys().toArray(), ["notes.md"], "a person's own attachment is left alone");
  const directory = ticketDirectory(made.settings, "NBF-2");
  const previousPlanPath = join(directory, "previous-plan", PLAN_NAME("NBF-2"));
  assert.equal(readFileSync(previousPlanPath, "utf8"), stampedPlan(PLAN_BODY, { updatedAt: T09, hash: descriptionHash(FIT), files: [PLAN_NAME("NBF-2"), "NBF-2-adr-0001-zoom.md"], description: FIT }), "the planner is given a copy");
  assert.equal(readFileSync(join(directory, "previous-plan", "NBF-2-adr-0001-zoom.md"), "utf8"), "# ADR\n");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(brief.includes(`- \`${previousPlanPath}\``) && brief.includes("+ Done-when: it fits, and it replays."));
  assert.equal(made.entry("NBF-2").plan !== undefined && made.entry("NBF-2").phase === "running", true);
});

test("HEY-406: a re-plan's brief leaves the board's own entry out of the lines that differ", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  attachStamped(world, "NBF-2", { description: FIT });
  const made = await queuedBehind(world);
  made.store.set(withBoardRecord(made.store.get(), "NBF-2", "Arm it."));
  world.edit("NBF-2", `${FIT_AND_REPLAY}\n\n## Decisions (the chairman, 2026-12-25)\n\n* **Decision:** Arm it.\n`);
  await made.pool.refreshTracker();
  await freeTheSlot(made);
  const brief = readFileSync(join(ticketDirectoryFor(made.settings, "NBF-2"), "brief.md"), "utf8");
  const [, differ] = present(/These lines differ:\n\n```diff\n([\s\S]*?)\n```/.exec(brief), "the diff of differing lines in the brief");
  assert.match(differ, /\+ Done-when: it fits, and it replays\./);
  assert.doesNotMatch(differ, /Arm it/);
});

test("an unstamped plan is never marked stale or re-planned: nothing records the text it was written against", async () => {
  const world = followed(["NBF-1", "NBF-2"]);
  present(world.files.get("NBF-2"), "the files attached to NBF-2").set(PLAN_NAME("NBF-2"), PLAN_BODY);
  const made = await queuedBehind(world);
  assert.equal(made.entry("NBF-2").plannedAgainst, undefined);
  world.edit("NBF-2", FIT_AND_REPLAY);
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-2").ticketChange, undefined);
  await freeTheSlot(made);
  assert.deepEqual([made.entry("NBF-2").phase, made.entry("NBF-2").plan], ["running", undefined], "worked from the plan it has, on the new text");
  assert.deepEqual(world.detached, []);
  const nbf2BriefPath = join(ticketDirectory(made.settings, "NBF-2"), "brief.md");
  assert.ok(readFileSync(nbf2BriefPath, "utf8").includes(FIT_AND_REPLAY));
});

test("the mark of a stale plan goes when the ticket holds the text the plan was written against again, and a tracker that cannot give texts or detach a plan marks nothing", async () => {
  const { world, made } = await editedBehind();
  await made.pool.refreshTracker();
  assert.notEqual(made.entry("NBF-2").ticketChange, undefined);
  world.edit("NBF-2", `${FIT_AND_REPLAY}\nAnd it is quick.`);
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-2").ticketChange?.to, `${FIT_AND_REPLAY}\nAnd it is quick.`, "a second edit moves the mark on, so What changed shows the ticket as it is now");
  assert.equal(made.entry("NBF-2").ticketChange?.from, FIT);
  world.edit("NBF-2", `${FIT}\n\n`, T11);
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-2").ticketChange, undefined, "a trailing newline is the same text");
  const plain = followed(["NBF-1", "NBF-2"]);
  attachStamped(plain, "NBF-2", { description: FIT });
  await eachCaseAsync(([{ ...plain.tracker, texts: undefined }, { ...plain.tracker, detachPlan: undefined }] as TicketSource[]), async (tracker) => {
    const other = await queuedBehind(plain, { source: tracker });
    plain.edit("NBF-2", FIT_AND_REPLAY);
    await other.pool.refreshTracker();
    assert.equal(other.entry("NBF-2").ticketChange, undefined, "a plan that cannot be written again is kept");
    plain.edit("NBF-2", FIT);
  });
});

test("a description change while a worker runs is prompted to it, and its next round's brief carries the new text", async () => {
  const world = followed(["NBF-1"]);
  const { pool, fakeHerdr, entry, status, settings, root, store } = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker, now: () => Date.UTC(2026, 9, 21, 14, 5, 0) });
  await pool.tick();
  const directory = ticketDirectory(settings, "NBF-1");
  fakeHerdr.calls.length = 0;
  await pool.refreshTracker();
  assert.equal(fakeHerdr.calls.some((commandArguments) => commandArguments.includes("prompt")), false, "an unchanged ticket sends nothing");
  world.edit("NBF-1", FIT_AND_REPLAY);
  await pool.refreshTracker();
  const prompts = fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("prompt"));
  assert.equal(prompts.length, 1);
  assert.deepEqual(prompts[0].slice(0, 5), ["--session", "tickets", "agent", "prompt", "w1:p1"]);
  assert.ok(prompts[0][5].includes(join(directory, "ticket-changed-1.md")), "the message names the file");
  const file = readFileSync(join(directory, "ticket-changed-1.md"), "utf8");
  assert.ok(file.includes("- Done-when: it fits.\n+ Done-when: it fits, and it replays.") && file.includes(`last updated ${T11}`) && file.includes(`## The description now\n\n${FIT_AND_REPLAY}`));
  assert.deepEqual(entry("NBF-1").ticketChanges, [{ at: Date.UTC(2026, 9, 21, 14, 5, 0), from: FIT, to: FIT_AND_REPLAY }]);
  assert.equal(reasonOf(entry("NBF-1")).line, `ticket changed: sent to the worker at ${clock(Date.UTC(2026, 9, 21, 14, 5, 0))}`);
  await pool.refreshTracker();
  assert.equal(fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("prompt")).length, 1, "the same change is sent once");
  status.set(herdrName("NBF-1"), "idle");
  mkdirSync(join(root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
  await pool.tick();
  status.delete(herdrName("NBF-1"));
  world.edit("NBF-1", `${FIT_AND_REPLAY}\nAnd it is quick.`, "2026-10-21T15:00:00.000Z");
  store.set(approve(store.get(), "NBF-1", 200));
  await pool.tick();
  const round = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(round.includes(`the ticket was last updated 2026-10-21T15:00:00.000Z.\n\n> ${FIT_AND_REPLAY.replaceAll('\n', '\n> ').replaceAll('\n> \n', "\n>\n")}\n> And it is quick.`), "the round carries the latest text, with its updatedAt");
  assert.ok(round.includes("### The ticket changed since your last round") && round.includes("+ And it is quick."), "and what changed since the text the last round was sent");
});

test("a change that herdr refuses to deliver is said, not recorded, and sent again on the next look", async () => {
  const world = followed(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker });
  await made.pool.tick();
  world.edit("NBF-1", FIT_AND_REPLAY);
  made.fakeHerdr.refused.add("prompt");
  const written = await captureStderr(() => made.pool.refreshTracker());
  assert.ok(written.some((line) => line.includes("NBF-1 could not be told its ticket changed")));
  assert.equal(made.entry("NBF-1").ticketChanges, undefined);
  made.fakeHerdr.refused.delete("prompt");
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-1").ticketChanges?.length, 1);
});

test("a planning run is not prompted when its ticket changes: its plan is stamped with the text it started on, and the next start plans it again", async () => {
  const world = followed(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"] });
  await made.pool.tick();
  made.fakeHerdr.calls.length = 0;
  world.edit("NBF-1", FIT_AND_REPLAY);
  await made.pool.refreshTracker();
  assert.equal(made.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("prompt")), false);
  assert.equal(made.entry("NBF-1").ticketChanges, undefined);
});

test("HEY-666: a description change is neither sent to a worker that has written its result, nor counted as given when the result comes while it is sent", async () => {
  for (const writtenAt of ["before", "during"] as const) await assertNotGiven(writtenAt);
});

/** A worker whose result is written `writtenAt` the sending of its ticket's change: it is sent one line at most, and the change is not recorded as given. */
async function assertNotGiven(writtenAt: "before" | "during"): Promise<void> {
  const world = followed(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: {}, source: world.tracker });
  await made.pool.tick();
  const outcome = join(ticketDirectory(made.settings, "NBF-1"), "outcome.json");
  const write = (): void => writeFileSync(outcome, JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
  const prompts = () => made.fakeHerdr.calls.filter((commandArguments) => commandArguments.includes("prompt"));
  made.fakeHerdr.calls.length = 0;
  if (writtenAt === "before") write();
  else made.fakeHerdr.calls.push = (...calls) => {
    if (calls.some((commandArguments) => commandArguments.includes("prompt"))) write();
    return Array.prototype.push.apply(made.fakeHerdr.calls, calls);
  };
  world.edit("NBF-1", FIT_AND_REPLAY);
  await made.pool.refreshTracker();
  assert.equal(prompts().length, writtenAt === "before" ? 0 : 1, writtenAt);
  assert.equal(made.entry("NBF-1").ticketChanges, undefined, writtenAt);
  assert.equal(made.entry("NBF-1").briefedAgainst?.description, FIT, writtenAt);
}

test("HEY-666: a Decision added after the planner wrote its result is not typed to it, and its plan is left stale", async () => {
  const world = followed(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"] });
  await made.pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await made.pool.tick();
  made.store.set(pauseQueue(made.store.get()));
  const directory = ticketDirectory(made.settings, "NBF-1");
  writeFileSync(join(directory, "plan", PLAN_NAME("NBF-1")), PLAN_BODY);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "planned" }));
  made.fakeHerdr.calls.length = 0;
  world.edit("NBF-1", `${FIT}\n\n## Decisions (the chairman, 2026-10-24)\n\n* **Decision:** No new capture.\n`);
  await made.pool.refreshTracker();
  await made.pool.tick();
  await settled();
  assert.equal(made.fakeHerdr.calls.some((commandArguments) => commandArguments.includes("prompt")), false);
  made.status.set(herdrName("NBF-1"), "idle");
  await made.pool.tick();
  await settled();
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-1").plannedAgainst?.hash, descriptionHash(FIT));
  assert.equal(reasonOf(made.entry("NBF-1")).line, "ticket changed since plan, re-planning first");
});

test("a blocker's merged findings appear in the dependent's planning brief, and its queued run says what it learns from", async () => {
  const { world, gh } = blockedByMerged(["NBF-1"]);
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh });
  await made.pool.refreshTracker();
  assert.equal(learnsLine(made.entry("NBF-1")), "learns from A11-165 (#3 merged)");
  assert.deepEqual(learnsFrom(made.entry("NBF-1")).map(({ url }) => url), [ANNOUNCEMENT_PULL], "linked to the pull request");
  const file = join(ticketDirectory(made.settings, "NBF-1"), "blockers", "A11-165-a11ign-announcement-emulator-3.md");
  assert.deepEqual(made.entry("NBF-1").learned, { [ANNOUNCEMENT_PULL]: { key: "A11-165", number: 3, title: "feat: scripted replay", file } });
  await made.pool.refreshTracker();
  assert.equal(gh.host.calls.filter((call) => call === `readMergedFindings ${ANNOUNCEMENT_PULL}`).length, 1, "read once");
  await made.pool.tick();
  const directory = ticketDirectory(made.settings, "NBF-1");
  const brief = readFileSync(join(directory, "brief.md"), "utf8");
  assert.ok(brief.includes(`## Its blockers and what they found`) && brief.includes(`  - merged, "feat: scripted replay", ${ANNOUNCEMENT_PULL}: needs a line. What it found is in \`${file}\`.`));
  assert.ok(brief.includes("`## What the blockers found` section, before `## Paths`"));
  const saved = readFileSync(file, "utf8");
  for (const part of ["feat: scripted replay (#3)", ANNOUNCEMENT_PULL, "Cookie dialogs drop pages.", "### `docs/announcement-emulator-spike.md`: Scripted replay", "Handle the cookie dialog before the replay."]) {
    assert.ok(saved.includes(part), `the findings file holds ${part}`);
  }
  assert.deepEqual(made.entry("NBF-1").findingsGiven, [ANNOUNCEMENT_PULL]);
});

test("a blocker pull request that is not merged, or that the host cannot read, gives nothing, and is asked again when it merges", async () => {
  const { world, gh } = blockedByMerged(["NBF-1"], { [ANNOUNCEMENT_PULL]: "open", "https://github.com/a11ign/x/pull/9": "merged" });
  const made = setup({ max: 1, keys: ["NBF-1"], tickets: PLANNER, source: world.tracker, planFirst: ["NBF-1"], gh });
  await made.pool.refreshTracker();
  assert.equal(made.entry("NBF-1").learned, undefined, "an open pull request is not learned from, and an unreadable merged one is asked again");
  world.blocked.set("NBF-1", [blocks("A11-165", "completed", { status: "Done", pulls: { [ANNOUNCEMENT_PULL]: "merged", "https://github.com/a11ign/x/pull/9": "merged" } })]);
  await made.pool.refreshTracker();
  assert.deepEqual(Object.keys(made.entry("NBF-1").learned ?? {}), [ANNOUNCEMENT_PULL]);
});

test("a plan given blocker findings without a What the blockers found section naming each is refused, and one that names each is attached", async () => {
  const without = await planWith("");
  assert.equal(without.made.entry("NBF-1").outcome, undefined, "sent back to its planner, not to a person (A11-484)");
  assert.match(sentBackWords(without.dir), /has no "## What the blockers found" section.*pull\/3/);
  assert.equal(present(without.world.files.get("NBF-1"), "the files attached to NBF-1 after the refusal").size, 0, "nothing is attached");
  const other = await planWith("## What the blockers found\n\n- https://github.com/a11ign/announcement-emulator/pull/33: not it.\n\n");
  assert.match(sentBackWords(other.dir), /does not name https:\/\/github\.com\/a11ign\/announcement-emulator\/pull\/3:/, "pull/33 is not pull/3");
  const named = await planWith(NAMES_PULL);
  assert.equal(named.made.entry("NBF-1").phase, "queued");
  assert.deepEqual(named.made.entry("NBF-1").plannedAgainst?.named, [ANNOUNCEMENT_PULL], "the stamp records the pull requests the plan names");
});
