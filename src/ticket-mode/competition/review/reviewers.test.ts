import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../../lib/temporary-fixture.ts";
import type { Launch, Ran, RunHost } from "../../../ticket-eval/run/run.types.ts";
import { fakeReviewer, liveReviewer } from "./reviewers.ts";

const ENDED: Ran = { status: 0, isTimedOut: false, stdout: "ANSWER: tie", stderr: "" };

const asked = () => ({ folder: temporaryDirectory("atomaut-test-competition-reviewer-"), prompt: "which", maxUsd: 1, timeoutMs: 1000 });

/** What a live reviewer answers when its program ends as `ran`, and how that program was started. */
async function lived(ran: Partial<Ran>) {
  const launches: Launch[] = [];
  const host = { claude: "claude", env: { PATH: "/usr/bin", GH_TOKEN: "kept-out" } } as unknown as RunHost;
  const launch = (each: Launch) => (launches.push(each), Promise.resolve({ ...ENDED, ...ran }));
  const question = asked();
  const said = await liveReviewer(host, { model: "opus", effort: "high" }, launch)(question);
  return { said, env: launches[0].env as Record<string, string | undefined>, folder: question.folder };
}

test("HEY-641: a fake reviewer that fails or runs past its time gives no answer, whatever it printed", async () => {
  const endings: Partial<Ran>[] = [{}, { status: 1 }, { isTimedOut: true }];
  const said = await Promise.all(endings.map((ran) => fakeReviewer("true", () => Promise.resolve({ ...ENDED, ...ran }))(asked())));
  assert.deepEqual(said.map((each) => each.said), ["ANSWER: tie", null, null]);
});

const result = (more: object) => JSON.stringify({ type: "result", result: "ANSWER: tie", total_cost_usd: 0.5, ...more });

test("HEY-641: a live reviewer's error is no answer, and what it cost is still counted", async () => {
  const answered = await lived({ stdout: result({}) });
  const failed = await lived({ stdout: result({ is_error: true }) });
  assert.deepEqual([answered.said.said, failed.said.said, failed.said.usd], ["ANSWER: tie", null, 0.5]);
});

test("HEY-641: a live reviewer is started in the judge's environment, with no token of the board's", async () => {
  const { env, folder } = await lived({});
  assert.equal(env.TMPDIR, folder);
  assert.ok(env.PATH?.startsWith(`${folder}/bin:`), env.PATH);
  assert.notEqual(env.GH_TOKEN, "kept-out");
});
