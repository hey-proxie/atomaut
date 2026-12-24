// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** module: HEY-363 -- a feedback round queued only for requested changes ends with no worker once the head is approved */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { blockedAt50, EDITED, holdSlots, KEY, queuedBoard, rules, watch } from "../pool/standoff/body-change-fixture.ts";
import { logOf } from "../queue/run-log.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

type Run = Awaited<ReturnType<typeof queuedBoard>>;

const dropsOf = (run: Run) => run.events().filter((event) => event.kind === "round-dropped");

/** Edits the body of `run`, restarts its review and has the reviewer approve. */
async function approveEdited(run: Run): Promise<void> {
  Object.assign(run.pull, { body: EDITED });
  await run.ask({ restart: true });
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  rules(run, "APPROVED", 200);
  await run.pool.reviewNewHeads();
}

test("HEY-363: the approval of the re-review drops the queued round with no worker", async () => {
  const run = await queuedBoard();
  await approveEdited(run);
  const lines = await boardLogOf(() => watch(run));
  assert.match(lines.join("\n"), /NBF-1: the reviewer approved .* at h1, so the round queued for its requested changes ended without a worker/);
  assert.equal(run.entry().phase, "finished");
  assert.equal(run.entry().feedback, undefined);
  assert.equal(run.events().some((event) => event.kind === "started"), false);
  assert.deepEqual(dropsOf(run).map((event) => event.kind === "round-dropped" && [event.cause, event.approved]), [["feedback", [{ url: run.url, head: "h1" }]]]);
});

test("HEY-363: a re-review that still requests changes leaves the round", async () => {
  const run = await queuedBoard();
  Object.assign(run.pull, { body: EDITED });
  await run.ask({ restart: true });
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  rules(run, "CHANGES_REQUESTED", 200);
  await run.pool.reviewNewHeads();
  await watch(run);
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(dropsOf(run), []);
});

testEach("HEY-363: a round that answers more than the block stays", [
  { name: "a Decisions change joined it", over: { decisions: true } },
  { name: "a Respond joined it", over: { asked: true } },
], async ({ over }: { over: Partial<Entry> }) => {
  const run = await queuedBoard();
  await approveEdited(run);
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: [{ ...run.entry(), ...over }] });
  await watch(run);
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(dropsOf(run), []);
});

test("HEY-363: a round that also answers a conflict is not marked, and stays", async () => {
  const run = await queuedBoard({}, { feedback: { conflicting: true } });
  await approveEdited(run);
  await watch(run);
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(dropsOf(run), []);
});

test("HEY-363: a round that also answers a red check is not marked", async () => {
  const run = await blockedAt50({});
  await rerunOfRedCheck(run);
  Object.assign(run.pull, { feedback: redGate(Date.now() + 60_000) });
  holdSlots(run);
  await watch(run);
  const rounds = logOf(run.fixture.store.get(), KEY).filter((event) => event.kind === "round");
  assert.match(String(run.fixture.store.get().entries[0]?.feedback), /gate/);
  assert.deepEqual(rounds.map((round) => "blocks" in round), [false]);
});

const redGate = (failedAt: number) => ({ failing: ["gate"], failures: [{ name: "gate", detailsUrl: "https://github.com/a11ign/nbl-ui-netbox/actions/runs/1/job/2" }], failedAt });

/** Has the board of `run` see its head's check red with no review to answer, so that it reruns the check once before a worker is asked. */
async function rerunOfRedCheck(run: Awaited<ReturnType<typeof blockedAt50>>): Promise<void> {
  const { reviews } = run.pull;
  Object.assign(run.pull, { reviews: [], feedback: redGate(40) });
  await watch(run);
  Object.assign(run.pull, { reviews });
}

test("HEY-363: a second open pull request that is not approved keeps the round", async () => {
  const run = await queuedBoard();
  await approveEdited(run);
  const second = run.host.seedPull(run.repo, 12, { head: "h2", body: "Refs NBF-1\n", settled: true, trust: "inside" }).url;
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: [{ ...run.entry(), review: [...(run.entry().review ?? []), { repo: "nbl-ui-netbox", url: second }] }] });
  await watch(run);
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(dropsOf(run), []);
});

test("HEY-363: a person's standing request for changes keeps the round, whatever the reviewer says", async () => {
  const run = await queuedBoard();
  Object.assign(run.pull, { reviews: [{ author: "ann", state: "CHANGES_REQUESTED", commit: "h1", at: 10, body: "Rename it." }, ...run.pull.reviews] });
  await approveEdited(run);
  await watch(run);
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(dropsOf(run), []);
});

test("HEY-363: reviews that cannot be read keep the round", async () => {
  const run = await queuedBoard();
  await approveEdited(run);
  failFreshReads(run);
  const lines = await boardLogOf(() => watch(run));
  assert.match(lines.join("\n"), /the reviews of .* could not be read .*its queued round stays/);
  assert.equal(run.entry().phase, "queued");
  assert.deepEqual(dropsOf(run), []);
});

/** Makes the code `host` of a run answer no fresh read of a pull request's reviews. */
function failFreshReads({ host }: Run): void {
  const read = host.readReviewState.bind(host);
  Object.assign(host, { readReviewState: async (url: string, options?: { fresh?: boolean }) => (options?.fresh === true ? null : read(url, options)) });
}
