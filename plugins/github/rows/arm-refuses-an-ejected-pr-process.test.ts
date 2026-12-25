// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the `gh` here is a stub first on PATH of a spawned sweep; nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import { casesFor, CONTROLS, REPO } from "./arm-refuses-an-ejected-pr.test.support.ts";
import { inProcessSweep } from "./sweep-drive.test.support.ts";

const sweep = await inProcessSweep();
/** The sweep's decision is tested in core on the fake code host; this shows the sweep reads the queue's timeline as the plugin does; `ejection` is the queue read, or "fail". */
const driveSweep = (ejection: unknown) => sweep(REPO, casesFor(ejection));

function assertSweepArms(name: string, fixture: unknown) {
  const out = driveSweep(fixture);
  assert.equal(out.merged, true, `${name}: ${out.said}`);
  assert.match(out.said, /SWEEP: #3460 /);
}

test("#3487 (2)(3) sweep CONTROLS, as a process: every changed fixture IS armed", () => {
  for (const [name, fixture] of Object.entries(CONTROLS)) assertSweepArms(name, fixture);
});

test("#3487 (4) sweep, as a process: a refused queue read arms nothing and is reported as a lookup that failed", () => {
  const out = driveSweep("fail");
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SWEEP: #3460 SKIPPED -- could not read #3460's merge-queue history/);
  assert.equal(out.status, 1, "the sweep's existing `could not arm` code: inconclusive, never fine");
});
