/** Tests of `installed-copy.ts`. */
import assert from "node:assert/strict";
import test from "node:test";

import { PNPM_DIR, SHA } from "../../packaging/row-claim/row-claim-stale-rule-installed.test.support.ts";
import { installedLayoutOf } from "./installed-copy.ts";

test("#3188: installedLayoutOf reads the sha off pnpm's directory and says 'not installed' for a checkout", () => {
  assert.deepEqual(installedLayoutOf(`/c/${PNPM_DIR}/src/row-claim.ts`),
    { installed: true, sha: SHA, packageRoot: `/c/${PNPM_DIR}` });
  assert.equal(installedLayoutOf("/r/src/row-claim.ts").installed, false);
  assert.equal(installedLayoutOf("/r/packages/agent-org/src/row-claim.ts").installed, false);
});
