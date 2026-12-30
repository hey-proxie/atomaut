/**
 * HEY-265: a worker may mark a finding with a severity and a step, and a bad mark never loses the finding
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { parseFindings } from "./found.ts";

const PULL = "https://github.com/hey-proxie/atomaut/pull/7";
const read = (marks: Record<string, unknown>) => parseFindings(JSON.stringify([{ title: "a defect", description: "d", ...marks }]), "HEY-1");

test("HEY-265: a severity and a step are read, and are left out when the worker gives none", () => {
  const { findings, skipped } = read({ severity: "silent-failure", step: { after: PULL, needs: "installed" } });
  assert.deepEqual(findings, [{ title: "a defect", description: "d", existing: null, escalation: null, severity: "silent-failure", step: { after: PULL, needs: "installed" } }]);
  assert.deepEqual(skipped, []);
  assert.deepEqual(read({ severity: null, step: null }), { findings: [{ title: "a defect", description: "d", existing: null, escalation: null }], skipped: [] });
});

test("HEY-265: a bad severity or step is said, and the finding is read as not marked", () => {
  const { findings, skipped } = read({ severity: "urgent", step: { after: "#7", needs: "merged" } });
  assert.deepEqual(findings, [{ title: "a defect", description: "d", existing: null, escalation: null }]);
  assert.equal(skipped.length, 2);
  assert.match(skipped[0], /^finding 1 of HEY-1 has a severity that is not one of defect, silent-failure, follow-up, docs: read as not marked level=info$/);
  assert.match(skipped[1], /has a step that is not .*: read as not marked level=info$/);
});

test("HEY-318: the repository a finding is about is read as owner/name or clone key, and any other shape is said and read as not given", () => {
  assert.equal(read({ repository: "hey-proxie/atomaut" }).findings[0].repository, "hey-proxie/atomaut");
  assert.equal(read({ repository: "agent-org" }).findings[0].repository, "agent-org");
  const { findings, skipped } = read({ repository: "https://github.com/hey-proxie/atomaut" });
  assert.deepEqual(findings, [{ title: "a defect", description: "d", existing: null, escalation: null }]);
  assert.deepEqual(skipped, ["finding 1 of HEY-1 has a repository that is not an owner/name or a clone key: read as not marked level=info"]);
});

test("a dropped finding's line states no level, so it is still counted as an error", () => {
  const { findings, skipped } = read({ description: "" });
  assert.deepEqual(findings, []);
  assert.equal(skipped.length, 1);
  assert.match(skipped[0], /: dropped$/);
});
