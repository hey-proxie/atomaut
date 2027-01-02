/**
 * HEY-720: the replay on both boards' saved leftovers. The files hold what each board had saved that holds a shared reason; none of them says when its ticket ended.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { NO_MARKS } from "../board-filing/held/marks.ts";
import { ASKS_SINCE, reasonsOf } from "./proposal.ts";
import { questionsOf } from "./questions.ts";
import type { SavedBoards } from "./sibling-results.test.types.ts";

const { aiServer, agents } = JSON.parse(readFileSync(new URL("fixtures/saved-boards.json", import.meta.url), "utf8")) as SavedBoards;
const files = aiServer.files.map((file) => ({ v: 1 as const, pulls: [], leftovers: [], ...file }));

test("HEY-720: ai-server's saved files raised three questions, and now raise none, whether dismissed or not", () => {
  assert.deepEqual(reasonsOf(files).keys().toArray(), ["same-reason:HEY-501:words-182c2d3d", "same-reason:HEY-523:words-14f16d01", "same-reason:HEY-656:timing"]);
  assert.deepEqual(questionsOf(files, NO_MARKS), []);
});

/** The agents board's files as its reading says them: every place taken as open, which is the most they could ask. */
const agentsFiles = Object.entries(agents.questions).map(([id, [ticket, at, count]]) => {
  const [, parent, kind] = id.split(":", 3);
  const places = Array.from({ length: count }, (_, place) => ({ name: `place ${place}`, tickets: [ticket], reason: "a race", open: true }));
  return { v: 1 as const, ticket, parent, at, pulls: [], leftovers: [], shared: [{ kind, places }] };
});

test("HEY-720: the agents board's saved files raised six questions, none of its files says an end, and so they raise none", () => {
  assert.deepEqual(reasonsOf(agentsFiles).keys().toArray().toSorted(compareCodeUnits), Object.keys(agents.questions).toSorted(compareCodeUnits));
  assert.equal(agents.withEnd, 0);
  assert.deepEqual(questionsOf(agentsFiles, NO_MARKS), []);
});

test("HEY-720: had they ended lately, the explained rows of atomaut #3009 and #3063 would still raise nothing", () => {
  const lately = files.map((file) => ({ ...file, endedAt: ASKS_SINCE }));
  assert.deepEqual(questionsOf(lately, NO_MARKS).map(({ id }) => id), ["same-reason:HEY-656:timing"]);
});
