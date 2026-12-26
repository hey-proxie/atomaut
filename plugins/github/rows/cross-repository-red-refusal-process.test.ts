// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` the sweep starts here is answered in this process; nothing reaches GitHub
/**
 * agent-org#992, THE SWEEP OVER ONE OPEN LAB PULL REQUEST WHOSE CROSS-REPO LEG FAILS on a test file the newest trunk run passed, with `gh` answering from its arguments.
 * The real start is in `cross-repo-red-refusal-process.e2e.test.ts`.
 *
 * Moved from `src/packaging/cross-repository-red/cross-repository-red-refusal.test.ts` (A11-160, step 5). The sweep's DECISIONS are core's and its tests run on the fake code host; what these show is that the sweep
 * reaches `gh` THROUGH THE GITHUB PLUGIN: it reads the head's check runs, the leg's failed log and the trunk's runs and jobs as the plugin reads them, and posts or does not post the once-only comment.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { crossRepositoryRedMarker } from "../../../src/pulls/cross-repository-red.ts";
import { FILES, LAB } from "../../../src/packaging/fixtures/cross-repository-red-world.ts";
import { answeringPrograms } from "../../../src/lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../../src/lib/stand-ins/stand-in-programs.test.support.types.ts";
import { asProgram, inProcess } from "../../../src/lib/stand-ins/in-process-command.test.support.ts";
import { runSweep } from "../../../src/pulls/auto-arm-sweep-program.ts";
import { actionsOf, ghSays } from "./cross-repository-red-refusal.test.support.ts";
import type { Lab81 } from "./cross-repository-red-refusal.test.support.types.ts";

const SWEEP = new URL("../../../src/pulls/auto-arm-sweep.ts", import.meta.url);

/**
 * The sweep over the one open lab PR (#81): what it said, its exit status, whether it merged, and the comments it posted.
 * @param world the pull request's body and the comment it already carries
 */
async function driveSweep(world: Lab81) {
  const calls: string[] = [];
  const gh: StandIn = ({ file, args }) => (file === "gh" ? (calls.push(args.join(" ")), ghSays(args, world)) : undefined);
  const ran = await answeringPrograms(gh, () => inProcess(asProgram(SWEEP, [], () => runSweep()), { GITHUB_REPOSITORY: LAB }));
  return { said: ran.stdout + ran.stderr, status: ran.status, ...actionsOf(calls) };
}

test("#992 (5) sweep, its entry run here: lab#81's reading is SKIPPED naming the files, nothing is merged, one comment is posted", async () => {
  const out = await driveSweep({});
  assert.equal(out.merged, false, out.said);
  assert.match(out.said, /SWEEP: #81 SKIPPED -- the cross-repo leg of #81 fails on 2 test files/);
  assert.equal(out.status, 0, "a PR waiting on a declaration is not an arming failure, as a hold is not");
  assert.equal(out.commented.length, 1, out.said);
  assert.match(out.commented[0], /arm-refused: cross-repo-red /);
});

test("#992 (5) sweep, as a process: a tick that finds the marker already on the PR posts nothing more, and a changed file set is said afresh", async () => {
  const once = await driveSweep({ existingComment: `${crossRepositoryRedMarker(FILES)}\nNot armed` });
  assert.equal(once.merged, false, once.said);
  assert.equal(once.commented.length, 0, once.said);
  const changed = await driveSweep({ existingComment: crossRepositoryRedMarker([FILES[0]]) });
  assert.equal(changed.commented.length, 1, changed.said);
});
