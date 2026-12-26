// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr, the tracker and the clock are all injected fakes; nothing is spawned
/**
 * HEY-253: a planner's round (round cap, stand-off) does not brief the worker (HEY-195), so the plan it amends is checked and stamped against the text its own agent read, not the one the worker was last briefed with. Built on
 * `pool-standoff-fixture.ts`: a finished run NBF-1 whose worker was briefed with `BEFORE`, over a tracker whose ticket a test then changes.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CAP_DECISION_FILE } from "../../round-limits/cap-files.ts";
import { DECISIONS_CHANGED } from "../../decisions/decisions-change.ts";
import { herdrName } from "../pool-herdr.ts";
import { clock, MINUTE, PLANNER, settled, standoffRun, trackerWith } from "../standoff/pool-standoff-fixture.ts";
import { capPlannerRound } from "../../queue/queue-cap.ts";
import { isPlannersRound, planReadOf } from "../../queue/queue-decisions.ts";
import { talkRound, type Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { standoffRound } from "../../queue/queue-standoff.ts";
import { STANDOFF_DECISION_FILE } from "../../round-limits/standoff-files.ts";
import { descriptionHash, ticketReadOf } from "../../ticket-source/ticket-read.ts";
import { ticketDirectory } from "../../ticket-source/ticket-paths.ts";
import type { PlannerRoundKind } from "./pool-planner-round-plan.types.ts";

const MOVED_LINE = "A real release is installed.";
const BEFORE = `Rework the merge flow.\n\n## Done-when\n\n### Before merge\n\n* it merges\n* ${MOVED_LINE}\n\n### After merge\n\n* None.\n`;
const NEW_LINE = "- Private repositories get a merge bot, not a ruleset.";
const AFTER = `${BEFORE}\n## Decisions (the chairman, 2026-10-26)\n\n${NEW_LINE}\n`;
const LATER = `${AFTER}- A later line.\n`;
const OLD_PLAN = "# Plan\n\n## Key decisions\n\n- A ruleset.\n";
const UNANSWERED = "# Plan\n\n## Key decisions\n\n- A merge bot.\n";
const ANSWERED = `${UNANSWERED}\n## Ticket decisions\n\n- Follows: "${NEW_LINE.slice(2)}" in Key decisions.\n`;
const MOVING = `${ANSWERED}\n## Moved to After merge\n\n- \`\`${MOVED_LINE}\`\` — release — Chairman session\n`;
const PLAN_NAME = "NBF-1-0001-plan-first.md";

/** A finished run NBF-1 briefed with `BEFORE`, whose ticket `change` edits, and the planner's round of `kind` that `startRound` prepares. */
async function briefedRun(kind: PlannerRoundKind) {
  const tracker = trackerWith(BEFORE);
  const attached: string[] = [];
  const attachPlan = tracker.attachPlan!.bind(tracker);
  tracker.attachPlan = async (key, files, state) => { attached.push(key); return attachPlan(key, files, state); };
  const run = await standoffRun({ tickets: PLANNER, tracker, plan: OLD_PLAN, descriptions: { "NBF-1": BEFORE } });
  const { store } = run.fixture;
  const directory = ticketDirectory(run.fixture.settings, "NBF-1");
  const setEntry = (over: Partial<Entry>): void => store.set({ ...store.get(), entries: [{ ...run.entry(), ...over }] });
  setEntry({ briefedAgainst: ticketReadOf({ description: BEFORE }, 0) });

  const change = async (description: string): Promise<void> => { await tracker.updateTicketText!("NBF-1", { description }); };
  const tick = async (): Promise<void> => { clock.ms += MINUTE; await run.pool.tick(); await settled(); };
  const startRound = async (): Promise<void> => {
    if (kind === "cap") store.set(capPlannerRound(store.get(), run.entry(), { feedback: "the reviewer asks again", now: clock.ms }));
    else {
      setEntry({ standoff: { url: run.url, head: "h1", review: "blocked", reasons: "blocked", reply: "no", decisions: null, stage: "open" } });
      store.set(standoffRound(store.get(), "NBF-1", { stage: "planner", feedback: "the re-reviewer is not convinced", now: clock.ms }));
    }
    await tick();
    assert.equal(run.entry().phase, "running", "the planner's round is prepared and started");
  };
  const amend = async (plan: string): Promise<void> => {
    clock.ms = Date.now() + MINUTE;
    const [file, decision] = kind === "cap" ? [CAP_DECISION_FILE, "round"] : [STANDOFF_DECISION_FILE, "amended"];
    writeFileSync(join(directory, file), JSON.stringify({ decision, reason: "The plan is amended." }));
    writeFileSync(join(directory, "plan", PLAN_NAME), plan);
    writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
    run.fixture.status.set(herdrName("NBF-1"), "idle");
    await run.pool.tick();
    await settled();
  };
  const planFile = (): string => readFileSync(join(directory, "plan", PLAN_NAME), "utf8");
  return { ...run, dir: directory, attached, change, tick, startRound, amend, planFile };
}

const assertStampedWith = (plan: string): void => {
  const description = AFTER;
  assert.ok(plan.includes(`- Description sha256: ${descriptionHash(description)}`), "the stamp holds the hash of the text the planner read");
  const lines = description.split("\n").filter((each) => each !== "");
  for (const line of lines) assert.ok(plan.includes(`> ${line}`), `the stamp quotes: ${line}`);
};

for (const kind of ["stand-off", "cap"] as const) {
  test(`HEY-253: a ${kind} planner's amended plan that ignores a Decision added before its round is refused, and the round starts once more with the refusal`, async () => {
    const run = await briefedRun(kind);
    await run.change(AFTER);
    await run.startRound();
    await run.amend(UNANSWERED);
    assert.deepEqual(run.attached, [], "nothing is attached");
    await run.tick();
    assert.equal(run.entry().phase, "running", "a fresh agent runs the same round");
    assert.match(readFileSync(join(run.dir, "brief.md"), "utf8"), /the plan has no `## Ticket decisions` section/);
  });

  test(`HEY-253: a ${kind} planner's amended plan that answers the Decision is attached and stamped with the text its planner read`, async () => {
    const run = await briefedRun(kind);
    await run.change(AFTER);
    await run.startRound();
    await run.amend(ANSWERED);
    assert.deepEqual(run.attached, ["NBF-1"]);
    assertStampedWith(run.planFile());
  });
}

test("HEY-253: the worker round after a cap planner's opens with the change the planner read, and holds no planner's read", async () => {
  const run = await briefedRun("cap");
  await run.change(AFTER);
  await run.startRound();
  await run.amend(ANSWERED);
  await run.tick();
  assert.deepEqual([run.entry().phase, run.entry().capRound], ["running", undefined], "the worker's round");
  const brief = readFileSync(join(run.dir, "brief.md"), "utf8");
  assert.ok(brief.includes(DECISIONS_CHANGED) && brief.includes(`+ ${NEW_LINE}`), "the planner's round did not brief the worker, so its brief opens with the change");
  assert.equal(run.entry().plannerRead, undefined);
});

test("HEY-253: once a planner's round ends, the worker's briefing is still the older text", async () => {
  const run = await briefedRun("stand-off");
  await run.change(AFTER);
  await run.startRound();
  await run.amend(ANSWERED);
  assert.deepEqual(run.attached, ["NBF-1"]);
  assert.equal(run.entry().briefedAgainst?.description, BEFORE);
});

test("HEY-253: a change that lands while the planner's round runs is not what its plan is checked and stamped against", async () => {
  const run = await briefedRun("stand-off");
  await run.change(AFTER);
  await run.startRound();
  await run.change(LATER);
  await run.amend(ANSWERED);
  assert.deepEqual(run.attached, ["NBF-1"]);
  assertStampedWith(run.planFile());
  assert.ok(!run.planFile().includes("A later line."));
});

test("HEY-253: an amended plan that moves a Before-merge line, on a ticket changed before the round, is stamped with the board's rewrite", async () => {
  const run = await briefedRun("stand-off");
  await run.change(AFTER);
  await run.startRound();
  await run.amend(MOVING);
  assert.deepEqual(run.attached, ["NBF-1"]);
  assert.match(run.planFile(), /> ## Decisions \(the planner, \d{4}-\d{2}-\d{2}\)/, "the stamp holds the text with the board's own Decisions entry for the move");
  assert.ok(!run.planFile().includes(`- Description sha256: ${descriptionHash(AFTER)}`));
});

test("HEY-253: planReadOf gives the planner's read for a planner's round alone, and the worker's briefing when there is none", async () => {
  const run = await briefedRun("cap");
  const briefedAgainst = ticketReadOf({ description: BEFORE }, 0);
  const plannerRead = ticketReadOf({ description: AFTER }, 1);
  const pulls = [{ repo: "nbl-ui-netbox", url: run.url }];
  const base: Entry = { ...run.entry(), briefedAgainst, plannerRead };
  const cap: Entry = { ...base, review: pulls, capRound: { latest: "again" } };
  const standoff = { url: run.url, head: "h1", review: "blocked", reasons: "blocked", reply: "no", decisions: null, stage: "planner" as const };
  const standoffPlanner: Entry = { ...base, review: pulls, standoff };
  assert.equal(planReadOf(cap), plannerRead);
  assert.equal(planReadOf(standoffPlanner), plannerRead);
  assert.equal(planReadOf({ ...cap, plannerRead: undefined }), briefedAgainst, "a round started before the board kept the read");
  assert.equal(planReadOf({ ...standoffPlanner, standoff: { ...standoff, stage: "worker" } }), briefedAgainst, "a worker's round");
  assert.equal(planReadOf(base), briefedAgainst, "a planning run that holds a leftover read");
});

for (const kind of ["stand-off", "cap"] as const) {
  test(`HEY-253: a talk session with a ${kind} planner's round is still that round, and keeps what its planner read`, async () => {
    const run = await briefedRun(kind);
    await run.change(AFTER);
    await run.startRound();
    const talking = talkRound({ ...run.entry(), phase: "finished" }, clock.ms);
    assert.equal(isPlannersRound(talking), true);
    assert.equal(planReadOf(talking)?.description, AFTER);
  });
}

test("HEY-253: the worker round after an answered planner's round opens with the answer", async () => {
  const run = await briefedRun("cap");
  await run.startRound();
  writeFileSync(join(run.dir, "outcome.json"), JSON.stringify({ kind: "needs-human", reason: "Which one?", escalation: "reserved" }));
  run.fixture.status.set(herdrName("NBF-1"), "idle");
  await run.tick();
  await run.pool.answer("NBF-1", { answer: "Use the merge bot.", who: "the chairman" });
  assert.equal(run.entry().briefedAgainst?.description, BEFORE, "the worker was not told");
  await run.amend(ANSWERED);
  await run.tick();
  assert.deepEqual([run.entry().phase, run.entry().capRound], ["running", undefined], "the worker's round");
  const brief = readFileSync(join(run.dir, "brief.md"), "utf8");
  assert.ok(brief.includes(DECISIONS_CHANGED) && brief.includes("+ * **Answer:** Use the merge bot."));
});
