// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the in-memory code host answers every read; nothing is spawned
/** module: HEY-369 -- the board's red-check pass over a worker's pull request red on its description alone */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { repositoryPathKey } from "../../plugins/fakes/repository/code-host-repository-path.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { answerChecks } from "../pool-checks/pool-checks.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import { BODY_RERUN_START_MS } from "./body-rerun.ts";
import { failedJob, redFeedback, seedBodyRun } from "./fixture.ts";
import { BODY_CHECKS_PATH } from "./list.ts";
import { LIST_KEPT_MS } from "./read.ts";

const REPOSITORY = "a11ign/agent-org";
const URL_1 = `https://github.com/${REPOSITORY}/pull/1946`;
const HEAD = "fc707690".padEnd(40, "0");
const ENDED = "2026-12-24T20:40:00Z";
const NOW = Date.parse(ENDED) + 1000;

const red = (editedAt: number | null): PullFeedback => ({
  state: "open", feedbackAt: null, authors: [], failedAt: null, conflicting: false, mergeable: true, head: HEAD, approvedAtHead: false, base: "main", files: [], filesComplete: true, pendingRequired: [],
  failing: [], failures: [], ...redFeedback(REPOSITORY, ["test-titles"], editedAt),
});

function world() {
  const host = createFakeCodeHost();
  seedBodyRun(host, REPOSITORY, [failedJob("test-titles", "2026-12-24T20:34:00Z"), failedJob("gate", ENDED)]);
  const clock = { at: NOW };
  const context = { codeHost: host, now: () => clock.at, flakes: { record: () => undefined, view: () => [] }, repliesRead: new Set<string>(), ownLogin: { value: "board" }, store: { get: () => ({ entries: [] }) } } as unknown as PoolContext;
  const entry = { ticket: { key: "A11-1", description: "" }, paths: [], phase: "finished", startedAt: NOW - 60_000, outcome: { kind: "reviewed", prs: [{ repo: "agent-org", url: URL_1 }] }, pullStates: { [URL_1]: "open" } } as unknown as Entry;
  const answer = (editedAt: number | null, over: Partial<Entry> = {}) => answerChecks(context, { ...entry, ...over }, { open: [{ url: URL_1, read: red(editedAt) }] });
  const logReads = () => host.calls.filter((call) => call.startsWith("readCheckLog")).length;
  return { host, clock, answer, logReads };
}

const EDITED = Date.parse("2026-12-24T20:34:21Z");

test("HEY-369: no round, no rerun and no log read for a head edited since it failed, and the pass goes on once the rerun is overdue", async () => {
  const { host, clock, answer, logReads } = world();
  const waiting = await answer(EDITED);
  assert.deepEqual([waiting.feedback, waiting.heads, waiting.withoutRound], [null, {}, {}]);
  assert.deepEqual([host.checksAndClaims.reruns, logReads()], [[], 0]);
  clock.at = NOW + BODY_RERUN_START_MS;
  await answer(EDITED);
  assert.ok(logReads() + host.checksAndClaims.reruns.length > 0, "overdue: the pass goes on");
});

test("HEY-369: a head red on its description and not edited since is handled as before", async () => {
  const { host, answer, logReads } = world();
  await answer(null);
  assert.ok(logReads() + host.checksAndClaims.reruns.length > 0);
});

test("HEY-369: a head waiting for its rerun is read for no reply either", async () => {
  const { host, answer } = world();
  await answer(EDITED, { checkHeads: { [URL_1]: { head: HEAD, step: "round" } } } as Partial<Entry>);
  assert.equal(host.calls.filter((call) => call.startsWith("readReplies")).length, 0);
});

test("HEY-369: the list is read once in the time it is kept, a repository that has none included, and a failed read is not kept", async () => {
  const { host, clock, answer } = world();
  const reads = () => host.repoPaths.asked.length;
  await answer(EDITED);
  await answer(EDITED);
  assert.equal(reads(), 1);
  clock.at += LIST_KEPT_MS;
  host.repoPaths.answers.set(repositoryPathKey(REPOSITORY, BODY_CHECKS_PATH), null);
  await answer(EDITED);
  await answer(EDITED);
  assert.equal(reads(), 3, "a read the host could not answer is asked again");
});
