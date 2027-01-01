import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import type { ShownPanels } from "./board-holds-panel.types.ts";

const dashboard = JSON.parse(readFileSync(new URL("../../host/monitoring/grafana/dashboards/hosts-and-failures.json", import.meta.url), "utf8")) as ShownPanels;

test("HEY-660: the shipped dashboard shows the holds over 2 s by what held the thread, on the chosen hosts", () => {
  const targets = dashboard.panels.flatMap(({ targets = [] }) => targets).filter(({ expr }) => expr.startsWith("atomaut_loop_hold_over_2s_longest_ms"));
  assert.deepEqual(targets.map(({ expr, legendFormat }) => [expr, legendFormat]), [['atomaut_loop_hold_over_2s_longest_ms{host=~"$host"}', "{{host}}: {{held_by}}"]]);
});
