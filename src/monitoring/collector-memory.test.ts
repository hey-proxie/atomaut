/**
 * The collector's memory in Grafana (HEY-542): what the rule's file and the panel say. What Grafana raises from them is in `collector-memory.host.test.ts`, and what Vector sends in `vector.host.test.ts`.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parse } from "yaml";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { MemoryPanel, MetricsSink } from "./collector-memory.types.ts";
import { dashboardFile, queriedBy } from "./dashboard-queries.test.support.ts";
import { MONITORING_DIR, secretPatterns } from "./journal.ts";
import { vectorConfig } from "./render.ts";
import type { RuleGroupsFile } from "./silence-rule.types.ts";
import type { RenderedConfig, SourcedTransform } from "./vector.host.types.ts";

const file = readFileSync(join(MONITORING_DIR, "grafana/provisioning/alerting/collector-memory.yaml"), "utf8");
const [rule] = (parse(file) as RuleGroupsFile).groups[0]?.rules ?? [];
const dashboard = dashboardFile("hosts-and-failures.json");
const panel = dashboard.panels.find(({ title }) => title?.startsWith("Log collector memory")) as unknown as MemoryPanel;
const vector = parse(vectorConfig("/data", secretPatterns())) as RenderedConfig & MetricsSink;

/** The metrics of the collector's memory that the rendered `vector.yaml` sends. */
function sent(): string[] {
  const { source } = vector.transforms.collector_memory_figures as SourcedTransform;
  assert.ok(vector.sinks.metrics.inputs.includes("collector_memory_metrics"));
  return source.matchAll(/"name": "(collector_memory_\w+)"/g).map(([, name]) => `host_${name}`).toArray();
}

test("the rule fires above 85% of the limit, on the highest use of 5 minutes, and is silent with no figure", () => {
  assert.equal(rule?.data[0]?.model.expr, "max by (host) (max_over_time(host_collector_memory_bytes[5m])) / max by (host) (last_over_time(host_collector_memory_limit_bytes[5m]))");
  assert.deepEqual(rule.data[1]?.model.conditions?.[0]?.evaluator, { type: "gt", params: [0.85] });
  assert.deepEqual(rule.labels, { rule: "collector-memory", unit: "monitoring-vector", kind: "collector-memory" });
  assert.deepEqual([rule.noDataState, rule.execErrState], ["OK", "Error"]);
});

test("every figure the panel and the rule read is one that vector.yaml sends, and the panel reads all three", () => {
  const read = queriedBy(dashboard).filter((name) => name.startsWith("host_collector_"));
  assert.deepEqual(read, ["host_collector_memory_bytes", "host_collector_memory_limit_bytes", "host_collector_memory_swap_bytes"]);
  assert.deepEqual(sent().toSorted(compareCodeUnits), read);
  const ruleReads = String(rule?.data[0]?.model.expr).match(/host_[a-z_]+/g) ?? [];
  for (const name of ruleReads) assert.ok(sent().includes(name), name);
});

test("the panel is last, one full width for each host, with the limit dashed, swap thin, and no figure shown as 0", () => {
  assert.equal(dashboard.panels.at(-1)?.title, "Log collector memory: $host");
  assert.deepEqual([panel.repeat, panel.gridPos.w, panel.fieldConfig.defaults.unit, panel.fieldConfig.defaults.min, panel.fieldConfig.defaults.noValue], ["host", 24, "bytes", 0, undefined]);
  assert.deepEqual(panel.targets.map(({ expr, legendFormat }) => [expr.endsWith('{host=~"$host"}'), legendFormat]), [[true, "{{host}} in use"], [true, "{{host}} limit"], [true, "{{host}} swap"]]);
  assert.deepEqual(panel.fieldConfig.overrides.map(({ matcher, properties }) => [matcher.options, properties.map(({ id }) => id)]), [[".* limit", ["custom.lineStyle"]], [".* swap", ["color", "custom.lineWidth"]]]);
});
