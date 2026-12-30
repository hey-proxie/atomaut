import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { AFTER_MERGE_CHECKS_FORMAT, AFTER_MERGE_CHECKS_HEADING } from "../after-merge/plan-section/format.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { escalationReason, OFF_LIST_PREFIX } from "../decisions/escalation.ts";
import { herdrName } from "../pool/pool.ts";
import { clearRunDirectory } from "../pool-prepare/pool-prepare/run-folder.ts";
import type { Outcome, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { resumeQueue } from "../queue/queue-transitions.ts";
import { waitingRuns } from "../session-asks/session-answers.ts";
import { firingWaits, unroutedWaits, WAIT_LIMIT_MS } from "../unrouted-waits/detect.ts";
import { CONVERT_TO_AGENT, MAX_SEND_BACKS, SENT_BACK_FILE } from "./pool-plan-send-back.ts";
import type { Planning } from "./pool-plan-send-back.types.ts";
import { DESCRIPTION, KEY, LINE, OTHER, planning } from "./pool-plan-send-back-fixture.ts";

const reasonOf = (outcome: Outcome | undefined): string => (outcome?.kind === "needs-human" ? outcome.reason : "");

const planWith = (evidence: string): string => `# Plan\n\n## Approach\n\nDo it.\n\n${AFTER_MERGE_CHECKS_HEADING}\n\n- \`${LINE}\`\n  - Runner: agent\n  - Evidence: ${evidence}\n\n## Paths\n\n- \`atomaut:src/a.ts\`\n`;
const GOOD = planWith("each machine's update log");
const TOO_LONG = planWith("x".repeat(250));

test("A11-288: an over-long Evidence line is sent back to the planner, which fixes it and has the plan attached, with no Needs you", async () => {
  const run = await planning();
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.entry().phase, "running", "the run goes on");
  assert.equal(run.entry().outcome, undefined, "it is not Needs you");
  assert.deepEqual(run.attached, [], "nothing is attached");
  const prompts = run.prompts();
  assert.equal(prompts.length, 1, "one prompt to the planner's pane");
  assert.match(prompts[0], /gives evidence of 250 characters, more than 200: shorten it to one line of at most 200/);
  assert.match(prompts[0], /send-back 1 of 2/);
  const file = join(run.dir, "plan-refused-1.md");
  assert.ok(prompts[0].includes(file), "the prompt names the file");
  assert.ok(!prompts[0].includes("\n"), "one line, as every board prompt is");
  assert.doesNotMatch(prompts[0], /person's session|session's answer/, "no prompt mentions the person's session (A11-493)");
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes(AFTER_MERGE_CHECKS_FORMAT), "the file holds the exact format");
  assert.ok(text.includes(`${KEY}`) && text.includes(`- ${LINE}`), "and the ticket's After-merge line, with the ticket's key");
  assert.equal(run.sent().count, 1);
  await run.writes({ [KEY]: GOOD });
  assert.deepEqual(run.attached, [KEY], "the fixed plan is attached");
  assert.deepEqual([run.entry().phase, run.entry().planned, run.entry().outcome], ["queued", true, undefined]);
  assert.equal(run.prompts().length, 1, "and the planner is not prompted again");
});

test("A11-489: a planner seen working whose pane is still idle on the pass after a send-back is not ended as one that stopped with no outcome", async () => {
  const run = await planning();
  run.status.set(herdrName(KEY), "working");
  await run.tick();
  await run.writes({ [KEY]: TOO_LONG });
  await run.tick();
  assert.deepEqual([run.entry().phase, run.entry().outcome, run.prompts().length], ["running", undefined, 1]);
});

test("A11-288: the same planned outcome is not settled again while the planner works on the send-back", async () => {
  const run = await planning();
  await run.writes({ [KEY]: TOO_LONG });
  for (let i = 0; i < 3; i += 1) await run.tick();
  assert.equal(run.prompts().length, 1);
  assert.equal(run.sent().count, 1);
});

/**
 * No ticket of `run` named in `keys` carries a `session` wait, and the session's queue lists none.
 * @param run the planning run whose queue is read
 * @param keys the tickets whose waits are read
 */
function assertNoSessionWait(run: Planning, keys: readonly string[] = [KEY]): void {
  assert.deepEqual(waitingRuns(run.store.get()), [], "the session's queue lists no wait");
  for (const key of keys) assert.equal(run.entry(key).working?.waits, undefined, `${key} carries no wait`);
}

/**
 * The last prompt is the conversion round: send-back 2 of 2, on one line, asking for `agent` checks and saying nothing of the person's session.
 * @param run the planning run whose prompts are read
 */
function assertConversionPrompt(run: Planning): void {
  const prompt = present(run.prompts().at(-1), "the last prompt of the planning run");
  assert.match(prompt, /send-back 2 of 2\)/);
  assert.ok(prompt.includes(CONVERT_TO_AGENT), "the prompt asks the planner to convert the refused checks to agent checks");
  assert.ok(!prompt.includes("\n"), "on one line, as every board prompt is");
  assert.doesNotMatch(prompt, /person's session|session's answer/, "and says nothing of the person's session");
}

test("A11-493: a second refusal of the After-merge checks section asks the planner to convert the refused checks to agent checks, with no session wait", async () => {
  const run = await planning();
  await run.writes({ [KEY]: TOO_LONG });
  assert.ok(!run.prompts()[0].includes(CONVERT_TO_AGENT), "the first send-back only fixes the format");
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.prompts().length, 2);
  assertConversionPrompt(run);
  const text = readFileSync(join(run.dir, "plan-refused-2.md"), "utf8");
  assert.match(text, /^# The board refused your plan \(send-back 2 of 2: convert the refused checks to agent checks\)/);
  assert.ok(text.includes(CONVERT_TO_AGENT), "the file holds the conversion instructions");
  assert.deepEqual([run.entry().phase, run.entry().outcome], ["running", undefined], "the run goes on, with no Needs you");
  assertNoSessionWait(run);
  await run.writes({ [KEY]: GOOD });
  assert.deepEqual(run.attached, [KEY], "the converted plan is attached");
});

test("A11-493: after two send-backs the third refusal of the After-merge checks section ends the run, Off the escalation list, with no session wait", async () => {
  const run = await planning({ spent: true });
  for (let n = 0; n <= MAX_SEND_BACKS; n += 1) await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.prompts().length, MAX_SEND_BACKS, "no third prompt to the planner");
  const { outcome } = run.entry();
  assert.deepEqual([run.entry().phase, outcome?.kind, outcome?.kind === "needs-human" ? outcome.escalation : "none"], ["finished", "needs-human", undefined], "it ends, naming no item of the escalation list");
  assert.match(escalationReason(undefined, reasonOf(outcome)), new RegExp(String.raw`^${OFF_LIST_PREFIX} .*gives evidence of 250 characters.* \(the plan was sent back to its planner 2 times already\)$`));
  assertNoSessionWait(run);
  assert.equal(run.sent().count, MAX_SEND_BACKS, "the refusal that ended the run is not counted as a send-back");
});

/**
 * Three passes while herdr has not answered the held prompt: none sends a second one.
 * @param run the planning run whose held prompt is waited on
 */
async function passesWhileHeld(run: Planning): Promise<void> {
  for (let i = 0; i < 3; i += 1) await run.tick();
  assert.equal(run.heldPrompts.waiting.length, 1, "the passes meanwhile send no second prompt");
}

/**
 * herdr answers the held prompt: the send is counted once, for the one prompt.
 * @param run the planning run whose held prompt is released
 */
async function releaseAndCount(run: Planning): Promise<void> {
  run.heldPrompts.release();
  await run.tick();
  assert.equal(run.sent().count, 1, "the send is counted once herdr answers");
  assert.equal(run.prompts().length, 1);
}

test("A11-433: the send-back prompt goes over the async herdr, and a pass while herdr answers settles the same planned outcome no second time", async () => {
  const run = await planning({ asyncPrompts: true });
  run.heldPrompts.on = true;
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.heldPrompts.waiting.length, 1, "the prompt is asked over the async herdr, and waits for its answer");
  assert.equal(existsSync(join(run.dir, SENT_BACK_FILE)), false, "no send is counted before herdr answers");
  await passesWhileHeld(run);
  await releaseAndCount(run);
  for (let i = 0; i < 3; i += 1) await run.tick();
  assert.equal(run.prompts().length, 1, "and the stale outcome is not sent back again");
  assert.equal(run.entry().outcome, undefined);
});

test("A11-433: a batch's send-back holds the run while herdr answers: passes meanwhile send no second prompt, and the send is counted once", async () => {
  const run = await planning({ batch: true, asyncPrompts: true });
  run.heldPrompts.on = true;
  await run.writes({ [KEY]: GOOD, [OTHER]: TOO_LONG });
  assert.equal(run.heldPrompts.waiting.length, 1, "the batch's prompt is asked over the async herdr, and waits for its answer");
  await passesWhileHeld(run);
  assert.deepEqual(run.attached, [], "and attach no member");
  await releaseAndCount(run);
  assert.match(run.prompts()[0], /NBF-2: .*gives evidence of 250 characters/);
});

test("A11-433: a run stopped while herdr answers the send-back is left as it is: the send is not counted", async () => {
  const run = await planning({ asyncPrompts: true });
  run.heldPrompts.on = true;
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.heldPrompts.waiting.length, 1);
  const queue = run.store.get();
  run.store.set({ ...queue, entries: queue.entries.map((candidate) => (candidate.ticket.key === KEY ? { ...candidate, phase: "queued" as const } : candidate)) });
  run.heldPrompts.release();
  await run.tick();
  assert.equal(existsSync(join(run.dir, SENT_BACK_FILE)), false, "no send is counted for a run that is no longer the queue's");
});

test("A11-288: a prompt herdr refuses counts no send, and the next pass sends it", async () => {
  const run = await planning();
  run.herdrRefuses.on = true;
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(existsSync(join(run.dir, SENT_BACK_FILE)), false, "no send was counted");
  assert.equal(run.entry().outcome, undefined);
  run.herdrRefuses.on = false;
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.sent().count, 1);
  assert.equal(run.prompts().length, 1);
});

/** A plan whose move to After merge quotes a line the ticket does not hold. */
const UNHELD_MOVE = `# Plan\n\n## Moved to After merge\n\n- \`A line the ticket never had.\` — release — a verifier run\n\n## Paths\n\n- \`atomaut:src/a.ts\`\n`;

test("A11-484: a move to After merge quoting a line the ticket does not hold goes back to the planner with the board's words, and the run stays running", async () => {
  const run = await planning();
  await run.writes({ [KEY]: UNHELD_MOVE });
  assert.deepEqual([run.entry().phase, run.entry().outcome], ["running", undefined], "no Needs-you card");
  const prompts = run.prompts();
  assert.equal(prompts.length, 1, "one prompt to the planner's pane");
  assert.match(prompts[0], /^The board refused your plan \(send-back 1 of 2\): NBF-1: the plan moves "A line the ticket never had\." to After merge, but the ticket holds no such line/);
  assert.ok(!prompts[0].includes("session's answer"), "a refusal that never goes to the session says nothing of its answer");
  const text = readFileSync(join(run.dir, "plan-refused-1.md"), "utf8");
  assert.match(text, /The board's words: the plan moves "A line the ticket never had\."/);
  assert.ok(!text.includes(AFTER_MERGE_CHECKS_FORMAT), "and no After-merge checks format it has nothing to do with");
  assert.equal(run.sent().count, 1);
  await run.writes({ [KEY]: GOOD });
  assert.deepEqual([run.attached, run.entry().planned, run.entry().outcome], [[KEY], true, undefined], "the fixed plan is attached");
});

test("A11-484: past the send-back cap, a refusal the planner can fix ends the run as before, Off the escalation list", async () => {
  const run = await planning({ spent: true });
  for (let n = 1; n <= MAX_SEND_BACKS; n += 1) await run.writes({ [KEY]: UNHELD_MOVE });
  assert.deepEqual([run.prompts().length, run.entry().outcome], [MAX_SEND_BACKS, undefined]);
  await run.writes({ [KEY]: UNHELD_MOVE });
  assert.equal(run.prompts().length, MAX_SEND_BACKS, "no third prompt");
  const { outcome } = run.entry();
  assert.equal(outcome?.kind, "needs-human");
  assert.equal(outcome?.kind === "needs-human" ? outcome.escalation : "none", undefined, "it names no item of the escalation list");
  assert.match(escalationReason(undefined, reasonOf(outcome)), new RegExp(String.raw`^${OFF_LIST_PREFIX} the plan moves "A line the ticket never had\." .* \(the plan was sent back to its planner 2 times already\)$`));
  assert.equal(waitingRuns(run.store.get()).length, 0, "and it is not handed to the session");
});

test("A11-484, A11-493: other send-backs before it never cost an After-merge checks refusal its own two: the second converts, and the third ends the run", async () => {
  const run = await planning({ spent: true });
  for (let n = 1; n <= MAX_SEND_BACKS; n += 1) await run.writes({ [KEY]: UNHELD_MOVE });
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.prompts().length, MAX_SEND_BACKS + 1, "the planner is prompted with it");
  assert.match(present(run.prompts().at(-1), "the last prompt of the planning run"), /send-back 1 of 2\): NBF-1: .*gives evidence of 250 characters/);
  assert.ok(!present(run.prompts().at(-1), "the last prompt of the planning run").includes(CONVERT_TO_AGENT), "the first of its rounds only fixes the format");
  assert.deepEqual([waitingRuns(run.store.get()).length, run.entry().outcome], [0, undefined], "no session wait, and no Needs you");
  assert.deepEqual([run.sent().count, run.sent().afterMerge], [MAX_SEND_BACKS + 1, 1]);
  await run.writes({ [KEY]: TOO_LONG });
  assertConversionPrompt(run);
  assert.deepEqual([run.entry().outcome, run.sent().afterMerge], [undefined, 2]);
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(run.prompts().length, MAX_SEND_BACKS + 2, "no prompt after the conversion");
  assert.equal(run.entry().outcome?.kind, "needs-human");
  assertNoSessionWait(run);
});

test("A11-484: a refusal the planner can fix whose planner cannot be prompted ends the run as before, saying why, and is not retried for ever", async () => {
  const run = await planning({ spent: true });
  run.herdrRefuses.on = true;
  await run.writes({ [KEY]: UNHELD_MOVE });
  assert.equal(run.entry().outcome?.kind, "needs-human");
  assert.match(reasonOf(run.entry().outcome), /^the plan moves "A line the ticket never had\." .* \(it could not be sent back to its planner: /);
  assert.equal(existsSync(join(run.dir, SENT_BACK_FILE)), false, "no send was counted");
  await run.tick();
  assert.deepEqual([run.entry().phase, run.entry().resettledOn], ["finished", undefined], "a card that holds its pane on this release is left to whoever answers it there (A11-487)");
});

test("A11-484: a refused plan sent back to its planner is no Needs-you card the unrouted-human-wait signal fires for, however long it waits", async () => {
  const run = await planning();
  await run.writes({ [KEY]: UNHELD_MOVE });
  assert.equal(run.prompts().length, 1, "the planner has been sent the refusal");
  const later = run.clock.now + WAIT_LIMIT_MS + 60_000;
  const cases = unroutedWaits(run.store.get(), waitingRuns(run.store.get()));
  const nowById = Object.fromEntries(cases.map(({ id }) => [id, run.clock.now]));
  assert.deepEqual(firingWaits(cases, nowById, later), []);
});

test("A11-484, A11-492: a refusal the planner cannot fix is never sent back: no plan parks once its fresh planner is spent, and a stated conflict with a person's decision ends naming contradicts", async () => {
  const empty = await planning({ spent: true });
  await empty.writes({});
  assert.match(reasonOf(empty.entry().outcome), /^the planning run wrote no plan in /);
  assert.deepEqual(empty.prompts(), []);
  const decided = await planning({ description: `${DESCRIPTION}\n## Decisions\n\n* Keep the old route.\n` });
  await decided.writes({ [KEY]: `${GOOD}\n## Ticket decisions\n\n- Conflicts: the plan drops the old route.\n` });
  assert.match(reasonOf(decided.entry().outcome), /^contradicts a recorded decision — the plan does not follow the ticket's Decisions: the plan conflicts with a decision of the ticket/);
  const conflict = decided.entry().outcome;
  assert.equal(conflict?.kind === "needs-human" ? conflict.escalation : "none", "contradicts", "the card names the item of the escalation list");
  assert.deepEqual(decided.prompts(), [], "a conflict with a person's decision is not the planner's to settle");
});

test("A11-484: a plan with no Ticket decisions section, which the ticket's Decisions require, goes back to the planner", async () => {
  const run = await planning({ description: `${DESCRIPTION}\n## Decisions\n\n* Keep the old route.\n` });
  await run.writes({ [KEY]: GOOD });
  assert.deepEqual([run.entry().phase, run.entry().outcome], ["running", undefined]);
  assert.match(run.prompts()[0] ?? "", /NBF-1: the plan does not follow the ticket's Decisions: the plan has no `## Ticket decisions` section/);
  await run.writes({ [KEY]: `${GOOD}\n## Ticket decisions\n\n- Follows: Keep the old route.\n` });
  assert.deepEqual(run.attached, [KEY]);
});

test("A11-484: a batch member's plan refused for a reason the planner can fix sends the run back; past the cap that member ends and the other is attached", async () => {
  const run = await planning({ batch: true, spent: true });
  for (let n = 1; n <= MAX_SEND_BACKS; n += 1) await run.writes({ [KEY]: GOOD, [OTHER]: UNHELD_MOVE });
  assert.deepEqual([run.attached, run.prompts().length, run.entry(KEY).outcome, run.entry(OTHER).outcome], [[], MAX_SEND_BACKS, undefined, undefined]);
  assert.match(run.prompts()[0], /NBF-2: the plan moves "A line the ticket never had\."/);
  await run.writes({ [KEY]: GOOD, [OTHER]: UNHELD_MOVE });
  assert.deepEqual(run.attached, [KEY], "the good plan is attached");
  assert.match(reasonOf(run.entry(OTHER).outcome), /^the plan moves "A line the ticket never had\."/);
  assert.equal(run.prompts().length, MAX_SEND_BACKS);
});

test("A11-288: a batch with one member's section refused attaches neither member in that pass, and attaches both once it is fixed", async () => {
  const run = await planning({ batch: true });
  await run.writes({ [KEY]: GOOD, [OTHER]: TOO_LONG });
  assert.deepEqual(run.attached, [], "NBF-1's good plan is not attached alone");
  assert.equal(run.prompts().length, 1, "one prompt for the run");
  assert.match(run.prompts()[0], /NBF-2: .*gives evidence of 250 characters/);
  assert.ok(!run.prompts()[0].includes("NBF-1:"), "only the refused member is named");
  assert.deepEqual([run.entry(KEY).outcome, run.entry(OTHER).outcome], [undefined, undefined]);
  await run.writes({ [KEY]: GOOD, [OTHER]: GOOD });
  assert.deepEqual([...run.attached].toSorted(compareCodeUnits), [KEY, OTHER]);
  assert.deepEqual([run.entry(KEY).planned, run.entry(OTHER).planned, run.entry(KEY).outcome, run.entry(OTHER).outcome], [true, true, undefined, undefined]);
});

test("A11-493: a batch whose section is refused three times ends the refused member, attaches the other, and records no session wait on any ticket of the run", async () => {
  const run = await planning({ batch: true, spent: true });
  for (let n = 1; n <= MAX_SEND_BACKS; n += 1) await run.writes({ [KEY]: GOOD, [OTHER]: TOO_LONG });
  assertConversionPrompt(run);
  assert.match(present(run.prompts().at(-1), "the last prompt of the planning run"), /NBF-2: .*gives evidence of 250 characters/);
  await run.writes({ [KEY]: GOOD, [OTHER]: TOO_LONG });
  assert.equal(run.prompts().length, MAX_SEND_BACKS);
  assert.deepEqual(run.attached, [KEY], "the good plan is attached");
  assert.equal(run.entry(OTHER).outcome?.kind, "needs-human", "the refused member ends");
  assert.match(reasonOf(run.entry(OTHER).outcome), /gives evidence of 250 characters/);
  assertNoSessionWait(run, [KEY, OTHER]);
});

test("A11-288: a new run starts again at no send-backs: its folder is cleared of the count", async () => {
  const run = await planning();
  await run.writes({ [KEY]: TOO_LONG });
  assert.equal(existsSync(join(run.dir, SENT_BACK_FILE)), true);
  const context = { settings: run.settings, deps: { pluginRecord: join(run.root, "no-plugin-record.json") } } as Parameters<typeof clearRunDirectory>[0];
  clearRunDirectory(context, run.ctxFolder, run.dir);
  assert.equal(existsSync(join(run.dir, SENT_BACK_FILE)), false);
});

const A11_473_LINE = "Merged, and on the host `atomaut mcp` → `board_status` prints the load reason while the board logs `load is past`.";
const A11_473_DESCRIPTION = `\`board_status\` reports the wrong reason when queued runs are not starting.\n\n## Done-when\n\n${A11_473_LINE}\n`;
const A11_473_PLAN = `# Plan\n\n## Approach\n\nServe the board-wide hold.\n\n## Moved to After merge\n\n- \`\`${A11_473_LINE}\`\` — release — a verifier run once the release is installed\n\n${AFTER_MERGE_CHECKS_HEADING}\n\n- \`\`${A11_473_LINE}\`\`\n  - Runner: agent\n  - Evidence: board_status's \`Holding: … host's load is past …\` line quoted beside the journal's \`fill: … load is past\` line of the same minute\n\n## Paths\n\n- \`atomaut:src/mcp/read-tools.ts\`\n`;
const A11_473_REASON = `the plan moves "${A11_473_LINE}" to After merge, but the ticket holds no such line under its \`### Before merge\` heading`;
const UNHELD_REASON = `the plan moves "A line the ticket never had." to After merge, but the ticket holds no such line under its \`### Before merge\` heading`;

/**
 * The planning run of NBF-1, parked on `reason` as a Needs-you card naming no item of the escalation list. Its planner wrote `plan` and `{"kind":"planned"}`.
 * @param plan the plan file the planner wrote
 * @param reason the reason the board ended the run on
 * @param given the parked run's options
 * @param given.description the ticket's description
 * @param given.paneGone whether the card holds no workspace any more
 * @param given.outcome the outcome the planner wrote, planned by default
 */
async function parkedOn(plan: string, reason: string, { description = DESCRIPTION, paneGone = false, outcome = { kind: "planned" } as object } = {}) {
  const run = await planning({ description });
  mkdirSync(join(run.dir, "plan"), { recursive: true });
  writeFileSync(join(run.dir, "plan", `${KEY}-0001-plan-fit.md`), plan);
  writeFileSync(join(run.dir, "outcome.json"), JSON.stringify(outcome));
  const parked = (entry: Queue["entries"][number]) => ({ ...entry, phase: "finished" as const, outcome: { kind: "needs-human" as const, reason }, finishedAt: run.clock.now, toolVersion: "v0.360.2", ...(paneGone && { workspace: undefined, pane: undefined }) });
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => (entry.ticket.key === KEY ? parked(entry) : entry)) });
  return run;
}

/** The needs-you-off-list cases the signal reads in `queue`. */
const offList = (queue: Queue) => unroutedWaits(queue, waitingRuns(queue)).filter(({ kind }) => kind === "needs-you-off-list");

test("A11-487: A11-473's parked planning run is checked again: its plan is attached, the ticket queued to be worked, and the card is no longer Needs you", async () => {
  const run = await parkedOn(A11_473_PLAN, A11_473_REASON, { description: A11_473_DESCRIPTION });
  assert.equal(offList(run.store.get()).length, 1, "before the pass, the card is a case of the signal");
  await run.tick();
  assert.deepEqual(run.attached, [KEY], "the plan is attached to the ticket");
  assert.deepEqual([run.entry().phase, run.entry().planned, run.entry().outcome, run.entry().plan], ["queued", true, undefined, undefined], "queued to be worked, with no Needs-you outcome");
  assert.deepEqual(offList(run.store.get()), [], "and the unrouted-human-wait signal has nothing to fire for");
});

test("A11-487: a parked plan still refused for a reason the planner can fix, with send-backs left and its pane gone, queues a fresh planning run with the refusal in its brief", async () => {
  const run = await parkedOn(UNHELD_MOVE, UNHELD_REASON, { paneGone: true });
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((entry) => ({ ...entry, movedTold: ["r:a@c"] })) });
  await run.tick();
  assert.deepEqual([run.attached, run.entry().movedTold], [[], ["r:a@c"]], "nothing is attached, and the fresh planner keeps what it was told of moved files (HEY-444)");
  const queued = run.entry();
  assert.deepEqual([queued.phase, queued.outcome, queued.plan !== undefined, queued.planRefused], ["queued", undefined, true, UNHELD_REASON], "a planning run is queued, carrying the board's words");
  assert.deepEqual(queued.previousPlan?.map((path) => readFileSync(path, "utf8")), [UNHELD_MOVE], "with the refused plan copied for its planner");
  assert.deepEqual(offList(run.store.get()), []);
  run.store.set(resumeQueue(run.store.get()));
  await run.tick();
  const brief = readFileSync(join(run.dir, "brief.md"), "utf8");
  assert.ok(brief.includes("ended with no plan attached") && brief.includes(`> ${UNHELD_REASON}`), "the fresh planner's brief quotes the refusal");
});

test("A11-487: a parked plan refused after MAX_SEND_BACKS send-backs stays as it is, and is not checked again on the same release", async () => {
  const run = await parkedOn(UNHELD_MOVE, UNHELD_REASON, { paneGone: true });
  writeFileSync(join(run.dir, SENT_BACK_FILE), `${JSON.stringify({ count: MAX_SEND_BACKS, afterMerge: 0, refusals: [] })}\n`);
  const before = run.entry();
  await run.tick();
  assert.deepEqual([run.entry().phase, run.entry().outcome, run.entry().finishedAt], [before.phase, before.outcome, before.finishedAt], "the card stays as it is today");
  assert.equal(typeof run.entry().resettledOn, "string", "the release that checked it is recorded");
  writeFileSync(join(run.dir, "plan", `${KEY}-0001-plan-fit.md`), GOOD);
  await run.tick();
  assert.deepEqual([run.attached, run.entry().phase, run.entry().outcome], [[], "finished", before.outcome], "the plan is not checked again");
});

test("A11-487: a planning run that ended on its own question is not touched: only a plan the board refused is checked again", async () => {
  const run = await parkedOn(GOOD, "Which route should it keep?", { paneGone: true, outcome: { kind: "needs-human", reason: "Which route should it keep?" } });
  await run.tick();
  assert.deepEqual([run.attached, run.entry().phase, run.entry().resettledOn], [[], "finished", undefined]);
});

test("A11-487: a planning run that ended because the tracker would not attach its plan is not checked again, so the tracker is not asked again", async () => {
  const run = await parkedOn(GOOD, "the plan could not be attached after 4 tries (503): its files are in /x", { paneGone: true });
  await run.tick();
  assert.deepEqual([run.attached, run.entry().phase, run.entry().resettledOn], [[], "finished", undefined]);
});

test("A11-487: a fresh planning run queued for a parked refusal that parks again on the same release stays: one fresh planner per release", async () => {
  const run = await parkedOn(UNHELD_MOVE, UNHELD_REASON, { paneGone: true });
  await run.tick();
  const release = run.entry().resettledOn;
  assert.equal(run.entry().phase, "queued");
  run.store.set({ ...run.store.get(), entries: run.store.get().entries.map((candidate) => (candidate.ticket.key === KEY ? { ...candidate, phase: "finished", outcome: { kind: "needs-human", reason: UNHELD_REASON }, finishedAt: run.clock.now } : candidate)) });
  await run.tick();
  assert.deepEqual([run.entry().phase, run.entry().resettledOn], ["finished", release], "the fresh run's card is not re-planned again");
});

const sentBackLines = (said: readonly string[]): string[] => said.filter((line) => line.includes("sent back to its planner ("));

test("HEY-454: each send-back within the cap, a ticket's or a batch's, is one line that states it is info", async () => {
  const single = await planning();
  const said = await boardLogOf(async () => {
    for (let n = 1; n <= MAX_SEND_BACKS; n += 1) await single.writes({ [KEY]: UNHELD_MOVE });
  });
  const lines = sentBackLines(said);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /sent back to its planner \(1 of 2\) level=info\n$/);
  assert.match(lines[1], /sent back to its planner \(2 of 2\) level=info\n$/);
  const batch = await planning({ batch: true });
  const batched = await boardLogOf(async () => { await batch.writes({ [KEY]: GOOD, [OTHER]: UNHELD_MOVE }); });
  assert.equal(sentBackLines(batched).length, 1);
  assert.match(sentBackLines(batched)[0], /sent back to its planner \(1 of 2\) level=info\n$/);
});

test("HEY-454: the line that gives up past the cap states no level, and neither does a send-back herdr refused", async () => {
  const run = await planning();
  for (let n = 1; n <= MAX_SEND_BACKS; n += 1) await run.writes({ [KEY]: UNHELD_MOVE });
  const past = await boardLogOf(async () => { await run.writes({ [KEY]: UNHELD_MOVE }); });
  assert.deepEqual(sentBackLines(past), []);
  const gaveUp = past.find((line) => line.includes("so a fresh planning run is queued"));
  assert.ok(gaveUp, past.join(""));
  assert.doesNotMatch(gaveUp, /level=/);
  const refusing = await planning();
  refusing.herdrRefuses.on = true;
  const refused = await boardLogOf(async () => { await refusing.writes({ [KEY]: UNHELD_MOVE }); });
  const unsent = refused.find((line) => line.includes("could not be sent back"));
  assert.ok(unsent, refused.join(""));
  assert.doesNotMatch(unsent, /level=/);
});
