/** The closed rows read from GitHub: which rows a window holds, and how each names its pull request. */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { closedWorld,HOUR, T0 } from "../../../packaging/haiku-tier/haiku-tier.test.support.ts";
import { forgetActivation } from "../../../plugins/active.ts";
import { REPO as REPO_OF_TRACKER } from "../../../project/project-identity.ts";
import { WindowCutShortError } from "../../../ticket-port/window-cut-short.ts";
import { ghIssue } from "../haiku-tier-report.test.support.ts";
import { closedRowOf, closedRowOrUnresolved,readClosedRows } from "./closed-rows.ts";

afterEach(() => forgetActivation());

test("closedRowOf still takes a nameWithOwner where one is given, takes no pull request as none, and refuses a repository it cannot read rather than matching nothing", () => {
  const withOwner = { number: 7, closedAt: new Date(T0).toISOString(), closedByPullRequestsReferences: [{ number: 70, repository: { nameWithOwner: "a11ign/lab", name: "lab" } }] };
  assert.deepEqual(closedRowOf(withOwner).pr, { repo: "a11ign/lab", number: 70 });
  assert.equal(closedRowOf({ number: 8, closedAt: new Date(T0).toISOString() }).pr, null);
  assert.throws(() => closedRowOf({ ...withOwner, closedByPullRequestsReferences: [{ number: 70, repository: { name: "lab" } }] }), /#7: .*no repository.*keys: name/);
});

test("the read selects by closing time, not by update time: a row UPDATED in the window but closed outside it is not read, and the ends are read to the second", () => {
  const { asked } = closedWorld([
    { number: 1, haiku: false, closedAt: T0 - 10 * HOUR },
    { number: 2, haiku: false, closedAt: T0 + 2000 },
    { number: 3, haiku: false, closedAt: T0 + HOUR },
    { number: 4, haiku: false, closedAt: T0 + HOUR + 1000 },
    { number: 5, haiku: false, closedAt: T0 + 500 },
  ]);
  const read = readClosedRows(T0 + 1500, T0 + HOUR + 999);
  assert.deepEqual(read.map((row) => row.number).toSorted((a, b) => a - b), [2, 3]);
  assert.deepEqual([asked()[0].kind, asked()[0].states, asked()[0].orderBy, asked()[0].repo, asked()[0].label], ["issues", ["CLOSED"], "UPDATED_AT", REPO_OF_TRACKER, undefined]);
  assert.equal(asked()[0].since, new Date(T0 + 1000).toISOString(), "the window opens at the second `from` falls in");
});

test("a window the code host refuses as longer than its pages THROWS, never a count short by the rows it left behind; one that fits is read whole", () => {
  const { world } = closedWorld([{ number: 1, haiku: false, closedAt: T0 + HOUR }]);
  world.failures.set("readRowsSince", new WindowCutShortError("the issues of a11ign/agent-org since the window: more than 1000 rows, so the window may be cut short"));
  assert.throws(() => readClosedRows(T0, T0 + 10 * HOUR), /may be cut short/);
  world.failures.clear();
  assert.deepEqual(readClosedRows(T0, T0 + 10 * HOUR).map((row) => row.number), [1], "control: the same world, unrefused, is read whole");
});

test("a nameWithOwner a reader supplies is kept over owner.login and name", () => {
  const row = closedRowOrUnresolved(ghIssue(11, { number: 110, repository: { nameWithOwner: "other/lab", name: "lab", owner: { login: "someone" } } }));
  assert.deepEqual(row.pr, { repo: "other/lab", number: 110 });
});

test("the strict reader still refuses an unreadable repository, naming the row and the keys it saw", () => {
  assert.throws(() => closedRowOf(ghIssue(7, { number: 70, repository: { name: "lab" } })), /#7: .*no repository.*keys: name/);
  assert.throws(() => closedRowOf(ghIssue(8, { number: 80 })), /#8: .*keys: none/);
});
