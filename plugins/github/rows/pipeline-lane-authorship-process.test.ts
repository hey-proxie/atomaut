// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the `gh` here is a stub first on PATH of a spawned sweep; nothing reaches GitHub
/**
 * #3254, #816, #1501, AS A REAL PROCESS: THE SWEEP OVER ONE OPEN PULL REQUEST, with a stub `gh` first on PATH that records its calls and answers from a script.
 *
 * Moved from `src/packaging/pipeline-lane-authorship.test.ts` (A11-160, step 5). `arm-pr`'s refusal is undone one job later unless the sweep, which arms every open PR on the same event, asks the same
 * predicate; the DECISION is core's and the same fixture drives `arm-pr` on the fake code host there. What a process shows is that the real sweep reads its lanes as production does, reaches `gh`
 * THROUGH THE GITHUB PLUGIN, and makes or does not make the arm. It is the plugin's end-to-end test.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BOT, CARVED_OUT, casesFor, LEADS, MANAGERS_BARE, MANAGERS_BOT, REPO, WORKERS, WORKFLOW, writeLaneHost } from "./pipeline-lane-authorship.test.support.ts";
import { inProcessSweep } from "./sweep-drive.test.support.ts";

const scratch = mkdtempSync(join(tmpdir(), "pipeline-lane-sweep-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
process.env.ATOMAUT_HOST = writeLaneHost(scratch);
const sweep = await inProcessSweep();
const { authorshipVerdict } = await import("../../../src/ownership/lane-ownership.ts");

/**
 * The sweep over ONE open PR (#7) that `author` opened, touching `files`, whose branch is at `tip`.
 */
const driveSweep = (author: string, files: string[], tip = "abc123") => sweep(REPO, casesFor({ author, files, tip }));

test("#816: the SWEEP refuses the managers App's login in both spellings", () => {
  const assertRefusedByRulingSeven = (author: string): void => {
    const out = driveSweep(author, [WORKFLOW]);
    assert.equal(out.merged, false, out.said);
    assert.match(out.said, /#1756 Ruling item 7/);
  };
  for (const author of [MANAGERS_BOT, MANAGERS_BARE]) assertRefusedByRulingSeven(author);
  assert.equal(driveSweep(BOT, [WORKFLOW]).merged, true);
});

test("#3254 (3) POSITIVE CONTROLS at the sweep: the workers login, and a leads PR off the pipeline, ARE armed", () => {
  for (const [author, files] of [[WORKERS, [WORKFLOW]], [LEADS, ["README.md"]], [LEADS, [CARVED_OUT]]] as const) {
    const out = driveSweep(author, [...files]);
    assert.equal(out.merged, true, `${author} ${files}: ${out.said}`);
  }
});

test("#1501: the SWEEP refuses the same head that is not the tip, and arms the same PR when it is", () => {
  const stale = driveSweep(WORKERS, ["README.md"], "def456");
  assert.equal(stale.merged, false, stale.said);
  assert.match(stale.said, /GITHUB'S HEAD IS NOT THE BRANCH TIP/);
  assert.equal(driveSweep(WORKERS, ["README.md"]).merged, true);
});

test("the owner of a lane that is not review-only is clear without the changed files being read, so a refused read cannot hold it", () => {
  const run = (args: string[]): string => assert.fail(`nothing is asked, and ${args.join(" ")} was`);
  const lanes = { lanes: [{ lane: "docs", owner: "ceo", branchPrefixes: ["ceo/"], paths: ["docs/"], why: "docs" }] };
  assert.deepEqual(authorshipVerdict({ number: "7", repo: REPO, author: LEADS, run, lanes }), { kind: "clear" });
});
