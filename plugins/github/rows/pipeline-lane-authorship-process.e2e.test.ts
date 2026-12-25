// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the `gh` here is a stub first on PATH of a spawned sweep; nothing reaches GitHub
/**
 * #3254, #816, #1501, THE SWEEP OVER ONE OPEN PULL REQUEST, with a stub `gh` first on PATH that records its calls and answers from a script.
 *
 * Moved from `src/packaging/` (A11-160, step 5). The sweep runs as a real program, once, with a `gh` script first on PATH.
 */
/** THE SWEEP AS A PROCESS, once: the real program reads its lanes through the host file and reaches `gh` through the GitHub plugin. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { casesFor, LEADS, REPO, WORKFLOW, writeLaneHost } from "./pipeline-lane-authorship.test.support.ts";
import { processSweep } from "../../../src/pulls/auto-arm-sweep-process.test.support.ts";

const scratch = mkdtempSync(join(tmpdir(), "pipeline-lane-sweep-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const hostFile = writeLaneHost(scratch);

/**
 * The sweep over ONE open PR (#7) that `author` opened, touching `files`, whose branch is at `tip`.
 */
const driveSweep = (author: string, files: string[], tip = "abc123") => processSweep(REPO, casesFor({ author, files, tip }), { ATOMAUT_HOST: hostFile });

test("#3254 (2): the SWEEP, a second unattended door that arms, refuses the leads-login pipeline PR arm-pr refused", () => {
  const out = driveSweep(LEADS, [WORKFLOW]);
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SKIPPED/);
  assert.match(out.said, /#1756 Ruling item 7/);
});
