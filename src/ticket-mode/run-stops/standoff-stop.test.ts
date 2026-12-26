// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on files and on a `pull` stub that answers what `gh pr view` would; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { MAX_STOP_REFUSALS, stopVerdict } from "../hook.ts";
import { escalationList } from "../decisions/escalation.ts";
import { bodyHash } from "../round-limits/standoff-body-hash.ts";
import { STANDOFF_DECISION_FILE, STANDOFF_PLANNER_FILE, STANDOFF_ROUND_FILE } from "../round-limits/standoff-files.ts";

const URL = "https://github.com/a11ign/agent-org/pull/1933";
const DESCRIPTION = "Closes A11-270\n\nThe bundle is 340 KB.\n";
const REVIEWED_OUTCOME = { kind: "reviewed" };
const pullAtHead = () => ({ head: "h1", body: DESCRIPTION });

const write = (directory: string, outcome: object): void => writeFileSync(join(directory, "outcome.json"), JSON.stringify(outcome));

/**
 * The agent writing its outcome again after a refusal: a file newer than the one refused. The count of refusals in a row starts again for a new kind of mistake.
 * @param directory the round's folder
 * @param outcome the outcome written again
 */
function writeAgain(directory: string, outcome: object): void {
  rmSync(join(directory, "stop-refusals"), { force: true });
  const later = Date.now() / 1000 + 5;
  write(directory, outcome);
  utimesSync(join(directory, "outcome.json"), later, later);
}

/**
 * The worker's round for a stand-off: the board left `standoff-round.json` with the head and the description's hash the pull request had when the round began.
 * @param outcome the outcome the worker wrote, reviewed by default
 */
function workerRound(outcome: object = REVIEWED_OUTCOME) {
  const directory = temporaryDirectory("ticket-hook-standoff-");
  write(directory, outcome);
  writeFileSync(join(directory, STANDOFF_ROUND_FILE), JSON.stringify({ [URL]: { head: "h1", body: bodyHash(DESCRIPTION) } }));
  return directory;
}

test("A11-290: a stand-off round that says reviewed with the head and the description as they were is refused, naming the escalation list", () => {
  const directory = workerRound();
  const refused = stopVerdict(directory, { pull: () => ({ head: "h1", body: DESCRIPTION }) });
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  assert.match(said, /second reply with no change/);
  assert.ok(said.includes(URL));
  assert.ok(said.includes(escalationList()), "the only other way out is an item of the list");
});

test("A11-290: a push, or a changed measurement in the description, lets the round end reviewed", () => {
  const pushed = workerRound();
  assert.equal(stopVerdict(pushed, { pull: () => ({ head: "h2", body: DESCRIPTION }) }).code, 0, "the head moved");
  const measured = workerRound();
  assert.equal(stopVerdict(measured, { pull: () => ({ head: "h1", body: DESCRIPTION.replace("340 KB", "180 KB, measured with the production build") }) }).code, 0, "the description's evidence changed");
});

test("A11-290: a stand-off round may stop on an item of the escalation list, and a pull request gh cannot read allows the stop out loud", () => {
  const directory = workerRound({ kind: "needs-human", reason: "the fix needs a new dependency licence", escalation: "legal" });
  assert.equal(stopVerdict(directory, { pull: () => ({ head: "h1", body: DESCRIPTION }) }).code, 0);
  const unread = workerRound();
  const allowed = stopVerdict(unread, { pull: () => null });
  assert.equal(allowed.code, 0);
  assert.match(allowed.say.join("\n"), /could not be read, so the stand-off round's change was not checked and the stop is ALLOWED/);
});

test("A11-290: the refusal is counted and bounded like every other, so a worker is never held for ever", () => {
  const directory = workerRound();
  for (let refusal = 0; refusal < MAX_STOP_REFUSALS; refusal += 1) assert.equal(stopVerdict(directory, { pull: pullAtHead }).code, 2);
  assert.equal(stopVerdict(directory, { pull: pullAtHead }).code, 0);
});

test("A11-290: a run that is no stand-off round is judged as before", () => {
  const directory = temporaryDirectory("ticket-hook-standoff-");
  write(directory, { kind: "reviewed" });
  assert.equal(stopVerdict(directory, { pull: () => { throw new Error("asked about a pull request of a run with no stand-off"); } }).code, 0);
});

/** The planner's round for a stand-off: the board left its mark. */
function plannerRound() {
  const directory = temporaryDirectory("ticket-hook-standoff-");
  write(directory, { kind: "reviewed" });
  writeFileSync(join(directory, STANDOFF_PLANNER_FILE), "\n");
  return directory;
}

test("A11-290: the planner's round is refused until it has decided, and an amended decision needs the amended plan", () => {
  const directory = plannerRound();
  assert.match(stopVerdict(directory).say.join("\n"), /standoff-decision\.json is not there/);
  writeFileSync(join(directory, STANDOFF_DECISION_FILE), JSON.stringify({ decision: "maybe", reason: "x" }));
  writeAgain(directory, { kind: "reviewed" });
  assert.match(stopVerdict(directory).say.join("\n"), /needs decision: "amended", "upheld" or "overridden"/);
  writeFileSync(join(directory, STANDOFF_DECISION_FILE), JSON.stringify({ decision: "amended", reason: "the 200 KB limit cannot be met" }));
  writeAgain(directory, { kind: "reviewed" });
  assert.match(stopVerdict(directory).say.join("\n"), /holds no amended plan file/);
  mkdirSync(join(directory, "plan"), { recursive: true });
  writeFileSync(join(directory, "plan", "A11-270-plan-1.md"), "# Plan\n");
  writeAgain(directory, { kind: "reviewed" });
  assert.equal(stopVerdict(directory).code, 0);
});

test("A11-290: an upheld decision needs no plan file, only its reason", () => {
  const directory = plannerRound();
  writeFileSync(join(directory, STANDOFF_DECISION_FILE), JSON.stringify({ decision: "upheld", reason: "the entry point can be split" }));
  assert.equal(stopVerdict(directory).code, 0);
  writeFileSync(join(directory, STANDOFF_DECISION_FILE), JSON.stringify({ decision: "upheld", reason: "  " }));
  writeAgain(directory, { kind: "reviewed" });
  assert.match(stopVerdict(directory).say.join("\n"), /needs a reason/);
});

test("A11-553: an overridden decision needs no plan file either, only its reason: the hook reads the same rule as the board", () => {
  const directory = plannerRound();
  writeFileSync(join(directory, STANDOFF_DECISION_FILE), JSON.stringify({ decision: "overridden", reason: "the review cites README.md, which the diff does not hold" }));
  assert.equal(stopVerdict(directory).code, 0);
  writeFileSync(join(directory, STANDOFF_DECISION_FILE), JSON.stringify({ decision: "overridden" }));
  writeAgain(directory, { kind: "reviewed" });
  assert.match(stopVerdict(directory).say.join("\n"), /needs a reason/);
});
