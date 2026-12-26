// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: every program is answered here, and the `gh` calls are counted as they are asked.
/**
 * agent-org#1145: A READ AFTER A HOLD IS RELEASED IN A CHILD PROCESS IS ASKED OF GITHUB AGAIN.
 *
 * `releaseHoldViaModule` runs `pr-hold.ts --release` in a child process, and that child's `gh` writes are invisible to the read memo, which forgets only the
 * writes `defaultRun` makes itself. So a read of the same pull request later in the tick was answered from memory, from before the release. Pinned through
 * `defaultRun` with every program answered here; the parent's read is told apart by its argv.
 */
import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { defaultRun, holdReadMemo, releaseReadMemo } from "../../work-gate/reads/read-memo-and-exit.ts";
import { releaseHoldViaModule } from "../../work-gate/org-health.ts";

const calls: string[] = [];
const labelReads = { isUnreadable: false };
const answering = { restore: () => {} };

/** The release's child process makes its own calls; here it is the `node` the parent asks for, the `file` that is not `gh`, which fails where the labels cannot be read. A `gh` call is logged with its `args` and the repository its `env` names. */
const programs: StandIn = ({ file, args, env }) => {
  if (file !== "gh") return { status: labelReads.isUnreadable ? 1 : 0 };
  calls.push(`${env.GH_REPO ?? ""}|${args.join(" ")}`);
  return { stdout: args.includes("labels") ? '{"labels":[]}\n' : `answer-${calls.length}\n` };
};

beforeEach(() => {
  calls.length = 0;
  labelReads.isUnreadable = false;
  answering.restore = standInForFile(programs);
});

afterEach(() => {
  releaseReadMemo();
  answering.restore();
});

const PR = 4242;
const READ = ["pr", "view", String(PR), "--json", "number,title"];
/** How many of the calls the stub logged are THIS read: the child's `pr view ... --json labels` is not, and nor is any other call of the release. */
const readsOfPr = () => calls.filter((line) => line.endsWith(READ.join(" "))).length;

test("a read after a hold is released in a child process is asked of GitHub again (control: with no release between the reads, one)", () => {
  holdReadMemo();
  defaultRun(READ);
  defaultRun(READ);
  assert.equal(readsOfPr(), 1, "control: the memo answers the second read");

  assert.equal(releaseHoldViaModule(PR, "ceo"), true, "the release exits 0 here, so this is the success path");
  defaultRun(READ);
  assert.equal(readsOfPr(), 2, "the read after the release is asked of GitHub, not answered from before it");
});

test("a release that exits non-zero still forgets the memo, since it may have written the label before it failed", () => {
  holdReadMemo();
  defaultRun(READ);
  labelReads.isUnreadable = true;

  assert.equal(releaseHoldViaModule(PR, "ceo"), false, "the child cannot read the labels, so the release fails");
  defaultRun(READ);
  assert.equal(readsOfPr(), 2, "the read after a failed release is asked of GitHub too");
});
