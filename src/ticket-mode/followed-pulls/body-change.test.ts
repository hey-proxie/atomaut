// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are injected fakes; nothing is spawned
/** module: HEY-363 -- a followed pull request with requested changes is reviewed again once for each edit of its body */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { changesAt, followBoard } from "./fixture.ts";
import type { FollowedRun } from "./fixture.types.ts";
import type { KeptPull } from "./index.types.ts";
import { RETRY_MS } from "./look.ts";
import { FOLLOWED_FILE } from "./store.ts";


/** A followed pull request whose first reviewer ended and requested changes. */
async function blockedFollowed(): Promise<FollowedRun> {
  const run = await followBoard({ settled: true, body: "First.\n" });
  await run.follow();
  await run.sweep();
  await endReviewer(run);
  run.pull.reviews = [changesAt("h1", "Fix the description.")];
  await run.sweep();
  assert.deepEqual(run.startedOn(), ["h1"]);
  return run;
}

async function endReviewer(run: FollowedRun): Promise<void> {
  if (!await run.reviewer.live({ pr: run.url, head: "h1" })) return;
  run.reviewer.wrote({ pr: run.url, head: "h1" }, null);
  await run.reviewer.close({ pr: run.url, head: "h1" });
}

/** Sweeps the board of `run` twice, after ending the reviewer it may have started. */
async function sweeps(run: FollowedRun): Promise<void> {
  await run.sweep();
  await endReviewer(run);
  await run.sweep();
}

test("HEY-363: one re-review for each changed body, over several sweeps and a restart of the board, and none for an unchanged one", async () => {
  const run = await blockedFollowed();
  await sweeps(run);
  assert.equal(run.startedOn().length, 1, "unchanged");
  run.pull.body = "Second.\n";
  await sweeps(run);
  run.restartPool();
  await sweeps(run);
  assert.equal(run.startedOn().length, 2);
  run.pull.body = "Third.\n";
  await sweeps(run);
  assert.deepEqual(run.startedOn(), ["h1", "h1", "h1"]);
});

test("HEY-363: a refused re-review is asked again after the retry time, and a newer body does not wait for it", async () => {
  const run = await blockedFollowed();
  run.reviewer.refuseWith("no seat");
  run.pull.body = "Second.\n";
  await run.sweep();
  run.reviewer.refuseWith(null);
  await run.sweep();
  assert.equal(run.startedOn().length, 1, "refused just now");
  run.clock.now += RETRY_MS;
  await run.sweep();
  assert.equal(run.startedOn().length, 2);

  await endReviewer(run);
  run.reviewer.refuseWith("no seat");
  run.pull.body = "Third.\n";
  await run.sweep();
  run.reviewer.refuseWith(null);
  run.pull.body = "Fourth.\n";
  await run.sweep();
  assert.equal(run.startedOn().length, 3, "a newer body is asked for at once");
});

test("HEY-363: a head whose re-reviewer said it can give no verdict is left to a person", async () => {
  const run = await blockedFollowed();
  Object.assign(run.pull, { body: "Second.\n" });
  await run.sweep();
  run.reviewer.wroteBlock({ pr: run.url, head: "h1" }, { fault: "environment", command: "pnpm test", reason: "No disk.", at: run.clock.now });
  await run.pool.reviewNewHeads();
  Object.assign(run.pull, { body: "Third.\n" });
  await sweeps(run);
  assert.equal(run.startedOn().length, 2);
});

test("HEY-363: a record kept before the asked body was recorded loads", async () => {
  const run = await blockedFollowed();
  const path = join(run.stateDir, FOLLOWED_FILE);
  const kept = JSON.parse(readFileSync(path, "utf8")) as KeptPull[];
  writeFileSync(path, JSON.stringify(kept.map((pull) => ({ ...pull, look: { ...pull.look, askedBody: undefined } }))));
  run.pull.body = "Second.\n";
  await sweeps(run);
  assert.equal(run.startedOn().length, 2);
});
