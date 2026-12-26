// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are injected fakes; nothing is spawned
/** module: HEY-369 -- a followed pull request red on its description alone: needs you until it is edited, then watched */
import assert from "node:assert/strict";
import { test } from "node:test";
import { laneOf } from "../../mcp/attention/lanes.ts";
import { BODY_RERUN_START_MS } from "../body-checks/body-rerun.ts";
import { failedJob, LIST_TEXT, redFeedback, seedBodyRun } from "../body-checks/fixture.ts";
import { parseBodyChecks } from "../body-checks/list.ts";
import type { BodyCheck } from "../body-checks/list.types.ts";
import { followBoard } from "./fixture.ts";

const FAILED = "2026-12-24T20:34:03Z";
const ENDED = "2026-12-24T20:40:31Z";
const EDITED = Date.parse("2026-12-24T20:34:21Z");
const checks = parseBodyChecks(LIST_TEXT)!.checks;

/** A followed pull request red on `check` and `gate`, its description last edited at `editedAt`. */
async function redOn(check: BodyCheck, editedAt: number | null) {
  const run = await followBoard({ settled: false });
  const steps = check.step === undefined ? [] : [`${check.step} matches`];
  seedBodyRun(run.host, run.repo, [failedJob(check.job, FAILED, steps), failedJob("gate", ENDED)]);
  run.pull.feedback = redFeedback(run.repo, [check.job, "gate"], editedAt);
  run.clock.now = Date.parse(ENDED) + 1000;
  await run.follow();
  await run.sweep();
  return run;
}

const only = <T>(all: readonly T[]): T => {
  assert.equal(all.length, 1);
  return all[0]!;
};

for (const check of checks) {
  test(`HEY-369: red on ${check.job} and not edited needs you, saying what to add to the description`, async () => {
    const red = await redOn(check, null);
    const item = only(red.items());
    assert.equal(laneOf(item), "needs-you");
    assert.ok(item.reason.includes(`is red on its description: ${check.job}`), item.reason);
    assert.ok(item.act.startsWith(`add to the description: ${check.add}; the failed checks then rerun by themselves, with no commit;`), item.act);
    assert.ok(!item.act.includes("push a fix"), item.act);
  });
}

test("HEY-369: edited since it failed is watched with the ticket's words, and needs you again once the rerun is overdue", async () => {
  const run = await redOn(checks[1]!, EDITED);
  const waiting = only(run.items());
  assert.equal(laneOf(waiting), "watching");
  assert.ok(waiting.reason.endsWith("the description was edited; its checks rerun when the run ends"), waiting.reason);
  assert.ok(waiting.act.startsWith("nothing to do: it comes back under needs you if the rerun fails or does not start;"), waiting.act);
  run.clock.now += BODY_RERUN_START_MS;
  await run.sweep();
  const overdue = only(run.items());
  assert.equal(laneOf(overdue), "needs-you");
  assert.ok(overdue.reason.endsWith("; the description was edited, but no rerun started"), overdue.reason);
  assert.ok(overdue.act.startsWith(`rerun_checks(pull: "${run.url}");`), overdue.act);
});

test("HEY-369: a rerun that is red again needs you", async () => {
  const run = await redOn(checks[1]!, EDITED);
  seedBodyRun(run.host, run.repo, [failedJob("test-titles", "2026-12-24T20:41:00Z"), failedJob("gate", "2026-12-24T20:45:00Z")]);
  await run.sweep();
  const item = only(run.items());
  assert.equal(laneOf(item), "needs-you");
  assert.ok(item.reason.includes("is red on its description: test-titles"), item.reason);
});

test("HEY-369: another cause keeps a waiting item in needs you, with the usual act", async () => {
  const run = await redOn(checks[1]!, EDITED);
  run.pull.feedback = { ...run.pull.feedback, conflicting: true };
  await run.sweep();
  const item = only(run.items());
  assert.equal(laneOf(item), "needs-you");
  assert.ok(item.reason.includes("conflicts with") && item.reason.includes("its checks rerun when the run ends"), item.reason);
  assert.ok(item.act.startsWith("push a fix"), item.act);
});

test("HEY-369: edited with another red check needs you, with the usual words and act", async () => {
  const run = await redOn(checks[1]!, EDITED);
  run.pull.feedback = redFeedback(run.repo, ["test-titles", "lint", "gate"], EDITED);
  await run.sweep();
  const item = only(run.items());
  assert.equal(laneOf(item), "needs-you");
  assert.ok(item.reason.endsWith("is red: test-titles, lint, gate"), item.reason);
  assert.ok(item.act.startsWith("push a fix"), item.act);
});

test("HEY-369: a fork's pull request is told to rerun its checks, before an edit and after it, and is never only watched", async () => {
  const run = await redOn(checks[1]!, null);
  run.pull.feedback = { ...run.pull.feedback, fromFork: true };
  await run.sweep();
  assert.ok(only(run.items()).act.includes(`then rerun_checks(pull: "${run.url}"), since a pull request from a fork is not rerun by itself;`), only(run.items()).act);
  run.pull.feedback = { ...run.pull.feedback, bodyEditedAt: EDITED };
  await run.sweep();
  const edited = only(run.items());
  assert.equal(laneOf(edited), "needs-you");
  assert.ok(edited.act.startsWith(`rerun_checks(pull: "${run.url}");`), edited.act);
});

test("HEY-369: a repository with no list of body checks is handled as before", async () => {
  const run = await followBoard({ settled: false });
  run.pull.feedback = redFeedback(run.repo, ["test-titles", "gate"], EDITED);
  await run.follow();
  await run.sweep();
  const item = only(run.items());
  assert.equal(laneOf(item), "needs-you");
  assert.ok(item.reason.endsWith("is red: test-titles, gate"), item.reason);
});
