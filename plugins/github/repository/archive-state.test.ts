/**
 * HEY-705: the archive read, over one GraphQL call
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../src/lib/test-each.ts";
import type { AsyncGh } from "../index.types.ts";
import { readArchiveState } from "./archive-state.ts";

const answering = (answer: string | Error) => {
  const calls: string[][] = [];
  const gh: AsyncGh = async (arguments_) => {
    calls.push(arguments_);
    if (Error.isError(answer)) throw answer;
    return answer;
  };
  return { gh, calls };
};

const answerOf = (repository: unknown): string => JSON.stringify({ data: { repository } });

test("HEY-705: one GraphQL call answers whether the repository is archived and how many pull requests are open", async () => {
  const { gh, calls } = answering(answerOf({ isArchived: true, pullRequests: { totalCount: 2 } }));
  assert.deepEqual(await readArchiveState("a-b/web.js", gh), { archived: true, openPulls: 2 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ["api", "graphql"]);
  assert.match(calls[0][3], /isArchived pullRequests\(states: OPEN\) \{ totalCount \}/);
  assert.deepEqual(calls[0].slice(4), ["-f", "owner=a-b", "-f", "name=web.js"]);
});

test("HEY-705: a repository that is not archived says so", async () => {
  const { gh } = answering(answerOf({ isArchived: false, pullRequests: { totalCount: 0 } }));
  assert.deepEqual(await readArchiveState("a/b", gh), { archived: false, openPulls: 0 });
});

const UNREADABLE = [
  { name: "a failed call", answer: new Error("gh: HTTP 502") },
  { name: "text that is no JSON", answer: "<html>" },
  { name: "an answer of null", answer: "null" },
  { name: "a repository GitHub does not know", answer: answerOf(null) },
  { name: "an answer with no pull request count", answer: answerOf({ isArchived: true }) },
  { name: "an answer with no archived flag", answer: answerOf({ pullRequests: { totalCount: 1 } }) },
];

testEach("HEY-705: never 'not archived', but null, for", UNREADABLE, async ({ answer }) => {
  assert.equal(await readArchiveState("a/b", answering(answer).gh), null);
});
