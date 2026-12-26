// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on files; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stopVerdict } from "../hook.ts";
import { CAP_DECISION_FILE, CAP_PLANNER_FILE } from "../round-limits/cap-files.ts";
import { parseCapDecision } from "../round-limits/cap-decision.ts";

const write = (directory: string, outcome: object): void => writeFileSync(join(directory, "outcome.json"), JSON.stringify(outcome));

const REVIEWED_OUTCOME = { kind: "reviewed" };

/**
 * The planner's round at the cap: the board left its mark.
 * @param outcome the outcome the agent wrote, `reviewed` unless the test gives another
 */
function capRound(outcome: object = REVIEWED_OUTCOME) {
  const directory = temporaryDirectory("ticket-hook-cap-");
  write(directory, outcome);
  writeFileSync(join(directory, CAP_PLANNER_FILE), "\n");
  return directory;
}

test("A11-343: the planner's round at the cap is refused until it has written a decision, and says which two it may write and how to escalate", () => {
  const directory = capRound();
  const refused = stopVerdict(directory);
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  assert.match(said, /cap-decision\.json is not there/);
  assert.match(said, /"decision": "round"/);
  assert.match(said, /"decision": "waiting", "ticket": "<KEY>"/);
  assert.match(said, /needs-human/);
});

/**
 * The planner's round whose decision file says `decision`, ending `reviewed` again after the refusal before it: what the hook then says.
 * @param directory the round's folder
 * @param decision the decision the planner writes to its decision file
 */
const saysOf = (directory: string, decision: object): string => {
  writeFileSync(join(directory, CAP_DECISION_FILE), JSON.stringify(decision));
  writeAgain(directory, { kind: "reviewed" });
  return stopVerdict(directory).say.join("\n");
};

/**
 * The agent writing its outcome again after a refusal: a file newer than the one refused, and the count of refusals in a row started again.
 * @param directory the round's folder
 * @param outcome the outcome the agent writes again
 */
function writeAgain(directory: string, outcome: object): void {
  rmSync(join(directory, "stop-refusals"), { force: true });
  const later = Date.now() / 1000 + 5;
  write(directory, outcome);
  utimesSync(join(directory, "outcome.json"), later, later);
}

test("A11-343: a `round` decision needs its reason, and a `waiting` one needs the key of a ticket", () => {
  const directory = capRound();
  assert.match(saysOf(directory, { decision: "round", reason: "  " }), /needs a reason/);
  assert.match(saysOf(directory, { decision: "waiting", reason: "needs the Auth0 fix" }), /needs ticket: the key of the ticket to wait on/);
  assert.match(saysOf(directory, { decision: "waiting", ticket: "the auth ticket", reason: "needs the Auth0 fix" }), /needs ticket/);
  assert.match(saysOf(directory, { decision: "upheld", reason: "that is the stand-off's word" }), /needs decision: "round" or "waiting"/);
});

test("A11-343: either decision lets the round end, and an escalation needs no decision file", () => {
  const round = capRound();
  writeFileSync(join(round, CAP_DECISION_FILE), JSON.stringify({ decision: "round", reason: "answer the comment, and say the red check is A11-61's" }));
  assert.equal(stopVerdict(round).code, 0);
  const waiting = capRound();
  writeFileSync(join(waiting, CAP_DECISION_FILE), JSON.stringify({ decision: "waiting", ticket: "A11-341", reason: "capture stays red until A11-341 merges" }));
  assert.equal(stopVerdict(waiting).code, 0);
  const escalated = capRound({ kind: "needs-human", reason: "the feedback asks for a new colour", escalation: "reserved" });
  assert.equal(stopVerdict(escalated).code, 0);
});

test("A11-343: an escalation that names no item of the list is refused, as it is in every other round", () => {
  const directory = capRound({ kind: "needs-human", reason: "the pull request keeps getting feedback" });
  assert.equal(stopVerdict(directory).code, 2);
});

test("A11-343: a decision is read as the board reads it: a ticket key, with its team prefix and number", () => {
  assert.deepEqual(parseCapDecision(JSON.stringify({ decision: "waiting", ticket: " A11-341 ", reason: " why " }), "f"), { decision: "waiting", ticket: "A11-341", reason: "why" });
  assert.equal(typeof parseCapDecision(JSON.stringify({ decision: "waiting", ticket: "341", reason: "why" }), "f"), "string");
  assert.equal(typeof parseCapDecision("{", "f"), "string");
});
