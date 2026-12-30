/** Tests of `rule-files.ts`. */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import test from "node:test";

import { at,REPO, TOOL_ROOT } from "../../packaging/row-claim/row-claim-stale-rule.test.support.ts";
import { ruleDirectoryOf,ruleFiles } from "./rule-files.ts";

test("#1014: the rule-file list is DERIVED from row-claim's own import closure, not typed", () => {
  const derived = ruleFiles(resolve(TOOL_ROOT, "src/row-claim.ts"), REPO);
  assert.ok(derived.includes(at("src/row-claim/row-claim-program.ts")), "the module the entry starts holds the claim, so a stale copy of it is a stale rule");
  assert.ok(derived.includes(at("src/row-claim.ts")), "the entry itself");
  assert.ok(derived.includes(at("src/row-claim/held-row/own-pr-health-rule.ts")),
    "and the module whose replacement by #989/#1012 produced half the refusal this row was filed for");
  assert.ok(derived.length >= 5,
    `expected the rule modules beside row-claim.ts, got ${derived.length}: ${derived.join(", ")}`);
  assert.ok(derived.every((f) => [at("src/row-claim.ts"), at("src/row-claim/row-claim-program.ts")].includes(f) || f.startsWith(at("src/row-claim/"))),
    "and NOTHING else -- the closure reaches merge-guard.ts and board-snapshot.ts, real dependencies of "
    + "the TOOL whose movement says nothing about whether the RULE changed. Folding those in would make "
    + "this the blanket staleness refusal the row rules out");
});

test("#3041: the rule directory is the one BESIDE the entry, whatever the layout", () => {
  assert.equal(ruleDirectoryOf("/r/src/row-claim.ts", "/r"), "src/row-claim/");
  assert.equal(ruleDirectoryOf("/r/packages/agent-org/src/row-claim.ts", "/r"), "packages/agent-org/src/row-claim/");
});
