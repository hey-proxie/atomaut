// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the hook decides on files; nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { stopVerdict } from "../hook.ts";
import { CYCLE_DECISION_FILE, CYCLE_PLANNER_FILE } from "../round-limits/cycle-files.ts";

const EDGES = [{ from: "A11-1", to: "A11-2" }, { from: "A11-2", to: "A11-1" }];
const write = (directory: string, outcome: object): void => writeFileSync(join(directory, "outcome.json"), JSON.stringify(outcome));

/**
 * The planner's round for a wait cycle: the board left its mark, which holds the cycle's relations.
 * @param outcome the outcome the round ends with
 * @param mark the board's mark for the cycle, as JSON
 */
const PLANNED_OUTCOME = { kind: "planned" };

function cycleRound(outcome: object = PLANNED_OUTCOME, mark = JSON.stringify({ id: "A11-1,A11-2", edges: EDGES })): string {
  const directory = temporaryDirectory("ticket-hook-cycle-");
  write(directory, outcome);
  writeFileSync(join(directory, CYCLE_PLANNER_FILE), mark);
  return directory;
}

/**
 * The round writes `decision` and ends `planned` again after a refusal: what the hook then says.
 * @param directory the round's folder
 * @param decision the decision the round writes
 */
function saysOf(directory: string, decision: object): ReturnType<typeof stopVerdict> {
  writeFileSync(join(directory, CYCLE_DECISION_FILE), JSON.stringify(decision));
  rmSync(join(directory, "stop-refusals"), { force: true });
  const later = Date.now() / 1000 + 5;
  write(directory, { kind: "planned" });
  utimesSync(join(directory, "outcome.json"), later, later);
  return stopVerdict(directory);
}

test("A11-497: the planner's round for a wait cycle is refused until it has written a decision, and is told the relations it may break and how to escalate", () => {
  const refused = stopVerdict(cycleRound());
  assert.equal(refused.code, 2);
  const said = refused.say.join("\n");
  assert.match(said, /cycle-decision\.json is not there/);
  assert.match(said, /A11-2 blocks A11-1; A11-1 blocks A11-2/);
  assert.match(said, /needs-human/);
});

test("A11-497: a decision outside the cycle is refused, and one of its relations lets the round end", () => {
  const directory = cycleRound();
  const outside = saysOf(directory, { from: "A11-1", blocker: "A11-9", reason: "not in it" });
  assert.equal(outside.code, 2);
  assert.match(outside.say.join("\n"), /not a blocker relation of the cycle/);
  assert.equal(saysOf(directory, { from: "A11-2", blocker: "A11-1", reason: "A11-2 needs nothing of A11-1" }).code, 0);
});

test("A11-497: an escalation needs no decision file, and one that names no item of the list is still refused", () => {
  assert.equal(stopVerdict(cycleRound({ kind: "needs-human", reason: "every relation is a person's Decision", escalation: "contradicts" })).code, 0);
  assert.equal(stopVerdict(cycleRound({ kind: "needs-human", reason: "the cycle is hard" })).code, 2);
});

test("A11-497: a mark that cannot be read allows the stop out loud, since the board checks the decision again as it settles the round", () => {
  const allowed = stopVerdict(cycleRound({ kind: "planned" }, "{"));
  assert.equal(allowed.code, 0);
  assert.match(allowed.say.join("\n"), /decision was not checked and the stop is ALLOWED/);
});

test("A11-497: CONTROL: a planning run with no mark is not held to a cycle decision", () => {
  const directory = temporaryDirectory("ticket-hook-cycle-");
  write(directory, { kind: "planned" });
  assert.doesNotMatch(stopVerdict(directory).say.join("\n"), /cycle-decision/);
});
