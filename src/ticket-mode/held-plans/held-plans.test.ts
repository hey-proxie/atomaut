/** HEY-589: a retry of a run whose plan the board held attaches that plan when a new Decision accepts it, and else has a planner amend it. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { testEach } from "../../lib/test-each.ts";
import { parseStamp } from "../plan-claims/plan-stamp.ts";
import { descriptionHash } from "../ticket-source/ticket-read.ts";
import { ACCEPTS, CONFLICT, conflictingPlan, heldBoard, KEY, LINE, MEASURED, OTHER } from "./held-plans.test.support.ts";
import type { AmendedCase, Late, Reasoned, UnheldCase } from "./held-plans.test.support.types.ts";

const reasonOf = (outcome: Reasoned | undefined) => outcome?.reason ?? "";

test("HEY-589: a plan held on a narrowed line is attached after a Decision and retry, with its own text, and no planner runs", async () => {
  const made = await heldBoard();
  assert.match(reasonOf(made.entry().outcome), /Once a Decision on the ticket accepts it, `retry` attaches this plan/);
  await made.decide();
  const started = made.starts();
  assert.deepEqual(await made.retry(), { path: "attached", why: "The model says stands." });
  assert.ok(made.attachments[`${KEY}/${KEY}-0001-plan-fit.md`].includes(MEASURED));
  assert.ok(made.describe().includes("Only urgent ones."), "the narrowed line is written into the ticket");
  const entry = made.entry();
  assert.deepEqual([entry.phase, entry.planned, entry.plan, entry.outcome, entry.workspace], ["queued", true, undefined, undefined, undefined]);
  assert.deepEqual([made.starts(), made.closes()], [started, 1]);
  assert.equal(parseStamp(readFileSync(made.heldPlanFile, "utf8"))?.hash, descriptionHash(made.describe()));
  await made.start();
  assert.deepEqual([made.starts(), made.entry().phase, made.entry().plan, made.entry().ticketChange], [started + 1, "running", undefined, undefined]);
  for (const part of ["Held on", "gives up what it is for", ACCEPTS.slice(2), MEASURED]) assert.ok(made.prompts[0].includes(part), part);
});

test("HEY-589: a plan held on a Conflicts bullet is attached the same way", async () => {
  const made = await heldBoard({ plan: conflictingPlan, description: `## Done-when\n\n* ${LINE}\n\n## Decisions\n\n* **Decision:** keep the wording of the round cap.\n` });
  assert.match(reasonOf(made.entry().outcome), /conflicts with a decision.*Once a Decision on the ticket accepts it, `retry` attaches this plan$/);
  await made.edit((text) => `${text}* **Decision:** step 2 may reword it.\n`);
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
  assert.ok(made.attachments[`${KEY}/${KEY}-0001-plan-fit.md`].includes(CONFLICT));
  assert.deepEqual([made.entry().phase, made.entry().planned], ["queued", true]);
});

test("HEY-589: a plan the model says must change is copied for a planner, which is told to amend it", async () => {
  const made = await heldBoard({ verdicts: ["amend"] });
  await made.decide();
  assert.deepEqual(await made.retry(), { path: "amended", why: "The model says amend." });
  assert.deepEqual([made.entry().phase, made.entry().plan?.model, made.closes()], ["queued", "opus", 1]);
  assert.ok(made.previousPlan()[0].includes(MEASURED));
  assert.deepEqual(made.attachments, {});
  await made.start();
  assert.equal(existsSync(made.heldPlanFile), false, "the planner's start empties plan/");
  const brief = made.brief();
  for (const part of [`previous-plan/${KEY}-0001-plan-fit.md`, "It was held on:", "gives up what it is for", "> The model says amend.", `> ${ACCEPTS}`, "Amend that plan: do not start again."]) assert.ok(brief.includes(part), part);
  assert.ok(!brief.includes("Write the plan again"));
});

testEach("HEY-589: a held plan is amended without asking the model", [
  { name: "no new Decision", change: async () => {}, words: /no new Decision/ },
  { name: "the description changed outside its Decisions", change: async (made) => { await made.decide(); await made.edit((text) => text.replace("Fix the queue.", "Fix the whole queue.")); }, words: /changed outside its Decisions/ },
  { name: "a Decision that asks for a re-plan", change: async (made) => made.decide("* **Decision:** Re-plan: smaller."), words: /asks for a re-plan/ },
  { name: "a plan the board's own checks refuse", change: async (made) => { await made.decide(); writeFileSync(join(dirname(made.heldPlanFile), "notes.txt"), "x"); }, words: /the board refuses the plan: .*notes\.txt/ },
  { name: "no recorded text", change: async (made) => { await made.decide(); made.change({ briefedAgainst: undefined }); }, words: /recorded no text/ },
] as readonly AmendedCase[], async ({ change, words }) => {
  const made = await heldBoard();
  await change(made);
  const retried = await made.retry();
  assert.equal(retried?.path, "amended");
  assert.match(retried.why, words);
  assert.deepEqual([made.prompts.length, made.entry().phase, made.previousPlan().length], [0, "queued", 1]);
});

testEach("HEY-589: a model that gives no usable answer in two tries has the plan amended", [
  { name: "an unreadable answer", verdict: "unreadable", words: "the check of the held plan could not run: the model's answer could not be read" },
  { name: "a call that fails", verdict: "fails", words: "the check of the held plan could not run: the model could not be asked (no model today)" },
] as const, async ({ verdict, words }) => {
  const made = await heldBoard({ verdicts: [verdict] });
  await made.decide();
  assert.deepEqual(await made.retry(), { path: "amended", why: words });
  assert.equal(made.prompts.length, 2);
});

test("HEY-589: a model that fails once and then answers stands lets the plan through", async () => {
  const made = await heldBoard({ verdicts: ["unreadable", "stands"] });
  await made.decide();
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
});

test("HEY-589: a held plan survives a restart of the board", async () => {
  const made = await heldBoard();
  made.restart();
  await made.decide();
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
  assert.ok(made.attachments[`${KEY}/${KEY}-0001-plan-fit.md`].includes(MEASURED));
});

test("HEY-589: a planner queued to amend a held plan that is lost before it writes keeps the plan, over a restart and a retry", async () => {
  const made = await heldBoard({ verdicts: ["amend"] });
  await made.decide();
  await made.retry();
  made.restart();
  await made.start();
  made.change({ phase: "finished", workspace: undefined, outcome: { kind: "no-outcome" }, finishedAt: 5 });
  rmSync(join(dirname(made.heldPlanFile), "..", "outcome.json"), { force: true });
  assert.equal(await made.retry(), undefined);
  await made.start();
  assert.ok(made.brief().includes(`previous-plan/${KEY}-0001-plan-fit.md`) && made.brief().includes("Amend that plan"));
  assert.ok(made.previousPlan()[0].includes(MEASURED));
});

test("HEY-589: an amending planner that writes nothing hands the held plan on to the fresh planner", async () => {
  const made = await heldBoard({ verdicts: ["amend"] });
  await made.decide();
  await made.retry();
  await made.start();
  await made.endsPlanned();
  const entry = made.entry();
  assert.deepEqual([entry.planHeld, entry.planRefused?.startsWith("the planning run wrote no plan")], [undefined, true]);
  assert.deepEqual(entry.previousPlan?.map((path) => readFileSync(path, "utf8").includes(MEASURED)), [true]);
  made.change({ phase: "finished", workspace: undefined, outcome: { kind: "no-outcome" }, finishedAt: 5 });
  assert.equal(await made.retry(), undefined);
  assert.equal(made.entry().planRefused, entry.planRefused);
});

test("HEY-589: a tracker that refuses the attach refuses the retry, starts no planner and leaves the plan on disk", async () => {
  const made = await heldBoard({ attach: () => { throw Object.assign(new Error("Linear answered 400"), { status: 400 }); } });
  await made.decide();
  const started = made.starts();
  await assert.rejects(made.retry(), { message: `the held plan could not be attached (Linear answered 400), so ${KEY} was not retried` });
  assert.deepEqual([made.entry().phase, made.starts(), existsSync(made.heldPlanFile)], ["finished", started, true]);
});

test("HEY-589: a second retry while the held plan is being checked is refused", async () => {
  let second: Promise<unknown> = Promise.resolve();
  const late: Late = {};
  const again = async () => late.made?.retry();
  const made = await heldBoard({ whileAsked: async () => {
    second = assert.rejects(again, { message: `${KEY}'s run has a plan of its own, or of its batch, being checked or attached, so it was not retried` });
    await second;
  } });
  late.made = made;
  await made.decide();
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
  await second;
  assert.equal(made.prompts.length, 1);
});

test("HEY-589: a run dismissed while its plan is checked is left alone", async () => {
  const late: Late = {};
  const made = await heldBoard({ whileAsked: () => late.made?.change({ phase: "queued" }) });
  late.made = made;
  await made.decide();
  assert.equal(await made.retry(), undefined);
  assert.deepEqual(made.attachments, {});
});

const addLaterDecision = (text: string) => `${text}* **Decision:** and later.\n`;

test("HEY-589: a Decision that lands during the attach leaves the plan stale, so it is planned again", async () => {
  const late: Late = {};
  const description = `## Done-when\n\n* ${LINE}\n\n## Decisions\n\n* **Decision:** keep the wording.\n`;
  const made = await heldBoard({ plan: conflictingPlan, description, attach: () => { late.landed = late.made?.edit(addLaterDecision); } });
  late.made = made;
  await made.decide();
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
  await late.landed;
  await made.start();
  assert.deepEqual([made.entry().plan?.model, made.entry().planned], ["opus", undefined]);
});

test("HEY-589: retrying one held member of a batch attaches its own plan and leaves the other's in place", async () => {
  const made = await heldBoard({ batch: true });
  await made.decide();
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
  assert.deepEqual(Object.keys(made.attachments), [`${KEY}/${KEY}-0001-plan-fit.md`]);
  const others = join(made.planFolder(OTHER), `${OTHER}-0001-plan-fit.md`);
  assert.ok(existsSync(others));
  assert.deepEqual([made.entry().phase, made.entry().batch, made.entry().plannedRepo, made.entry(OTHER).phase], ["queued", undefined, undefined, "finished"]);
});

test("HEY-589: a run that started something else while its plan was checked is not reported as retried", async () => {
  const late: Late = {};
  const made = await heldBoard({ whileAsked: () => late.made?.change({ phase: "running" }) });
  late.made = made;
  await made.decide();
  await assert.rejects(made.retry(), { message: `${KEY} changed while its held plan was checked, so it was not retried` });
  assert.deepEqual(made.attachments, {});
});

test("HEY-589: a Decision given as the card's answer still counts as new at the retry", async () => {
  const made = await heldBoard();
  made.change({ workspace: undefined });
  await made.answer("Accept the narrowed line.");
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
});

const MOVE = "A queued round is measured on the live board.";

test("HEY-589: an attach that failed after moving a line to After merge does not stop the next retry from attaching", async () => {
  let refusals = 1;
  const plan = `${conflictingPlan}\n## Moved to After merge\n\n- \`${MOVE}\` — machine — the person\n`;
  const description = `## Done-when\n\n### Before merge\n\n* ${LINE}\n* ${MOVE}\n\n## Decisions\n\n* **Decision:** keep the wording.\n`;
  const made = await heldBoard({ plan, description, attach: () => { if (refusals-- > 0) throw Object.assign(new Error("Linear answered 400"), { status: 400 }); } });
  await made.decide();
  await assert.rejects(made.retry(), /could not be attached/);
  assert.ok(made.describe().includes("### After merge"), "the failed attach left the move on the ticket");
  const retried = await made.retry();
  assert.equal(retried?.path, "attached");
});

test("HEY-589: a plan amended for a description changed outside its Decisions is told the new Decision lines", async () => {
  const made = await heldBoard();
  await made.decide();
  await made.edit((text) => text.replace("Fix the queue.", "Fix the whole queue."));
  await made.retry();
  assert.deepEqual(made.entry().planHeld?.added, [ACCEPTS]);
});

testEach("HEY-589: a run that holds no plan is retried as before, though plan files are on disk", [
  { name: "it ended some other way than needs-human", change: (made) => made.change({ outcome: { kind: "no-outcome" }, workspace: undefined }) },
  { name: "it is no planning run", change: (made) => made.change({ plan: undefined, workspace: undefined }) },
  { name: "its plan folder is a link", change: (made) => {
    const folder = made.planFolder(KEY);
    renameSync(folder, `${folder}-kept`);
    symlinkSync(`${folder}-kept`, folder);
    made.change({ workspace: undefined });
  } },
] as readonly UnheldCase[], async ({ change }) => {
  const made = await heldBoard();
  change(made);
  assert.equal(await made.retry(), undefined);
  assert.deepEqual(made.prompts, []);
});

test("HEY-589: a run that ended anew while its plan was being attached is not reported as retried", async () => {
  const late: Late = {};
  const made = await heldBoard({ attach: () => late.made?.change({ finishedAt: 999 }) });
  late.made = made;
  await made.decide();
  await assert.rejects(made.retry(), { message: `${KEY} changed while its held plan was being attached, so it was not retried` });
});

test("HEY-589: a talk session and a planner's own question hold no plan", async () => {
  const talk = await heldBoard();
  talk.change({ talk: true, workspace: undefined });
  assert.equal(await talk.retry(), undefined);
  const asked = await heldBoard();
  writeFileSync(join(dirname(asked.heldPlanFile), "QUESTION.md"), "which?");
  asked.change({ workspace: undefined });
  assert.equal(await asked.retry(), undefined);
});
