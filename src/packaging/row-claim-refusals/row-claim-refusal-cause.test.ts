import assert from "node:assert/strict";
import { readFileSync,rmSync } from "node:fs";
import { join } from "node:path";
import { after, afterEach, test } from "node:test";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { recordClaimRefusal } from "../../row-claim/claim-refusal-and-check-logs.ts";
import { ghThatRefuses, RATE,refusalOf } from "./row-claim-refusal-cause.test.support.ts";

const SCRATCH = temporaryDirectoryForFile("row-claim-refusal-cause-");

after(() => rmSync(SCRATCH, { recursive: true, force: true }));

afterEach(() => forgetActivation());

const NOW = Date.UTC(2026, 9, 12, 22, 0);

/**
 * A ledger path of the test's own, so each test reads back only the line it wrote.
 * @param name the test's own name for its ledger file
 */
const ledgerFor = (name: string): string => join(SCRATCH, `${name}.ledger`);

test("POSITIVE CONTROL: the failure ledger line carries the cause", () => {
  const logPath = ledgerFor("rate-limit");
  recordClaimRefusal(refusalOf(ghThatRefuses(RATE)), { logPath, now: NOW });
  const lines = readFileSync(logPath, "utf8").split("\n").filter((line) => line !== "");
  assert.equal(lines.length, 1, "one refusal, one ledger line");
  assert.match(lines[0], /claim-guard-held/, "a rate-limited read is one outage, the guard working (agent-org#1262)");
  assert.match(lines[0], /rate limit/, lines[0]);
});

test("NEGATIVE CONTROL: with gh silent, the refusal and the ledger line read as they did before", () => {
  const refusal = refusalOf(ghThatRefuses(""));
  const first = refusal.split("\n", 1)[0];
  assert.ok(
    first.startsWith("row-claim: could not read issue #1246 from a11ign/agent-org -- refusing to guess whether it is claimed. Command failed: "),
    first,
  );
  assert.doesNotMatch(first, /gh said/);
  const logPath = ledgerFor("silent");
  recordClaimRefusal(refusal, { logPath, now: NOW });
  const line = readFileSync(logPath, "utf8").split("\n").find((entry) => entry !== "") ?? "";
  assert.doesNotMatch(line, /gh said/);
  assert.match(line, /could not read issue #1246 from a11ign\/agent-org -- refusing to guess whether it is claimed\. Command failed: /);
});
