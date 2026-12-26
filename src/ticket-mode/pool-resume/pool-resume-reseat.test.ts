// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock, the fleet job service and the restart reads are injected; the pool is driven over fakes and nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { replace, type Entry } from "../queue/queue-entries-and-outcomes.ts";
import { herdrThroughClient } from "../pool/pool-herdr.ts";
import type { ExecAsync } from "../pool/pool-herdr.types.ts";
import { createOutsideClient } from "../outside-calls/outside-client.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { T0, createdWith, restartIdle, liveRuns } from "./pool-resume-fixture.ts";
import type { FakeHerdr, CreateAnswer, ExecFailure } from "./pool-resume-reseat.types.ts";

/** The board's wait before its first retry of a run that crashed on a transient failure (`crash-retry.ts`). */
const FIRST_RETRY_MS = 30_000;

/** A pass after the one that queued the retry: the queued run is started in it. */
const NEXT_PASS_MS = 1_000;

/**
 * One live run whose herdr calls go through the one outside client, over the fixture's fake herdr, with each `workspace create` answered as `create.answer` says: by the fake, cut at its bound as a herdr that
 * never answers is, or refused by herdr for a reason that is not transient (after a person stops the run, for `stopped`), as `answer` says after the first. The run has taken the `fallbacks` given (A11-494). Then herdr restarts and restores its pane without its
 * environment, its agent idle at its prompt, and one pass runs.
 */
async function reseatWithCreate(answer: "fake" | "cut" | "refused" | "stopped", fallbacks?: Entry["fallbacks"]) {
  const create = { answer: "fake" as typeof answer, stop: () => {} };
  const fake: FakeHerdr = { run: () => assert.fail("herdr called before the fixture") };
  const exec: ExecAsync = async (_file, arguments_) => {
    const creating = arguments_.includes("workspace") && arguments_.includes("create");
    const answered = creating ? createAnswer(create) : undefined;
    if (answered !== undefined) return answered;
    return fakeHerdrAnswer(fake, arguments_);
  };
  const herdrAsync = herdrThroughClient({ outside: createOutsideClient({ ledger: createCallLedger(() => T0), sleep: async () => undefined }), exec, echo: false });
  const run = await liveRuns(["NBF-1"], { herdrAsync }, (herdr) => { fake.run = herdr.run; });
  const before = createdWith(run.herdr.calls).length;
  if (fallbacks !== undefined) run.store.set(replace(run.store.get(), "NBF-1", (entry) => ({ ...entry, fallbacks })));
  create.stop = () => run.pool.stop("NBF-1");
  create.answer = answer;
  await restartIdle(run);
  return { run, before, create };
}

/** What herdr answers a `workspace create` with, as the answer of `create` says: undefined for the fake's own answer, a call cut at its bound, or a refusal, after `create.stop` for `stopped`. */
function createAnswer(create: Readonly<CreateAnswer>): Awaited<ReturnType<ExecAsync>> | undefined {
  if (create.answer === "fake") return undefined;
  if (create.answer === "cut") return { status: null, stdout: "", stderr: "spawn herdr ETIMEDOUT", spawnError: "spawn herdr ETIMEDOUT", signal: "SIGTERM" };
  if (create.answer === "stopped") create.stop();
  return { status: 1, stdout: "", stderr: "{\"error\":{\"code\":\"invalid_cwd\"}}\n", signal: null };
}

function fakeHerdrAnswer(fake: FakeHerdr, arguments_: readonly string[]): Awaited<ReturnType<ExecAsync>> {
  try {
    return { status: 0, stdout: fake.run([...arguments_]), stderr: "", signal: null };
  } catch (error) {
    return { status: 1, stdout: "", stderr: String((error as ExecFailure).stderr ?? (error as Error).message), signal: null };
  }
}

test("A11-436: a reseat whose new workspace herdr never answers ends crashed with the board's retry scheduled, as a failed first start does, and the board starts it again with no person", async () => {
  const { run, before, create } = await reseatWithCreate("cut");
  const crashed = run.entry("NBF-1");
  assert.equal(crashed.outcome?.kind, "crashed", "its workspace was closed, so the run cannot carry on where it was");
  assert.deepEqual(crashed.crashRetry, { count: 1, retryAt: run.now() + FIRST_RETRY_MS }, "a transient failure: the board's retry is scheduled, not a person's");
  create.answer = "fake";
  await run.advance(FIRST_RETRY_MS);
  await run.advance(NEXT_PASS_MS);
  assert.ok(createdWith(run.herdr.calls).length > before, "started again in a new workspace by the board");
  assert.notEqual(run.entry("NBF-1").outcome?.kind, "crashed");
});

test("A11-436, A11-494: a reseat whose new workspace herdr refuses for a reason that is not transient gets the ticket's one automatic retry; with it used, it stays crashed for a person", async () => {
  const refused = await reseatWithCreate("refused");
  const fresh = refused.run.entry("NBF-1");
  assert.deepEqual([fresh.outcome?.kind, fresh.crashRetry?.fallback, fresh.crashRetry?.count], ["crashed", true, 0]);
  const { run } = await reseatWithCreate("refused", ["failed-retry"]);
  assert.deepEqual([run.entry("NBF-1").outcome?.kind, run.entry("NBF-1").crashRetry], ["crashed", undefined]);
});

test("A11-494: a person who stops a run while its reseat starts keeps the stop: a failed start does not overwrite it, and nothing retries it", async () => {
  const { run } = await reseatWithCreate("stopped");
  assert.deepEqual([run.entry("NBF-1").outcome?.kind, run.entry("NBF-1").crashRetry], ["stopped", undefined]);
});
