// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the code host and the clock are injected fakes; nothing is spawned
/** HEY-305: the watch says which of the rounds it queues answer nobody's words, so a merge that drops one of them leaves nothing undone. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeCodeHost, fakePullUrl, type FakePull } from "../../plugins/fakes/code-host.ts";
import { finishedWith } from "../pull-reading/kept-pulls-fixture.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { logOf } from "../queue/run-log.ts";

const REPOSITORY = "a11ign/agent-org";
const URL = fakePullUrl(REPOSITORY, 7);
const KEY = "NBF-1";
const NOW = 1_000_000;

/** The `stateOnly` mark of each round the watch queues for a finished run whose pull request the host reads as `pull`. */
async function marksOfRoundsFor(pull: FakePull["feedback"]): Promise<boolean[]> {
  const host = createFakeCodeHost("worker-bot");
  host.seedPull(REPOSITORY, 7, { feedback: pull });
  host.branchUpdates.answers.set(URL, { kind: "conflict" });
  const fixture = poolFixture({ keys: [KEY], now: () => NOW });
  fixture.store.set(finishedWith(KEY, { kind: "ready-pr", prs: [{ repo: "agent-org", url: URL }] }, { at: NOW - 10 }));
  const pool = fixture.restart({ codeHost: host });
  await watchOnce(pool);
  await watchOnce(pool);
  return logOf(fixture.store.get(), KEY).flatMap((event) => (event.kind === "round" ? [event.stateOnly ?? false] : []));
}

/** One watch of the feedback by `pool`, with what it starts and writes later waited for. */
async function watchOnce(pool: ReturnType<ReturnType<typeof poolFixture>["restart"]>): Promise<void> {
  await pool.watchFeedback();
  await pool.keptWatchDone();
  await pool.startReadsSettled();
  await new Promise((resolve) => setTimeout(resolve, 20));
}

test("HEY-305: a round for a conflict alone is marked as nobody's word", async () => {
  assert.deepEqual(await marksOfRoundsFor({ conflicting: true }), [true]);
});

test("HEY-305: a round that also answers review feedback is not", async () => {
  assert.deepEqual(await marksOfRoundsFor({ conflicting: true, feedbackAt: NOW, authors: ["carol"] }), [false]);
});
