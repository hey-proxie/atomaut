/**
 * no-token: declaredGhAccount -- the code host is an injected fake and nothing is spawned; only the imports of the pool reach the account
 *
 * @file The reviewer is told the step a pull request is judged against (HEY-323): A11-903's two parts of step 4 were judged as step 3 and blocked for step 3's merged work.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { reviewWords } from "../../../plugins/atomic-reviewer/prompt.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { briefOf } from "../pool-reviewers/pool-reviewers.ts";
import type { ReviewState } from "../reviewer-port/reviewer-port.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";

const PIN = "https://github.com/a11ign/control/pull/224";
const PARTS = ["https://github.com/a11ign/screenreader-worker/pull/203", "https://github.com/a11ign/nvda-speech-stream/pull/15"];
/** The opening of the `Partial:` line both pull requests of A11-903 carry, and how each one's ends. */
const LAST_FINISHED = "Partial: step 3 of 4 is the last step finished (a11ign/control#224, merged: the build pin). This pull request is not step 3: it is part of step 4, whose box comparison and report still run. The other pull request of this run is";
const BODIES = [
  `Refs A11-903\n${LAST_FINISHED} the comparison script in a11ign/nvda-speech-stream#15.\n`,
  `Refs A11-903\n${LAST_FINISHED} the worker fix in a11ign/screenreader-worker#203, which must merge and release first.\n`,
];
const PLAN = [1, 2, 3, 4].map((step) => `### Step ${step} of 4: title ${step}\n\nThe work of step ${step}.\n`).join("\n");

test("HEY-323: each of A11-903's two bodies is judged as a part of step 4, with step 3 told as merged", async () => {
  const [worker, speech] = PARTS;
  const [workerBody, speechBody] = BODIES;
  await assertJudgedAsPartOfStep4(worker, workerBody);
  await assertJudgedAsPartOfStep4(speech, speechBody);
});

test("HEY-323: an ordinary step's pull request is still held to its own step", async () => {
  const [url] = PARTS;
  const brief = await briefOf(holding(url, [1, 2]), url, bodied("Refs A11-903\n\nPartial: step 3 of 4\n"));
  assert.equal(brief.step?.step, 3);
  assert.equal(brief.step?.part, undefined);
  assert.match(brief.step?.section ?? "", /The work of step 3\./);
  const words = reviewWords("gate", brief);
  assert.ok(words.includes("This pull request is step 3 of 4 of its ticket's plan. Review it against that step"));
  assert.ok(!words.includes("- step 3 of 4:"), "step 3 is not listed as merged");
});

async function assertJudgedAsPartOfStep4(url: string, body: string): Promise<void> {
  const brief = await briefOf(holding(url, [1, 2, 3]), url, bodied(body));
  assert.equal(brief.step?.step, 4);
  assert.equal(brief.step?.part, true);
  assert.match(brief.step?.section ?? "", /The work of step 4\./);
  assert.deepEqual(brief.step?.merged?.find(({ step }) => step === 3), { step: 3, prs: [PIN] });
  assert.equal(brief.closing?.word, "refs");
  const words = reviewWords("gate", brief);
  assert.ok(words.includes("one part of step 4 of 4"));
  assert.ok(words.includes(`- step 3 of 4: ${PIN}`));
  assert.ok(words.includes("These steps have merged"));
  assert.ok(!words.includes("The work of step 3."), "step 3's section is not quoted");
}

/** A context whose one run holds `url`, has merged `steps` and has the four-step plan file. */
function holding(url: string, steps: readonly number[]): PoolContext {
  const settings = { plan: "-plan", stateDir: temporaryDirectory("judged-step-") };
  const plans = join(ticketDirectory(settings as unknown as PoolContext["settings"], "A11-903"), "paths");
  mkdirSync(plans, { recursive: true });
  writeFileSync(join(plans, "A11-903-0001-plan.md"), PLAN);
  const record = steps.map((step) => ({ step, of: 4, prs: [step === 3 ? PIN : `https://github.com/a11ign/control/pull/${step}`] }));
  const entry = { ticket: { key: "A11-903", description: "" }, review: [{ repo: "a11ign/x", url }], steps: record };
  return { codeHost: createFakeCodeHost("worker-bot"), settings, store: { get: () => ({ entries: [entry] }) } } as unknown as PoolContext;
}

const bodied = (body: string) => ({ view: { body } }) as unknown as ReviewState;
