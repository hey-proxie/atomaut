import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { keptIdle, startBackgroundWrites, stopBackgroundWrites } from "../../lib/state-files/kept-writes.ts";
import { approvedAt, CONTROL, EMULATOR, entryIn, finishedRun, holdingBoard, KEY, unapprovedAt } from "../merge-holds/round-scope-fixture.ts";
import { amendHolds, mergeHoldsPath } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { heldRoute } from "../pull-routes/held-route.ts";
import { replace } from "../queue/queue-entries-and-outcomes.ts";
import { checkRound } from "../queue/queue-transitions/feedback-rounds.ts";
import { recordRelease } from "../queue-mends/releases.ts";
import { sayingOnStderr } from "../server/board-fixture.ts";
import { sessionAnswersPath } from "../session-asks/session-answers.ts";
import { tellHeld } from "./held.ts";
import { lookForReviews } from "./review-look.ts";
import { heldPullsPath, readHeld } from "./store.ts";

/** Lets the comments the board does not wait for be written. */
const posted = async (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

/** What `held` tells, with the state files written in the background as the board writes them, until each write has ended. */
async function toldInTheBackground(held: ReturnType<typeof board>): Promise<void> {
  try {
    await toldAndWritten(held);
  } finally {
    stopBackgroundWrites();
  }
}

async function toldAndWritten({ tell }: ReturnType<typeof board>): Promise<void> {
  startBackgroundWrites(() => {});
  await tell();
  await keptIdle();
}

/** A board whose finished run has `over` on its entry, and the comments its host was given. */
function board(over: Record<string, unknown> = {}) {
  const run = finishedRun([EMULATOR], { [EMULATOR]: unapprovedAt("564cac6abc") });
  const held = holdingBoard(replace(run, KEY, (entry) => ({ ...entry, ...over })));
  const context = { ...held.context, reviewerResumed: new Set<string>() } as PoolContext;
  const tell = async () => {
    tellHeld(context);
    await posted();
  };
  const comments = () => held.host.pullAt(EMULATOR)?.replies.map(({ text }) => text) ?? [];
  const hold = () => amendHolds(context.settings.stateDir, () => ({ [EMULATOR]: { key: KEY, since: 1 } }));
  return { ...held, context, tell, comments, hold, record: () => readHeld(context.settings.stateDir) };
}

test("HEY-679: a held pull request is recorded with what it waits for, and its one comment follows it and closes", async () => {
  const held = board();
  held.hold();
  await held.tell();
  assert.equal(held.record()[EMULATOR].waits, "waits for a review of 564cac6");
  assert.equal(held.comments().length, 1);
  assert.match(held.comments()[0], /Held by the board since 00:00Z\. It waits for a review of 564cac6\./);
  held.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, phase: "running" })));
  await held.tell();
  assert.deepEqual(held.comments().length, 1, "edited in place");
  assert.match(held.comments()[0], /Its worker is at work on its ticket\.|Its worker is at work on /);
  amendHolds(held.context.settings.stateDir, () => ({}));
  await held.tell();
  assert.match(held.comments()[0], /The board's hold ended at /);
  assert.deepEqual(held.record(), {});
});

test("HEY-679: a pull request the merge queue removed three times is held and said, and a merged one is not", async () => {
  const removed = { [EMULATOR]: { head: "abcdef0123", step: "held", removals: 3 } };
  const held = board({ queueHeads: removed });
  await held.tell();
  assert.equal(held.record()[EMULATOR].waits, "waits for a push or `release_pr`: the merge queue removed it 3 times at abcdef0");
  const merged = board({ queueHeads: removed, pullStates: { [EMULATOR]: "merged" } });
  merged.hold();
  await merged.tell();
  assert.deepEqual(merged.record(), {});
});

test("HEY-693: a pull request whose hold after removals the owner released is off the held list at once", async () => {
  const held = board({ queueHeads: { [EMULATOR]: { head: "abcdef0123", step: "held", removals: 3 } } });
  await held.tell();
  assert.ok(held.record()[EMULATOR]);
  await recordRelease(held.context.settings.stateDir, EMULATOR, { head: "abcdef0123", at: 1 });
  await held.tell();
  assert.deepEqual(held.record(), {});
});

test("HEY-679: changes requested with no round say why, and so does a review no run answers", async () => {
  const held = board({ pullHeads: { [EMULATOR]: { ...approvedAt("564cac6abc"), approved: false, review: "changes-requested" } }, waitingOnTicket: { key: "A-9", reason: "r", since: 1 } });
  held.hold();
  await held.tell();
  assert.equal(held.record()[EMULATOR].waits, "waits for a round that is not queued: the run waits on A-9");
  amendHolds(held.context.settings.stateDir, () => ({ [CONTROL]: { key: "control#300", since: 1, review: { head: "1234567890", by: "sam" } } }));
  await held.tell();
  assert.equal(held.record()[CONTROL].waits, "waits for a round that is not queued: no run of the board answers its review");
});

test("HEY-679: a hold nothing explains is logged as an error once", async () => {
  const held = board();
  amendHolds(held.context.settings.stateDir, () => ({ [CONTROL]: { key: "control#300", since: 1 } }));
  const said: string[] = [];
  await sayingOnStderr(said, async () => {
    await held.tell();
    await held.tell();
    await held.tell();
  });
  assert.equal(said.filter((line) => line.includes(`error: control#300: ${CONTROL} is held, and the board cannot say what this waits for`)).length, 1);
  assert.ok(entryIn(held.queue()));
});

test("HEY-679: the sweep that places a hold records and says it without being waited for", async () => {
  const held = board();
  held.change((queue) => ({ ...queue, paused: false }));
  held.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, phase: "queued", review: [{ repo: "announcement-emulator", url: EMULATOR }], queuedAt: 400_000, blockers: [], blockersReadAt: 999_000 })));
  await held.pass(1_000_000);
  assert.match(held.record()[EMULATOR].waits, /^waits for a free place for its round \(.*\), queued 00:06Z: 1st in line$/);
});

test("HEY-679: a host that cannot edit comments when the hold starts and when it ends", async () => {
  const held = board();
  Object.assign(held.host, { setPullNotice: undefined });
  held.hold();
  await held.tell();
  held.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, phase: "running" })));
  await held.tell();
  amendHolds(held.context.settings.stateDir, () => ({}));
  await held.tell();
  assert.equal(held.host.calls.filter((call) => call.startsWith("commentOnPull")).length, 2);
});

test("HEY-679: a comment the host refuses is said on the log and marked to be tried again", async () => {
  const held = board();
  held.host.setPullNotice = async () => { throw new Error("HTTP 403"); };
  held.hold();
  const said: string[] = [];
  await sayingOnStderr(said, () => held.tell());
  assert.match(said.join(""), /the comment that says why it is held could not be posted: HTTP 403/);
  assert.equal(held.record()[EMULATOR].failed?.notice, held.record()[EMULATOR].notice);
  assert.equal(held.record()[EMULATOR].posted, undefined);
});

test("HEY-679: a hold that ends while its comment is being written still has its end said", async () => {
  const held = board();
  const write = held.host.setPullNotice.bind(held.host);
  held.host.setPullNotice = async (url, notice) => {
    await write(url, notice);
    amendHolds(held.context.settings.stateDir, () => ({}));
    held.host.setPullNotice = write;
    tellHeld(held.context);
  };
  held.hold();
  await held.tell();
  await held.tell();
  assert.match(held.comments()[0], /The board's hold ended at /);
  assert.deepEqual(held.record(), {});
});

test("HEY-679: a host that edits notices and posts no other comment still has its notice written", async () => {
  const held = board();
  Object.assign(held.host, { commentOnPull: undefined });
  held.hold();
  await held.tell();
  assert.equal(held.comments().length, 1);
});

test("HEY-679: a hold that ends while a change of its comment is being written still has its end said", async () => {
  const held = board();
  held.hold();
  await held.tell();
  const write = held.host.setPullNotice.bind(held.host);
  held.host.setPullNotice = async (url, notice) => {
    await write(url, notice);
    amendHolds(held.context.settings.stateDir, () => ({}));
    held.host.setPullNotice = write;
    tellHeld(held.context);
  };
  held.change((queue) => replace(queue, KEY, (entry) => ({ ...entry, phase: "running" })));
  await held.tell();
  await held.tell();
  assert.match(held.comments()[0], /The board's hold ended at /);
});

test("HEY-679: a review newer than the run's end, seen by the look, is not taken as answered", async () => {
  const held = board({ finishedAt: 1000, pullHeads: { [EMULATOR]: { ...approvedAt("564cac6abc"), approved: false, review: "changes-requested" } } });
  held.host.readReviewState = async () => ({ head: "564cac6abc", reviews: [{ author: "r", state: "CHANGES_REQUESTED", commit: "564cac6abc", at: 2000 }] }) as never;
  await lookForReviews(held.context, async () => {});
  held.hold();
  await held.tell();
  assert.equal(held.record()[EMULATOR].waits, "waits for a round that is not queued: the board has not read the review yet");
});

test("HEY-679: a queued round is named by what queued it", async () => {
  const held = board();
  held.change((queue) => ({ ...checkRound(queue, KEY, { feedback: "red", now: 400_000, heads: {} }), paused: false }));
  held.hold();
  await held.tell();
  assert.match(held.record()[EMULATOR].waits, /\(red checks\)/);
});

const served = async (stateDirectory: string): Promise<number> => {
  const [status] = await heldRoute(stateDirectory);
  return status;
};

test("HEY-679: while the holds cannot be read the route gives no list, not the last one, and gives it again once they can", async () => {
  const held = board();
  held.hold();
  await held.tell();
  assert.equal(await served(held.context.settings.stateDir), 200);
  writeFileSync(mergeHoldsPath(held.context.settings.stateDir), "{");
  const said: string[] = [];
  await sayingOnStderr(said, () => held.tell());
  assert.doesNotMatch(said.join(""), /could not be written/, "nothing was written, so nothing failed to be");
  assert.deepEqual(await heldRoute(held.context.settings.stateDir), [503, { error: "the record of held pull requests is out of date: the board could not work out or write what is held now" }]);
  writeFileSync(mergeHoldsPath(held.context.settings.stateDir), "{}");
  await held.tell();
  assert.equal(await served(held.context.settings.stateDir), 200);
});

test("HEY-679: a record that cannot be written is not served as current", async () => {
  const held = board();
  held.hold();
  mkdirSync(heldPullsPath(held.context.settings.stateDir), { recursive: true });
  await held.tell();
  rmSync(heldPullsPath(held.context.settings.stateDir), { recursive: true });
  assert.equal(await served(held.context.settings.stateDir), 503);
});

test("HEY-679: a write that fails in the background is not served as current either", async () => {
  const held = board();
  held.hold();
  mkdirSync(`${heldPullsPath(held.context.settings.stateDir)}.next`, { recursive: true });
  await toldInTheBackground(held);
  assert.equal(await served(held.context.settings.stateDir), 503);
});

test("HEY-679: a sweep that cannot read the session's answers leaves the route with no list", async () => {
  const held = board();
  held.hold();
  await held.tell();
  writeFileSync(sessionAnswersPath(held.context.settings.stateDir), "not json");
  await held.pass(1_000_000);
  assert.equal(await served(held.context.settings.stateDir), 503);
});
