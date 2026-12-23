// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only docker compose, on a throwaway project of its own
/**
 * The "a host sends no numbers" rule (HEY-295): what its file says, and, with ATOMAUT_HOST_TESTS=1 on a host with Docker, what Grafana raises from it over a throwaway store.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { MONITORING_DIR } from "./journal.ts";
import { WAIT_MS, firesExactly, firingAlerts, skip, startStore, type Store } from "./store-fixture.ts";

const MINUTE_MS = 60_000;

interface Rule {
  noDataState: string;
  execErrState: string;
  labels: Record<string, string>;
  annotations: { summary: string };
  data: { model: { expr?: string; conditions?: { evaluator: { type: string; params: number[] } }[] } }[];
}

const file = readFileSync(join(MONITORING_DIR, "grafana/provisioning/alerting/host-silent.yaml"), "utf8");
const [rule] = (parse(file) as { groups: { rules: Rule[] }[] }).groups[0]?.rules ?? [];

test("the rule fires for a host whose numbers are over 600 s old, looking 7 days back, and is silent with no data", () => {
  assert.equal(rule?.data[0]?.model.expr, "max by (host) (time() - tlast_over_time(host_load1[7d]))");
  assert.deepEqual(rule.data[1]?.model.conditions?.[0]?.evaluator, { type: "gt", params: [600] });
  assert.deepEqual(rule.labels, { rule: "host-silent", unit: "monitoring-tunnel", kind: "host-silent" });
  assert.deepEqual([rule.noDataState, rule.execErrState], ["OK", "Error"]);
  assert.equal(rule.annotations.summary, "No numbers from {{ $labels.host }} for 10 minutes: its tunnel, its Vector or the host is down");
});

/** Gives `store` one load figure of each host, as old as `minutesAgo` says. */
async function lastSeen(store: Store, minutesAgo: Record<string, number>): Promise<void> {
  const lines = Object.entries(minutesAgo).map(([host, minutes]) => `host_load1{host="${host}"} 1 ${Date.now() - minutes * MINUTE_MS}`);
  const response = await fetch(`${store.metrics}/api/v1/import/prometheus`, { method: "POST", body: lines.join("\n") });
  assert.equal(response.status, 204);
}

test("a host last seen 11 minutes ago is an alert, and one seen a minute ago is not", { skip, timeout: 3 * WAIT_MS }, async () => {
  const store = await startStore();
  await lastSeen(store, { gone: 11, sending: 1 });
  await firesExactly(store, ["host-silent gone monitoring-tunnel host-silent"]);
  const [alert] = await firingAlerts(store);
  assert.equal(alert?.annotations.summary, "No numbers from gone for 10 minutes: its tunnel, its Vector or the host is down");
});
