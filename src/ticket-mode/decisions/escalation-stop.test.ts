/**
 * Only an item of the escalation list reaches a person, and a refused stop is held only for the bound every refusal has.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on text, and the board's reading of an outcome is a pure function; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MAX_STOP_REFUSALS, stopVerdict, toolVerdict } from "../hook.ts";
import { ESCALATION_RULE, OFF_LIST_PREFIX } from "./escalation.ts";
import { parseOutcome } from "../pool-settle/pool-outcome.ts";
import { FINDINGS_GIVEN_FILE, FINDINGS_RETRIED_FILE, PUBLISH_FILE, QUESTION_FILE, TALK_FILE, WRITER_FILE } from "../worker-files/worker-files.ts";

const write = (directory: string, outcome: object): void => writeFileSync(join(directory, "outcome.json"), JSON.stringify(outcome));

/** A plan folder list the hook cannot read (`broken`) skips the check of QUESTION.md out loud, and stops. */
function assertUnreadableListSkipped(broken: string): void {
  const run = planningRun({ kind: "planned" }, { [QUESTION_FILE]: "Which wording?\n" });
  writeFileSync(join(run.directory, FINDINGS_GIVEN_FILE), broken);
  writeFileSync(join(run.directory, FINDINGS_RETRIED_FILE), "{}\n");
  const verdict = stopVerdict(run.directory);
  assert.equal(verdict.code, 0, broken);
  assert.match(verdict.say.join("\n"), /so the plan's QUESTION\.md files were not checked against the escalation list and the stop is ALLOWED/, `${broken}: the skip is said out loud, not silent`);
}

/**
 * A planning run's ticket directory, with its outcome and the list its brief gave, and the plan folder holding `files`.
 * @param outcome the outcome the run wrote
 * @param files the plan folder's files, file name to text
 */
function planningRun(outcome: object, files: Record<string, string>) {
  const directory = temporaryDirectory("ticket-hook-escalation-");
  write(directory, outcome);
  const planDirectory = join(directory, "plan", "A11-257");
  mkdirSync(planDirectory, { recursive: true });
  writeFileSync(join(directory, FINDINGS_GIVEN_FILE), JSON.stringify([{ key: "A11-257", planDir: planDirectory, urls: [] }]));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(planDirectory, name), text);
  return { directory, planDirectory };
}

/**
 * The agent writing its outcome again after a refusal: a file newer than the one refused.
 * @param directory the ticket directory the outcome is written in
 * @param outcome the outcome written again
 */
function writeAgain(directory: string, outcome: object): void {
  const later = Date.now() / 1000 + 5;
  write(directory, outcome);
  utimesSync(join(directory, "outcome.json"), later, later);
}

test("A11-257: a planner question off the list is refused and settled in the plan", () => {
  const asked = planningRun({ kind: "planned" }, { [QUESTION_FILE]: "The behaviour grill is needed. I would recommend the shorter wording.\n" });
  const refused = stopVerdict(asked.directory);
  assert.equal(refused.code, 2, "a QUESTION.md that names no item of the list is refused");
  const said = refused.say.join("\n");
  assert.ok(said.includes("A11-257:") && said.includes(QUESTION_FILE), "it names the ticket and the file");
  assert.ok(said.includes(ESCALATION_RULE), "it quotes the list");
  assert.match(said, /Decide it yourself now: where you would recommend an option, take it, record it under "Decisions made without a person"/);
  const unknown = planningRun({ kind: "planned" }, { [QUESTION_FILE]: "**Escalation:** silly\n\nWhich wording?\n" });
  assert.equal(stopVerdict(unknown.directory).code, 2, "an id that is not on the list is refused too");
});

test("A11-257: a planner that settles the question in its plan, and removes the QUESTION.md, may stop", () => {
  const asked = planningRun({ kind: "planned" }, { [QUESTION_FILE]: "Which wording?\n" });
  assert.equal(stopVerdict(asked.directory).code, 2);
  rmSync(join(asked.planDirectory, QUESTION_FILE));
  writeFileSync(join(asked.planDirectory, "A11-257-0001-plan.md"), "# Plan\n\n## Decisions made without a person\n\n- Product: the shorter wording. Reason: the board's other lists use it.\n");
  writeAgain(asked.directory, { kind: "planned" });
  assert.equal(stopVerdict(asked.directory).code, 0);
});

test("A11-257: a needs-human outcome that names no item, or one that is not on the list, is refused, and is held only for the bound every refusal has", () => {
  const directory = temporaryDirectory("ticket-hook-escalation-");
  write(directory, { kind: "needs-human", reason: "which colour?" });
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  assert.match(refused.say.join("\n"), /is a needs-human outcome that names no item of the escalation list, so this stop is refused/);
  write(directory, { kind: "needs-human", reason: "which colour?", escalation: "silly" });
  assert.match(stopVerdict(directory).say.join("\n"), /names "silly", which is not an item of the escalation list/);
  const bound = temporaryDirectory("ticket-hook-escalation-");
  write(bound, { kind: "needs-human", reason: "the check never started" });
  assert.deepEqual(Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(bound).code), [2, 2, 0], "an agent is never held for ever: the board marks the stop that gets through");
});

test("A11-275: a worker that stops needs-human on an ask only the person's session can do is refused, and told to declare a `session` wait", () => {
  const directory = temporaryDirectory("ticket-hook-escalation-");
  write(directory, { kind: "needs-human", reason: "run `atomaut update` on the Mac and quote its last line" });
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2, "an ask for the session names no item of the list, so it is no stop");
  const said = refused.say.join("\n");
  assert.ok(said.includes("\"waitingOn\": [ { \"session\": \"<the exact command, where it runs, and what a pass looks like>\", \"escalation\": \"<id>\" } ]"), "the refusal carries the shape of the wait it should declare");
  assert.ok(said.includes("`POST /api/session-asks/<KEY>/answer`"));
  write(directory, { kind: "working", reason: "needs the Mac", waitingOn: [{ session: "run `atomaut update` on the Mac and quote its last line", escalation: "access" }], until: "2099-01-01T00:00:00Z" });
  assert.equal(stopVerdict(directory).code, 0, "the declared wait is the stop it is allowed");
});

const sessionWait = (wait: object): object => ({ kind: "working", reason: "waiting on the maintainer", waitingOn: [wait], until: "2099-01-01T00:00:00Z" });

test("A11-460: a working outcome that waits on a person's session without naming an item of the list is refused, as a needs-human is", () => {
  const directory = temporaryDirectory("ticket-hook-escalation-");
  const doctor = "run `atomaut doctor` on the agents host and confirm all three guards are retired";
  write(directory, sessionWait({ session: doctor }));
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2, "a session wait that names no item of the list is refused");
  const said = refused.say.join("\n");
  assert.match(said, /is a working outcome that waits on the person's session without naming an item of the escalation list/);
  assert.ok(said.includes("run `atomaut doctor` on the agents host") && said.includes("names no item"), "it quotes the ask and says the item is missing");
  assert.ok(said.includes("A fact that a command on the host can read"), "it tells the worker to run the command itself and quote the output");
  write(directory, sessionWait({ session: doctor, escalation: "silly" }));
  assert.match(stopVerdict(directory).say.join("\n"), /names "silly", which is not an item/);
  write(directory, sessionWait({ session: doctor, escalation: "access" }));
  assert.equal(stopVerdict(directory).code, 0, "POSITIVE CONTROL: the same wait naming an item of the list stands");
  const bound = temporaryDirectory("ticket-hook-escalation-");
  write(bound, sessionWait({ session: doctor }));
  assert.deepEqual(Array.from({ length: MAX_STOP_REFUSALS + 1 }, () => stopVerdict(bound).code), [2, 2, 0], "an agent is never held for ever");
});

test("A11-460: a working outcome whose waits name no person is not refused, and a session wait is refused only by a run the list governs", () => {
  const directory = temporaryDirectory("ticket-hook-escalation-");
  write(directory, { kind: "working", reason: "the capture runs on the fleet", waitingOn: [{ fleetJob: "fj-1" }, { ciRun: "a11ign/agent-org#12" }], until: "2099-01-01T00:00:00Z" });
  assert.equal(stopVerdict(directory).code, 0, "a fleet job and a CI run name no person");
  write(directory, { kind: "working", reason: "background build", waitingOn: "the build in my shell", until: "2099-01-01T00:00:00Z" });
  assert.equal(stopVerdict(directory).code, 0, "a string waitingOn names no person");
  const talk = temporaryDirectory("ticket-hook-escalation-");
  writeFileSync(join(talk, TALK_FILE), "{}\n");
  write(talk, sessionWait({ session: "run it" }));
  assert.equal(stopVerdict(talk).code, 0, "a talk session has a person in its terminal");
});

test("A11-460: every brief that quotes the list says a command checks a host fact, not a person, and what the planner and the worker do", () => {
  assert.match(ESCALATION_RULE, /A fact that a command on the host can read .* is not a person's to confirm: a command checks it, not a person\./);
  assert.ok(ESCALATION_RULE.includes("says which command the worker runs and what output passes, and asks no person"), "the planner's side");
  assert.ok(ESCALATION_RULE.includes("quotes its output in the pull request body as the evidence, and carries on"), "the worker's side");
});

/** A needs-human outcome naming the list item `id` stops. */
function assertOnListItemStops(id: string): void {
  const directory = temporaryDirectory("ticket-hook-escalation-");
  write(directory, { kind: "needs-human", reason: "post the release note to the forum?", escalation: id });
  assert.equal(stopVerdict(directory).code, 0, `needs-human naming ${id}`);
}

test("A11-257: an on-list question still stops", () => {
  for (const id of ["outward", "access", "discard", "frozen", "legal", "reserved", "contradicts"]) assertOnListItemStops(id);
  const asked = planningRun({ kind: "planned" }, { [QUESTION_FILE]: "**Escalation:** outward\n\nMay I post the release note to the forum?\n" });
  assert.equal(stopVerdict(asked.directory).code, 0, "a QUESTION.md that names an item stops the planner as it did");
});

test("A11-257: the board marks an on-list stop with its item's words, and one that names none as off the list", () => {
  const onList = parseOutcome(JSON.stringify({ kind: "needs-human", reason: "post the release note to the forum?", escalation: "outward" }));
  assert.deepEqual(onList, { kind: "needs-human", reason: "outward-facing — post the release note to the forum?", escalation: "outward" });
  const offList = parseOutcome(JSON.stringify({ kind: "needs-human", reason: "which colour?" }));
  assert.deepEqual(offList, { kind: "needs-human", reason: `${OFF_LIST_PREFIX} which colour?` });
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "needs-human", reason: "x", escalation: "silly" })), { kind: "needs-human", reason: `${OFF_LIST_PREFIX} x`, escalation: "silly" }, "an id that is not on the list is off the list");
  assert.deepEqual(parseOutcome(JSON.stringify({ kind: "needs-human", reason: "waiting for the person in the terminal" }), { talk: true }), { kind: "needs-human", reason: "waiting for the person in the terminal" }, "a talk session only says it waits");
});

/** A needs-human outcome with no item stops in a run holding the file `mark`. */
function assertMarkedRunStops(mark: string): void {
  const directory = temporaryDirectory("ticket-hook-escalation-");
  writeFileSync(join(directory, mark), "{}\n");
  write(directory, { kind: "needs-human", reason: "waiting for the person in the terminal" });
  assert.equal(stopVerdict(directory).code, 0, mark);
}

test("A11-257: a talk session, a new-ticket run and a publish run may stop on a needs-human that names no item: a person is in the first, and the others report a failure", () => {
  for (const mark of [TALK_FILE, WRITER_FILE, PUBLISH_FILE]) assertMarkedRunStops(mark);
  const plain = temporaryDirectory("ticket-hook-escalation-");
  write(plain, { kind: "needs-human", reason: "waiting for the person in the terminal" });
  assert.equal(stopVerdict(plain).code, 2, "POSITIVE CONTROL: the same outcome in a run with no such mark is refused");
});

test("A11-257: a worker may not write the talk mark that exempts its run", () => {
  assert.equal(toolVerdict("Bash", { command: `echo > ${TALK_FILE}` }).code, 2);
});

test("A11-257: a list of plan folders the hook cannot read is not 'no question': the stop is allowed out loud, and a readable list is still checked", () => {
  const asked = planningRun({ kind: "planned" }, { [QUESTION_FILE]: "Which wording?\n" });
  assert.equal(stopVerdict(asked.directory).code, 2, "POSITIVE CONTROL: the same question with a readable list is refused");
  for (const broken of ["{not json", JSON.stringify({ key: "A11-257" }), JSON.stringify([{ key: "A11-257" }])]) assertUnreadableListSkipped(broken);
});
