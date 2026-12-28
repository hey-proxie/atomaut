/**
 * The "a host sends no numbers" rule (HEY-295): what its file says. What Grafana raises from it is in `silence-rule.host.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { MONITORING_DIR } from "./journal.ts";
import type { RuleGroupsFile } from "./silence-rule.types.ts";

const file = readFileSync(join(MONITORING_DIR, "grafana/provisioning/alerting/host-silent.yaml"), "utf8");
const [rule] = (parse(file) as RuleGroupsFile).groups[0]?.rules ?? [];

test("the rule fires for a host whose numbers are over 600 s old, looking 7 days back, and is silent with no data", () => {
  assert.equal(rule?.data[0]?.model.expr, "max by (host) (time() - tlast_over_time(host_load1[7d]))");
  assert.deepEqual(rule.data[1]?.model.conditions?.[0]?.evaluator, { type: "gt", params: [600] });
  assert.deepEqual(rule.labels, { rule: "host-silent", unit: "monitoring-tunnel", kind: "host-silent" });
  assert.deepEqual([rule.noDataState, rule.execErrState], ["OK", "Error"]);
  assert.equal(rule.annotations.summary, "No numbers from {{ $labels.host }} for 10 minutes: its tunnel, its Vector or the host is down");
});
