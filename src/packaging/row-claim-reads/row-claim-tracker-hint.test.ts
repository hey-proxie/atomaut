import assert from "node:assert/strict";
import { mkdtempSync, readFileSync,rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";

import { CLAIM_REFUSED_KIND } from "../../failures/failure-ledger.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { recordClaimRefusal } from "../../row-claim/claim-refusal-and-check-logs.ts";
import { fetchLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import { PROJECT, refuseRead } from "./row-claim-tracker-hint.test.support.ts";

afterEach(() => forgetActivation());

const SCRATCH = mkdtempSync(join(tmpdir(), "row-claim-tracker-hint-"));

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

/** The message the claim throws when the row read is refused, or "" when the read succeeds. */
function refusalOfRowRead(): string {
  try {
    fetchLabels(1538, { repo: "a11ign/a11ign", declaration: PROJECT });
    return "";
  } catch (error) {
    return (error as Error).message;
  }
}

test("#1562 (7) the 404 stays claim-refused: GitHub answers 404 for a token that cannot see a repository too, so it is not a guard working", () => {
  const logPath = join(SCRATCH, "404.ledger");
  refuseRead(Object.assign(new Error("Command failed: gh api\ngh: Not Found (HTTP 404)"), { status: 1, stderr: "gh: Not Found (HTTP 404)" }));
  recordClaimRefusal(refusalOfRowRead(), { logPath, now: Date.UTC(2026, 9, 16, 9, 0) });
  const [kind] = readFileSync(logPath, "utf8").split("\t", 1);
  assert.equal(kind, CLAIM_REFUSED_KIND);
});
