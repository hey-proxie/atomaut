// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every source is an injected fixture; `aggregate` is a pure function and calls no `gh`
import assert from "node:assert/strict";
import { test } from "node:test";
import { aggregate, MOVES, renderAggregate } from "../aggregate.ts";
import { readMoves } from "../trace.ts";
import { ROW_REPO, at, WEEK_A, WEEK_B, HELD_FROM, turn, pull, AGENT_ORG, inRepository, present } from "./aggregate-fixture.ts";

test("MOVE: the weeks before, the week that holds it, and the weeks after, each its own population, with a row placed by its pull requests' paths", () => {
  const moves = [{ ...MOVES[0], at: at("2026-10-02T18:13:06Z") }];
  const pulls = [
    pull({ number: 1101, row: 101, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-23T10:00:00Z" }), pull({ number: 1102, row: 102, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-24T10:00:00Z" }), pull({ number: 1103, row: 103, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-25T10:00:00Z" }),
    pull({ number: 1104, row: 104, openedIso: "2026-09-22T08:00:00Z", mergedIso: "2026-09-26T10:00:00Z" }), pull({ number: 1201, row: 201, openedIso: "2026-09-29T08:00:00Z", mergedIso: "2026-09-30T10:00:00Z" }), inRepository({ repo: AGENT_ORG, number: 31, row: 301, openedIso: "2026-10-05T08:00:00Z", mergedIso: "2026-10-06T10:00:00Z" }),
  ];
  const pullPaths = new Map([
    [`${ROW_REPO}#1101`, ["packages/agent-org/src/a.mjs", "packages/agent-org/b.mjs"]],
    [`${ROW_REPO}#1102`, ["packages/agent-org/src/a.mjs", "docs/x.md"]],
    [`${ROW_REPO}#1103`, ["docs/x.md"]],
  ]);
  const events = [
    turn({ when: "2026-09-22T10:00:00Z", session: "worker-101", row: 101, cost: 1, tokens: [10, 0, 90, 0], transcript: "a" }), turn({ when: "2026-09-22T11:00:00Z", session: "worker-102", row: 102, cost: 1, tokens: [10, 0, 90, 0], transcript: "b" }),
    turn({ when: "2026-09-22T12:00:00Z", session: "worker-103", row: 103, cost: 1, tokens: [10, 0, 90, 0], transcript: "c" }), turn({ when: "2026-09-22T13:00:00Z", session: "worker-104", row: 104, cost: 1, tokens: [10, 0, 90, 0], transcript: "d" }),
    turn({ when: "2026-09-29T10:00:00Z", session: "worker-201", row: 201, cost: 1, tokens: [10, 0, 90, 0], transcript: "e" }), turn({ when: "2026-10-05T10:00:00Z", session: "worker-301", row: 301, cost: 5, tokens: [10, 0, 490, 0], transcript: "f" }),
  ];
  const report = aggregate({ events, pulls, rowRepo: ROW_REPO, now: at("2026-10-14T00:00:00Z"), since: WEEK_A, held: { from: HELD_FROM, basis: "fixture" }, moves, pullPaths });
  const [before, moveWeek, after, current] = report.weeks.map((week) => week.moves[0]);
  assert.deepEqual([before.side, moveWeek.side, after.side, current.side], ["before", "move-week", "after", "after"]);
  assert.deepEqual(before.placed, { package: 1, mixed: 1, other: 1, unread: 1 }, "positive control: every placement occurs, so the counts below are not all zero");
  assert.equal(before.cut.rows, 1, "only row 101 is the package's; the MIXED row, the other row and the one with no paths are on neither side");
  assert.equal(moveWeek.cut, null, "the week that holds the move is on neither side and has no figure");
  assert.equal(present(after.cut).rows, 1, "row 301 merged in a11ign/agent-org");
  assert.equal(present(current.cut).rows, 0, "a week after the move with no merged row of the package has a cut of zero rows, which the text prints as no figure");
  const text = renderAggregate(report);
  assert.match(text, /BEFORE AND AFTER THE MOVE, agent-org \(#2974, closed 2026-10-02T18:13:06.000Z/);
  assert.match(text, /MOVE WEEK: on neither side/);
  assert.match(text, /placed by paths: 1 on the package, MIXED 1 \(on neither side\), other 1, paths not read 1\./);
  assert.match(text, /AFTER: the whole weeks above are the reading/, "a whole week after the move exists in this reading");
});

test("MOVE: until a whole week has passed after the move the after side is NOT HELD, and a move whose time was not read is not placed", () => {
  const moves = [{ ...MOVES[0], at: at("2026-10-02T18:13:06Z") }, { ...MOVES[1], at: null }];
  const events = [turn({ when: "2026-09-29T10:00:00Z", session: "worker-201", row: 201, cost: 1, tokens: [10, 0, 90, 0], transcript: "e" })];
  const report = aggregate({ events, pulls: [pull({ number: 1201, row: 201, openedIso: "2026-09-29T08:00:00Z", mergedIso: "2026-09-30T10:00:00Z" })], rowRepo: ROW_REPO, now: at("2026-10-06T00:00:00Z"), since: WEEK_B, held: { from: HELD_FROM, basis: "fixture" }, moves });
  const text = renderAggregate(report);
  assert.match(text, /AFTER: not held: no whole week has passed since the move \(the first is the week of 2026-10-05, which ends 2026-10-12\)/);
  assert.match(text, /BEFORE AND AFTER THE MOVE, lab \(#2703\): not held: the closing time of the row was not read/);
  assert.equal(report.weeks[0].moves[1].side, "not held");
  assert.ok(!/\$0\.0000/.test(text.split("BEFORE AND AFTER THE MOVE, agent-org", 2)[1]), "no figure of 0 stands in for a side that is not held");
});

test("readMoves: the closing time of each move's row, null (never a guess) when the budget stopped the call, and a failure that is not the budget is thrown", () => {
  const closed: Record<number, string> = { 2974: "2026-10-02T18:13:06Z", 2703: "2026-10-06T05:54:15Z" };
  const code = MOVES.map(({ repo }) => ({ repo }));
  const moves = readMoves({ rowRepo: ROW_REPO, code, gh: (commandArguments) => ({ closed_at: closed[Number(commandArguments[0].split("/").pop())] }) });
  assert.deepEqual(moves.map((move) => [move.name, move.row, move.at]), [["agent-org", 2974, at(closed[2974])], ["lab", 2703, at(closed[2703])]]);
  const spent = readMoves({ rowRepo: ROW_REPO, code, gh: () => { throw Object.assign(new Error("budget"), { code: "GH_CALLS_SPENT" }); } });
  assert.deepEqual(spent.map((move) => move.at), [null, null]);
  assert.throws(() => readMoves({ rowRepo: ROW_REPO, code, gh: () => { throw new Error("HTTP 404"); } }), { message: /could not read when the move closed/ });
});

test("HEY-8: a project that does not declare both moved packages is asked for no move row, though it may declare the tool", () => {
  const asked: string[] = [];
  const gh = (commandArguments: string[]) => { asked.push(commandArguments[0]); throw new Error("HTTP 404"); };
  const moves = [[{ repo: "acme/widgets" }], [{ repo: "acme/widgets" }, { repo: MOVES[0].repo }]].flatMap((code) => readMoves({ rowRepo: "acme/widgets", code, gh }));
  assert.deepEqual([moves, asked], [[], []]);
});
