// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * module: a run handed to a person (A11-293) is watched for its base as every finished run is, and a real conflict on it is held for the person.
 *
 * A needs-human outcome names no pull request: the run's review round does, so its conflict is read from that round. A run that concluded with nothing to do,
 * as `resumesOnConflict` leaves it, and a ticket the tracker completed while a later step is open (Needs you, not Completed), are the cases of the tests that
 * build them by hand.
 *
 * The pool over the fake code host, and real git in repositories this file builds in its own temporary directories; nothing reaches a network remote.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { wokenPassFinished } from "../pool-settle/pool-settled-fixture.ts";
import { finishedWith } from "../pull-reading/kept-pulls-fixture.ts";
import { find, replace } from "../queue/queue-entries-and-outcomes.ts";
import { respond } from "../queue/queue-transitions.ts";
import { conflictNote } from "../board-view/pull-conflict.ts";
import { runStatus } from "../board-view/pull-status-and-notes.ts";
import { KEY, NOW } from "./pool-base-merge-unheld-fixture.ts";
import { URL, reviewedHandedToAPerson, heldConflict, until, world, handedAndWatched } from "../fixtures/pool-base-merge-fixture.ts";

afterEach(wokenPassFinished);

test("A11-293: a run handed to a person has the base merged into its conflicting pull request, with no round", async () => {
  const { pool, entry, events, asked } = world({ queue: reviewedHandedToAPerson() });
  assert.equal(runStatus(entry()), "needs-you", "the case: a reviewed outcome, handed to a person");
  await pool.watchFeedback();
  assert.deepEqual([asked(), entry().phase, entry().rounds, events()], [1, "finished", undefined, ["merging"]], "update-branch was asked, and no worker was woken");
});

test("A11-293: a run handed to a person has a behind pull request brought up to date, once for the head", async () => {
  const { pool, asked, events } = world({ queue: reviewedHandedToAPerson(), pull: { behind: true } });
  await pool.watchFeedback();
  await pool.watchFeedback();
  assert.deepEqual([asked(), events()], [1, ["behind"]]);
});

test("A11-293: a real conflict on a run handed to a person is held for it: the card says it, the log says it, and Respond carries it into the round", async () => {
  const { fixture, entry, events, asked } = await heldConflict();
  assert.deepEqual([asked(), entry().phase, entry().rounds, events()], [1, "finished", undefined, ["held"]], "no round was started for a run a person holds");
  assert.deepEqual(entry().pullHeads?.[URL]?.conflict, { base: "main" }, "the watch recorded the conflict");
  assert.equal(conflictNote(entry()), "a11ign/agent-org #7 conflicts with main", "the card says it");
  const answered = find(respond(fixture.store.get(), KEY, { now: NOW + 1 }), KEY)!;
  assert.equal(answered.conflict, `${URL} conflicts with its base branch main.`, "Respond starts the round with the conflict");
  assert.equal(answered.phase, "queued");
});

test("A11-293: a conflict on a run that asked a person, at the board's cap and at the base it was last asked about, is not dropped: the card says it and Respond carries it", async () => {
  const asking = replace(finishedWith(KEY, { kind: "needs-human", reason: "which side wins?", escalation: "reserved" }, { at: NOW - 10 }), KEY, (entry) => ({ ...entry, rounds: 3, review: [{ repo: "agent-org", url: URL }] }));
  const { host, pool, fixture, entry, events } = world({ queue: (_head, base) => replace(asking, KEY, (each) => ({ ...each, conflictBase: { [URL]: base } })) });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  await pool.watchFeedback();
  await until(() => events().includes("capped"), "the conflict is decided");
  assert.equal(entry().phase, "finished", "no round is left to queue");
  assert.equal(conflictNote(entry()), "a11ign/agent-org #7 conflicts with main");
  assert.equal(find(respond(fixture.store.get(), KEY, { now: NOW + 1 }), KEY)!.conflict, `${URL} conflicts with its base branch main.`);
});

test("A11-293: a run the tracker completed or a person stopped is left alone, and so is one whose pull request needs nothing", async () => {
  const settled = world({ queue: reviewedHandedToAPerson({ trackerState: "completed" }) });
  await settled.pool.watchFeedback();
  const stopped = world({ queue: replace(finishedWith(KEY, { kind: "stopped" } as never, { at: NOW - 10 }), KEY, (entry) => ({ ...entry, review: [{ repo: "agent-org", url: URL }] })) });
  await stopped.pool.watchFeedback();
  const clear = world({ queue: reviewedHandedToAPerson(), pull: {} });
  await clear.pool.watchFeedback();
  const concluded = world({ queue: replace(finishedWith(KEY, { kind: "checked", reason: "nothing to change" }, { at: NOW - 10 }), KEY, (entry) => ({ ...entry, review: [{ repo: "agent-org", url: URL }] })) });
  await concluded.pool.watchFeedback();
  const doneEarly = world({ queue: reviewedHandedToAPerson({ trackerState: "completed", steps: [{ step: 1, of: 2, prs: [] }] as never }) });
  assert.equal(runStatus(doneEarly.entry()), "needs-you", "the case: the tracker completed it, yet it reads Needs you");
  await doneEarly.pool.watchFeedback();
  assert.deepEqual([settled.asked(), stopped.asked(), clear.asked(), concluded.asked(), doneEarly.asked()], [0, 0, 0, 0, 0]);
  assert.equal(conflictNote(clear.entry()), null, "a pull request that does not conflict says nothing");
});

test("A11-293: the conflict leaves the card once the pull request reads clear", async () => {
  const { host, pool, entry } = await handedAndWatched();
  assert.equal(conflictNote(entry()), "a11ign/agent-org #7 conflicts with main");
  host.pullAt(URL)!.feedback = {};
  await pool.watchFeedback();
  assert.equal(conflictNote(entry()), null);
});

test("A11-293: a conflict held for a person is decided again, with its files, once the run is one the board answers", async () => {
  const { pool, fixture, entry, events, asked } = await heldConflict();
  await pool.watchFeedback();
  assert.equal(asked(), 1, "held for the same head, nothing is asked again");
  fixture.store.set(replace(fixture.store.get(), KEY, (e) => ({ ...e, handedBack: undefined })));
  await pool.watchFeedback();
  await until(() => entry().phase === "queued", "a watched run gets its round");
  assert.deepEqual([asked(), events()], [2, ["held", "round"]]);
  assert.match(entry().feedback ?? "", /Merging main into it conflicted in a\.txt\./, "the round names the files");
});

test("A11-293: a pull request closed unmerged that the host still reads conflicting is not recorded as a conflict", async () => {
  const { host, pool, entry } = world({ queue: reviewedHandedToAPerson() });
  host.pullAt(URL)!.state = "closed";
  await pool.watchFeedback();
  assert.equal(entry().pullHeads?.[URL]?.conflict, undefined);
});
