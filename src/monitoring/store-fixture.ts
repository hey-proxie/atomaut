/**
 * A throwaway monitoring store for the tests of the alert rules: started from the installed files, loaded with made-up lines and asked which alerts fire. It needs Docker.
 * @module
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { after } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { refreshAlertRules } from "./alert-rules/refresh-alert-rules.ts";
import { writeStoreFiles } from "./install-program/store-files.ts";
import { defaultPlace, PROJECT } from "./place.ts";
import { expectedRuns, missedRunRules } from "./render.ts";
import type { Line } from "./replay-fixture.types.ts";
import type { Alert, AlertsAnswer, Holds, ListeningPort, Store } from "./store-fixture.types.ts";

export const skip = process.env.ATOMAUT_HOST_TESTS === "1" ? false : "set ATOMAUT_HOST_TESTS=1 on a host with Docker";

const project = `atomaut-monitoring-replay-${process.pid}`;
export const WAIT_MS = 6 * 60_000;
const POLL_MS = 5000;
/** Longer than the rules' interval, so that a second reading follows another evaluation. */
export const EVALUATION_MS = 70_000;

const state = { isStarted: false };

after(removeByProjectName);

/** Removes the store of an earlier test in this file: its volumes would give the next one its database, whose admin password is not the new one's. */
function removeByProjectName(): void {
  if (state.isStarted) execFileSync("docker", ["compose", "--project-name", project, "down", "--volumes"], { stdio: "inherit" });
}

export async function startStore(): Promise<Store> {
  removeByProjectName();
  const directory = temporaryDirectory("monitoring-replay-");
  writeStoreFilesAfterARemoval(directory);
  const [grafana, logs, metrics] = [await freePort(), await freePort(), await freePort()];
  state.isStarted = true;
  composeUp(directory, { MONITORING_GRAFANA_PORT: String(grafana), MONITORING_LOGS_PORT: String(logs), MONITORING_METRICS_PORT: String(metrics) });
  const password = readFileSync(join(directory, "admin_password"), "utf8");
  const store = { dir: directory, metrics: `http://127.0.0.1:${metrics}`, logs: `http://127.0.0.1:${logs}`, grafana: `http://127.0.0.1:${grafana}`, authorization: `Basic ${Buffer.from(`admin:${password}`).toString("base64")}` };
  await until("the store answers", async () => (await isAnswering(`${store.grafana}/api/health`)) && (await isAnswering(`${store.logs}/health`)));
  return store;
}

/**
 * Whether `url` answers with a success status.
 * @param url the address that is asked
 */
export async function isAnswering(url: string): Promise<boolean> {
  const response = await fetch(url);
  return response.ok;
}

/** The store's files in `directory` as a reinstall leaves them after a unit was taken off the list, so that Grafana starts while told to delete a rule it does not hold. */
function writeStoreFilesAfterARemoval(directory: string): void {
  const uid = process.getuid?.() ?? 0;
  writeStoreFiles(directory, uid);
  writeFileSync(join(directory, "grafana/provisioning/alerting/should-have-run.yaml"), missedRunRules([...expectedRuns(), { unit: "gone", within: "2h" }]));
  writeStoreFiles(directory, uid);
}

/**
 * Starts the stack in `directory` on the ports `environment` names.
 * @param directory the stack's directory
 * @param environment the environment the stack starts with, the ports included
 */
function composeUp(directory: string, environment: Record<string, string>): void {
  const arguments_ = ["compose", "--project-name", project, "--project-directory", directory, "--file", join(directory, "compose.yaml"), "up", "--detach"];
  execFileSync("docker", arguments_, { env: { ...process.env, MONITORING_UID: String(process.getuid?.()), ...environment }, stdio: "inherit" });
}

export function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as ListeningPort;
      server.close(() => resolve(port));
    });
  });
}

export async function until(what: string, holds: Holds): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await isHeldNow(holds))) {
    if (Date.now() > deadline) throw new Error(`not in ${WAIT_MS / 60_000} minutes: ${what}`);
    await sleep(POLL_MS);
  }
}

/** Whether `holds` is true now: a check that throws is not. */
async function isHeldNow(holds: Holds): Promise<boolean> {
  try {
    return await holds();
  } catch {
    return false;
  }
}

export async function load(store: Pick<Store, "logs">, lines: readonly Line[]): Promise<void> {
  const url = `${store.logs}/insert/jsonline?_stream_fields=host,unit&_msg_field=message&_time_field=timestamp`;
  const response = await fetch(url, { method: "POST", body: lines.map((entry) => JSON.stringify(entry)).join("\n") });
  assert.equal(response.status, 200);
}

export async function firesExactly(store: Store, expected: readonly string[]): Promise<void> {
  let seen: string[] = [];
  const sorted = expected.toSorted(compareCodeUnits);
  try {
    await until(`the alerts ${expected.join("; ")}`, async () => {
      seen = await firing(store);
      return JSON.stringify(seen) === JSON.stringify(sorted);
    });
  } catch (error: unknown) {
    assert.deepEqual(seen, sorted, String(error));
  }
}

/** The alerts firing in `store`, each as `rule host unit kind`, sorted. A query Grafana could not run shows as a `DatasourceError` alert, so it is in the list too. */
export async function firing(store: Store): Promise<string[]> {
  const alerts = await firingAlerts(store);
  return alerts.map(({ labels }) => [labels.alertname === "DatasourceError" ? labels.rulename : labels.rule, labels.host, labels.unit, labels.kind].join(" ")).toSorted(compareCodeUnits);
}

export async function firingAlerts(store: Store): Promise<Alert[]> {
  const response = await fetch(`${store.grafana}/api/prometheus/grafana/api/v1/alerts`, { headers: { authorization: store.authorization } });
  const { data } = (await response.json()) as AlertsAnswer;
  return data.alerts.filter((alert) => !/^(normal|pending)/i.test(alert.state));
}

/**
 * Delivers the provisioning files of `release` to `store` as an update's upkeep step does, with `docker` told the test's own project and not the installed one.
 * @param store the running store
 * @param release the folder that stands for the release's `grafana/provisioning`
 */
export function updateProvisioning(store: Store, release: string): void {
  const place = { ...defaultPlace(temporaryDirectory("alert-rules-home-")), dir: store.dir };
  mkdirSync(place.unitDir, { recursive: true });
  writeFileSync(join(place.unitDir, "monitoring-vector.service"), "unit");
  refreshAlertRules({ place, seams: { release, docker: dockerOfTheTest, say: () => {} } });
}

/**
 * Restarts the Grafana of the test's own project, so that it reads its provisioning files again.
 * @param store the running store
 */
export function restartGrafana(store: Store): void {
  dockerOfTheTest(["compose", "--project-name", PROJECT, "--project-directory", store.dir, "--file", join(store.dir, "compose.yaml"), "restart", "grafana"]);
}

function dockerOfTheTest(words: readonly string[]): string {
  const arguments_ = words.map((word) => (word === PROJECT ? project : word));
  return execFileSync("docker", arguments_, { encoding: "utf8", stdio: "pipe" });
}
