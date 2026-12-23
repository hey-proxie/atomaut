/**
 * A throwaway monitoring store for the tests of the alert rules: started from the installed files, loaded with made-up lines and asked which alerts fire. It needs Docker.
 * @module
 */
import { after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { writeStoreFiles } from "./install.ts";
import { shouldHaveRun, shouldHaveRunRules } from "./render.ts";
import type { Line } from "./replay-fixture.ts";

export const skip = process.env.ATOMAUT_HOST_TESTS === "1" ? false : "set ATOMAUT_HOST_TESTS=1 on a host with Docker";

const project = `atomaut-monitoring-replay-${process.pid}`;
export const WAIT_MS = 6 * 60_000;
const POLL_MS = 5_000;
/** Longer than the rules' interval, so that a second reading follows another evaluation. */
export const EVALUATION_MS = 70_000;

export interface Alert {
  state: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
}

export interface Store {
  dir: string;
  metrics: string;
  logs: string;
  grafana: string;
  authorization: string;
}

let isStarted = false;

after(removeByProjectName);

function removeByProjectName(): void {
  if (isStarted) execFileSync("docker", ["compose", "--project-name", project, "down", "--volumes"], { stdio: "inherit" });
}

export async function startStore(): Promise<Store> {
  const dir = tmpDir("monitoring-replay-");
  writeStoreFilesAfterARemoval(dir);
  const [grafana, logs, metrics] = [await freePort(), await freePort(), await freePort()];
  isStarted = true;
  composeUp(dir, { MONITORING_GRAFANA_PORT: String(grafana), MONITORING_LOGS_PORT: String(logs), MONITORING_METRICS_PORT: String(metrics) });
  const password = readFileSync(join(dir, "admin_password"), "utf8");
  const store = { dir, metrics: `http://127.0.0.1:${metrics}`, logs: `http://127.0.0.1:${logs}`, grafana: `http://127.0.0.1:${grafana}`, authorization: `Basic ${Buffer.from(`admin:${password}`).toString("base64")}` };
  await until("the store answers", async () => (await fetch(`${store.grafana}/api/health`)).ok && (await fetch(`${store.logs}/health`)).ok);
  return store;
}

/** The store's files in `dir` as a reinstall leaves them after a unit was taken off the list, so that Grafana starts while told to delete a rule it does not hold. */
function writeStoreFilesAfterARemoval(dir: string): void {
  const uid = process.getuid?.() ?? 0;
  writeStoreFiles(dir, uid);
  writeFileSync(join(dir, "grafana/provisioning/alerting/should-have-run.yaml"), shouldHaveRunRules([...shouldHaveRun(), { unit: "gone", within: "2h" }]));
  writeStoreFiles(dir, uid);
}

/** Starts the stack in `dir` on the ports `env` names. */
function composeUp(dir: string, env: Record<string, string>): void {
  const args = ["compose", "--project-name", project, "--project-directory", dir, "--file", join(dir, "compose.yaml"), "up", "--detach"];
  execFileSync("docker", args, { env: { ...process.env, MONITORING_UID: String(process.getuid?.()), ...env }, stdio: "inherit" });
}

export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

export async function until(what: string, holds: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await holds().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`not in ${WAIT_MS / 60_000} minutes: ${what}`);
    await sleep(POLL_MS);
  }
}

export async function load(store: Pick<Store, "logs">, lines: readonly Line[]): Promise<void> {
  const url = `${store.logs}/insert/jsonline?_stream_fields=host,unit&_msg_field=message&_time_field=timestamp`;
  const response = await fetch(url, { method: "POST", body: lines.map((entry) => JSON.stringify(entry)).join("\n") });
  assert.equal(response.status, 200);
}

export async function firesExactly(store: Store, expected: readonly string[]): Promise<void> {
  let seen: string[] = [];
  await until(`the alerts ${expected.join("; ")}`, async () => {
    seen = await firing(store);
    return JSON.stringify(seen) === JSON.stringify([...expected].sort());
  }).catch((error: unknown) => {
    assert.deepEqual(seen, [...expected].sort(), String(error));
  });
}

/** The alerts firing in `store`, each as `rule host unit kind`, sorted. A query Grafana could not run shows as a `DatasourceError` alert, so it is in the list too. */
export async function firing(store: Store): Promise<string[]> {
  return (await firingAlerts(store)).map(({ labels }) => [labels.alertname === "DatasourceError" ? labels.rulename : labels.rule, labels.host, labels.unit, labels.kind].join(" ")).sort();
}

export async function firingAlerts(store: Store): Promise<Alert[]> {
  const response = await fetch(`${store.grafana}/api/prometheus/grafana/api/v1/alerts`, { headers: { authorization: store.authorization } });
  const { data } = (await response.json()) as { data: { alerts: Alert[] } };
  return data.alerts.filter((alert) => !/^(normal|pending)/i.test(alert.state));
}
