/**
 * The "a host sends no numbers" rule (HEY-295): what Grafana raises from it over a throwaway store started from the installed files. Run with ATOMAUT_HOST_TESTS=1 on a host with Docker.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { firesExactly, firingAlerts, skip, startStore, WAIT_MS } from "./store-fixture.ts";
import type { Store } from "./store-fixture.types.ts";

const MINUTE_MS = 60_000;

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
