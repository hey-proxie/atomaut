/**
 * The "collector near its memory limit" rule and its panel (HEY-542), in a throwaway store started from the installed files. Run with ATOMAUT_HOST_TESTS=1 on a host with Docker.
 */
import assert from "node:assert/strict";
import { cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { parse, stringify } from "yaml";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { DataSource, DataSources, FoundDashboard, ServedDashboard } from "./collector-memory.types.ts";
import { MONITORING_DIR } from "./journal.ts";
import { firesExactly, firingAlerts, isAnswering, restartGrafana, skip, startStore, until, updateProvisioning, WAIT_MS } from "./store-fixture.ts";
import type { Store } from "./store-fixture.types.ts";

const LIMIT = 256 * 1024 * 1024;

/** Gives `store` one reading of each host of `shares`: its use as a share of the limit, and the limit unless `limited` leaves the host out. */
async function reading(store: Store, shares: Record<string, number>, limited: readonly string[]): Promise<void> {
  const lines = Object.entries(shares).flatMap(([host, share]) => [
    `host_collector_memory_bytes{host="${host}"} ${Math.round(share * LIMIT)}`,
    ...(limited.includes(host) ? [`host_collector_memory_limit_bytes{host="${host}"} ${LIMIT}`] : []),
  ]);
  const response = await fetch(`${store.metrics}/api/v1/import/prometheus`, { method: "POST", body: lines.join("\n") });
  assert.equal(response.status, 204);
}

test("a collector at 86% of its limit is an alert, one at 84% and one with no limit figure are not, and the panel is served", { skip, timeout: 3 * WAIT_MS }, async () => {
  const store = await startStore();
  await reading(store, { near: 0.86, below: 0.84, unlimited: 0.99 }, ["near", "below"]);
  await firesExactly(store, ["collector-memory near monitoring-vector collector-memory"]);
  const [alert] = await firingAlerts(store);
  assert.equal(alert?.annotations.summary, "The log collector on near uses over 85% of its memory limit: at the limit the kernel stops it, and no lines arrive from it until it is back");
  const served = await fetch(`${store.grafana}/api/search?type=dash-db`, { headers: { authorization: store.authorization } });
  const found = (await served.json()) as FoundDashboard[];
  const hosts = found.find(({ title }) => /hosts and failures/i.test(title));
  const answer = await fetch(`${store.grafana}/api/dashboards/uid/${hosts?.uid}`, { headers: { authorization: store.authorization } });
  const { dashboard } = (await answer.json()) as ServedDashboard;
  assert.ok(dashboard.panels.some(({ title }) => title === "Log collector memory: $host"), JSON.stringify(dashboard.panels.map(({ title }) => title)));
});

test("an update gives a running Grafana the files before back when it refuses a new one, and it answers again", { skip, timeout: 3 * WAIT_MS }, async () => {
  const store = await startStore();
  const release = temporaryDirectory("collector-memory-release-");
  cpSync(join(MONITORING_DIR, "grafana/provisioning"), release, { recursive: true });
  writeFileSync(join(release, "alerting/broken.yaml"), "apiVersion: 1\ngroups:\n  - { orgId: 1, name: broken, folder: Monitoring, interval: 1m, rules: [{ uid: broken, title: Broken }] }\n");
  const rule = join(store.dir, "grafana/provisioning/alerting/collector-memory.yaml");
  writeFileSync(rule, "apiVersion: 1\n");
  assert.throws(() => updateProvisioning(store, release), /did not stay up on this release's provisioning files; the files before them are back/);
  assert.equal(readFileSync(rule, "utf8"), "apiVersion: 1\n");
  assert.equal(existsSync(join(store.dir, "grafana/provisioning/alerting/broken.yaml")), false);
  await until("Grafana answers", () => isAnswering(`${store.grafana}/api/health`));
});

/** The names of the data sources the Grafana of `store` holds, sorted. */
async function dataSources(store: Store): Promise<string> {
  const response = await fetch(`${store.grafana}/api/datasources`, { headers: { authorization: store.authorization } });
  const held = (await response.json()) as DataSource[];
  return held.map(({ name }) => name).toSorted(compareCodeUnits).join(",");
}

/**
 * Gives the Grafana of `store` the data source file of a release that had no VictoriaLogs. Provisioning removes no data source by itself, so the file also tells Grafana to delete it.
 * @param store the running store
 */
function installWithoutVictoriaLogs(store: Store): void {
  const installed = join(store.dir, "grafana/provisioning/datasources/datasources.yaml");
  const { datasources } = parse(readFileSync(installed, "utf8")) as DataSources;
  const others = datasources.filter(({ name }) => name !== "VictoriaLogs");
  writeFileSync(installed, stringify({ apiVersion: 1, deleteDatasources: [{ name: "VictoriaLogs", orgId: 1 }], datasources: others }));
  restartGrafana(store);
}

test("an update gives a running Grafana the release's data sources where its installed file lacks one (HEY-648)", { skip, timeout: 3 * WAIT_MS }, async () => {
  const store = await startStore();
  installWithoutVictoriaLogs(store);
  await until("Grafana holds VictoriaMetrics alone", async () => (await dataSources(store)) === "VictoriaMetrics");
  updateProvisioning(store, join(MONITORING_DIR, "grafana/provisioning"));
  await until("Grafana holds both data sources", async () => (await dataSources(store)) === "VictoriaLogs,VictoriaMetrics");
  assert.equal(await dataSources(store), "VictoriaLogs,VictoriaMetrics");
});
