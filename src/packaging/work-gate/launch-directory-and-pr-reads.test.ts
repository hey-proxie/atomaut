/** The directory the ready-row order launches in, and the reads that feed the gate's pull-request list: its fields, its pages and its refusals. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { primaryLaunchRefusal } from "../../board-snapshot/on-disk/launch-check.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { forgetRefusedReads } from "../../ticket-port/rows-by-label.ts";

afterEach(() => forgetActivation());

beforeEach(() => forgetRefusedReads());

/** The order must not name the primary checkout, and it must name some other directory: an order that names nothing sends the engineer to ask a human. */
const HOST_REPOS = "/home/agent/repos";

const HOST_PRIMARY = `${HOST_REPOS}/a11y-witness`;

/**
 * The host as `launchGate` reads it: the primary's `.git` is a DIRECTORY, and any other checkout under the
 * repos directory is a linked worktree whose `.git` is a FILE. Every direct child counts as a checkout so a
 * named directory the fixture had never heard of is judged, not waved through as "outside any checkout"
 * (`launchCheckoutOf` returns null there and `primaryLaunchRefusal` then says nothing).
 */
const HOST_FS = {
  exists: (path: string) => /^\/home\/agent\/repos\/[^/]+\/\.git$/.test(path),
  isDirectory: (path: string) => path === `${HOST_PRIMARY}/.git`,
  read: () => "",
};

test("#2237: POSITIVE CONTROL -- the same decider DOES refuse the primary, so the acceptance above can go red", () => {
  const refusal = primaryLaunchRefusal("row-claim", { cwd: HOST_PRIMARY, fs: HOST_FS });
  assert.match(refusal ?? "", /^row-claim: REFUSED -- launched from \/home\/agent\/repos\/a11y-witness, which is not a linked worktree/);
  assert.equal(primaryLaunchRefusal("row-claim", { cwd: `${HOST_REPOS}/role-worker-tooling`, fs: HOST_FS }), null);
});
