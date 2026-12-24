// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * module: the open pull requests no ticket holds (HEY-31): a behind one is brought up to date, and a conflicting one is said, once for its head.
 *
 * The pool over the fake code host, and real git in repositories this file builds in its own temporary directories; nothing reaches a network remote.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { wokenPassFinished } from "../pool-settle/pool-settled-fixture.ts";
import { nextStepQueued } from "../pull-reading/kept-pulls-fixture.ts";
import { BEHIND_LINE, CONFLICT_LINE, KEY, LONE, loneWorld, NOW, queuedWithNoPull } from "./pool-base-merge-unheld-fixture.ts";

afterEach(wokenPassFinished);

test("HEY-31: a behind pull request no ticket holds is brought up to date", async () => {
  const { sweep, host } = await loneWorld();
  assert.deepEqual(await sweep(), [BEHIND_LINE], "one line, and nothing for the repositories the host cannot list");
  assert.deepEqual(host.branchUpdates.asked, [{ url: LONE, expectedHead: "head-1" }]);
});

test("HEY-31: a real conflict on a pull request no ticket holds is said, not answered with a round", async () => {
  const { sweep, host, fixture } = await loneWorld({ pull: { conflicting: true }, queue: queuedWithNoPull() });
  host.branchUpdates.answers.set(LONE, { kind: "conflict" });
  const before = queuedWithNoPull().entries;
  assert.deepEqual(await sweep(), [CONFLICT_LINE]);
  assert.deepEqual(fixture.store.get().entries, before, "no review round is queued and no ticket's entry changes");
});

test("HEY-31: a head is told once", async () => {
  const { sweep, host, asked } = await loneWorld({ pull: { conflicting: true } });
  host.branchUpdates.answers.set(LONE, { kind: "conflict" });
  await sweep();
  assert.deepEqual([await sweep(), asked()], [[], 1]);
});

test("HEY-31: a new head is told again", async () => {
  const { sweep, host, asked } = await loneWorld({ pull: { conflicting: true } });
  host.branchUpdates.answers.set(LONE, { kind: "conflict" });
  await sweep();
  host.pullAt(LONE)!.head = "another-commit";
  assert.deepEqual([await sweep(), asked()], [[CONFLICT_LINE], 2]);
});

test("HEY-31: a pull request of an author outside the org is left alone", async () => {
  const { sweep, asked } = await loneWorld({ pull: { conflicting: true }, seed: { trust: "outside" } });
  assert.deepEqual([await sweep(), asked()], [[], 0]);
});

test("HEY-31: a pull request a ticket holds is not handled twice", async () => {
  const { sweep, asked } = await loneWorld({ pull: { conflicting: true }, queue: nextStepQueued(KEY, LONE, { now: NOW }) });
  assert.deepEqual([await sweep(), asked()], [[`${KEY}: a11ign/auth-capture-check #1 conflicts with main: merging main in`], 1]);
});
