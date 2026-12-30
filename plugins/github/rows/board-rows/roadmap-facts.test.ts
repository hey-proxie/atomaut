/** The aliased `Roadmap` request. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { queryOf, recording, refusal, rows, variables } from "./argument-recording.test.support.ts";

test("roadmapFactsOf: ONE aliased request for the rows asked, each with its parent and grandparent, naming the `Roadmap` field; the answer is the repository's", () => {
  const answer = { r1: { number: 1 }, r2: null };
  const { run, calls } = recording(JSON.stringify({ data: { repository: answer } }));
  assert.deepEqual(rows().roadmapFactsOf({ repo: "a11ign/agent-org", numbers: [1, 2], run }), answer);
  assert.equal(calls.length, 1);
  const query = queryOf(calls[0]);
  assert.deepEqual(query.matchAll(/\br(\d+): issue\(number: (\d+)\)/g).map((m) => [m[1], m[2]]).toArray(), [["1", "1"], ["2", "2"]], "an alias per row, named by its number");
  assert.match(query, /r1: issue\(number: 1\) \{ \.\.\.F parent \{ \.\.\.F parent \{ \.\.\.F \} \} \}/, "the row, its parent and its grandparent");
  assert.match(query, /fieldValueByName\(name: "Roadmap"\)/);
  assert.match(query, /projectItems\(first: 20\) \{ totalCount nodes/, "the count is asked, so a cut-short page is told from a whole one");
  assert.deepEqual(variables(calls[0]), { owner: "a11ign", name: "agent-org" });
});

test("roadmapFactsOf: an answer with no repository (a list, a null, a missing `data`) THROWS, so it is never an empty map every row agrees with", () => {
  for (const unreadable of ["[]", JSON.stringify({ data: { repository: null } }), JSON.stringify({ errors: [{ message: "rate limited" }] }), JSON.stringify({ data: { repository: [] } })]) {
    assert.throws(() => rows().roadmapFactsOf({ repo: "a/b", numbers: [1], run: () => unreadable }), /roadmap read: no repository in the answer/, unreadable);
  }
  assert.throws(() => rows().roadmapFactsOf({ repo: "a/b", numbers: [1], run: () => { throw refusal("HTTP 502"); } }), /Command failed/);
  assert.throws(() => rows().roadmapFactsOf({ repo: "a/b", numbers: [1], run: () => "not json" }), SyntaxError);
});
