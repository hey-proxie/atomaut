/** HEY-440: the `retro` tool and `atomaut retro` ask the board for the period and word its answer. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { COMMANDS } from "../../commands.ts";
import { testEach } from "../../lib/test-each.ts";
import type { RetroAnswer } from "../../ticket-mode/retro-figures/figures.types.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { retroCommandAnswer } from "./retro-command.ts";
import type { CutAnswer, Routes } from "./retro-tool.test.types.ts";
import { retroTools } from "./retro-tool.ts";

const NOW = Date.parse("2026-12-27T00:00:00Z");
const SINCE = Date.parse("2026-12-25T00:00:00Z");
const ANSWER: RetroAnswer = { since: SINCE, until: NOW, previousSince: SINCE - (NOW - SINCE), time: [], inTwoRepositories: 0, isWhole: true, tallies: [{ section: "queue", name: "manual", count: 1, before: null, runs: ["a/b#1"] }], notes: [] };
const PATH = `GET /api/retro?since=${SINCE}&until=${NOW}`;
const WORDS = "Retro of 2026-12-25T00:00Z to 2026-12-27T00:00Z\nLeft the merge queue:\n  manual: 1 [a/b#1]";

const ROUTES = { [PATH]: ANSWER };

const toolOf = (routes: Routes = ROUTES) => retroTools({ board: fakeBoard(routes), now: () => NOW })[0];

async function textFrom(arguments_: Record<string, unknown>, routes: Routes = ROUTES): Promise<string> {
  const answered = await toolOf(routes).call(arguments_);
  return answered.text;
}

test("HEY-440: the tool asks for the period it is given and answers in words, or in JSON with detail", async () => {
  const period = { since: "2d", until: "2026-12-27T00:00:00Z" };
  assert.equal(await textFrom(period), WORDS);
  assert.deepEqual(JSON.parse(await textFrom({ ...period, detail: true })), ANSWER);
  assert.equal(toolOf().annotations?.readOnlyHint, true);
});

test("HEY-440: with no period the tool leaves the default to the board", async () => {
  assert.equal(await textFrom({}, { "GET /api/retro?": ANSWER }), WORDS);
});

test("HEY-440: atomaut retro is in the command table and prints the words, or the JSON with --json", async () => {
  assert.equal(COMMANDS.retro, "commands/mcp/retro-cli.ts");
  const board = fakeBoard({ [PATH]: ANSWER });
  const argv = ["--since=2026-12-25", "--until=2026-12-27"];
  assert.equal(await retroCommandAnswer(argv, board, NOW), WORDS);
  assert.deepEqual(JSON.parse(await retroCommandAnswer([...argv, "--json"], board, NOW)), ANSWER);
});

testEach("HEY-440: atomaut retro refuses an argument it does not take", [
  { name: "an unknown flag", argv: ["--host=x"] },
  { name: "a since that is no time", argv: ["--since=lately"] },
], async ({ argv }) => {
  await assert.rejects(retroCommandAnswer(argv, fakeBoard({}), NOW));
});

const FIGURE = { name: "rollbacks", unit: "count", value: null, numerator: null, denominator: null, leftOut: [], unknown: "not yet read", tickets: [], before: null } as const;
const SCORED: RetroAnswer = { ...ANSWER, scorecard: { v: 1, figures: [FIGURE], repositories: [], coverage: {} } };

test("HEY-636: the tool and the command end with the scorecard, after the words they gave before", async () => {
  const card = `Scorecard (a floor reads "at least"; a figure that cannot be known reads "unknown"):\n  rollbacks: unknown: not yet read`;
  assert.equal(await textFrom({}, { "GET /api/retro?": SCORED }), `${WORDS}\n${card}`);
  const argv = ["--since=2026-12-25", "--until=2026-12-27"];
  assert.equal(await retroCommandAnswer(argv, fakeBoard({ [PATH]: SCORED }), NOW), `${WORDS}\n${card}`);
});

test("HEY-636: a long retro leaves the scorecard its own room", async () => {
  const many = Array.from({ length: 400 }, (_, index) => ({ section: "queue" as const, name: `reason number ${index}`, count: 1, before: null, runs: ["a/b#1"] }));
  const text = await textFrom({}, { "GET /api/retro?": { ...SCORED, tallies: many } });
  assert.match(text, /and \d+ more: call again with detail: true/);
  assert.ok(text.endsWith("  rollbacks: unknown: not yet read"), text.slice(-200));
});

test("HEY-636: a detail answer over its cap gives up the repositories' figures first, not the whole answer", async () => {
  const repositories = Array.from({ length: 200 }, (_, index) => ({ repository: `a/${index}`, figures: [{ ...FIGURE, tickets: Array.from({ length: 200 }, () => "T-1234") }] }));
  const text = await textFrom({ detail: true }, { "GET /api/retro?": { ...SCORED, scorecard: { v: 1, figures: [FIGURE], repositories, coverage: {} } } });
  const answer = JSON.parse(text) as CutAnswer;
  assert.deepEqual([answer.scorecard.figures.length, Object.keys(answer.omitted)], [1, ["scorecard.repositories"]]);
});
