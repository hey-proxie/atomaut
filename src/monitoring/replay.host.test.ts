// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only docker compose, on a throwaway project of its own
/**
 * The alert rules over a replay of the ticket's 24 hours, in a throwaway store started from the installed files. Run with ATOMAUT_HOST_TESTS=1 on a host with Docker: CI has no store.
 * It takes about 4 minutes, most of them waiting for Grafana's one-minute evaluations. The data source is downloaded from grafana.com, as on a real install.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { alertSignals, firingAlerts as boardAlerts } from "../ticket-mode/failure-alerts/grafana.ts";
import { readErrors } from "../ticket-mode/failure-alerts/errors.ts";
import { sendSamples } from "../ticket-mode/failure-alerts/remote-write.ts";
import { writeStoreFiles } from "./install.ts";
import { makeViewerToken, viewerTokenFile } from "./viewer-token.ts";
import { MONITORING_DIR } from "./journal.ts";
import { shouldHaveRun, shouldHaveRunRules } from "./render.ts";
import { drill, finished, ticketDay, type Line } from "./replay-fixture.ts";

const skip = process.env.ATOMAUT_HOST_TESTS === "1" ? false : "set ATOMAUT_HOST_TESTS=1 on a host with Docker";

const project = `atomaut-monitoring-replay-${process.pid}`;
const WAIT_MS = 6 * 60_000;
const POLL_MS = 5_000;
/** Longer than the rules' interval, so that a second reading follows another evaluation. */
const EVALUATION_MS = 70_000;

interface Alert {
  state: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
}

interface Store {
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

async function startStore(): Promise<Store> {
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

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });
}

async function until(what: string, holds: () => Promise<boolean>): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await holds().catch(() => false))) {
    if (Date.now() > deadline) throw new Error(`not in ${WAIT_MS / 60_000} minutes: ${what}`);
    await sleep(POLL_MS);
  }
}

async function load(store: Store, lines: readonly Line[]): Promise<void> {
  const url = `${store.logs}/insert/jsonline?_stream_fields=host,unit&_msg_field=message&_time_field=timestamp`;
  const response = await fetch(url, { method: "POST", body: lines.map((entry) => JSON.stringify(entry)).join("\n") });
  assert.equal(response.status, 200);
}

async function firesExactly(store: Store, expected: readonly string[]): Promise<void> {
  let seen: string[] = [];
  await until(`the alerts ${expected.join("; ")}`, async () => {
    seen = await firing(store);
    return JSON.stringify(seen) === JSON.stringify([...expected].sort());
  }).catch((error: unknown) => {
    assert.deepEqual(seen, [...expected].sort(), String(error));
  });
}

/** The alerts firing in `store`, each as `rule host unit kind`, sorted. A query Grafana could not run shows as a `DatasourceError` alert, so it is in the list too. */
async function firing(store: Store): Promise<string[]> {
  return (await firingAlerts(store)).map(({ labels }) => [labels.alertname === "DatasourceError" ? labels.rulename : labels.rule, labels.host, labels.unit, labels.kind].join(" ")).sort();
}

async function firingAlerts(store: Store): Promise<Alert[]> {
  const response = await fetch(`${store.grafana}/api/prometheus/grafana/api/v1/alerts`, { headers: { authorization: store.authorization } });
  const { data } = (await response.json()) as { data: { alerts: Alert[] } };
  return data.alerts.filter((alert) => !/^(normal|pending)/i.test(alert.state));
}

/** The rows of the dashboard's "failing now" panel, from its own query, asked of `store`. */
async function failingNow(store: Store): Promise<{ unit: string; last_line?: string }[]> {
  const dashboard = JSON.parse(readFileSync(join(MONITORING_DIR, "grafana/dashboards/hosts-and-failures.json"), "utf8")) as { panels: { title: string; targets?: { expr: string }[] }[] };
  const expr = dashboard.panels.find((panel) => panel.title.startsWith("Units failing now"))?.targets?.[0]?.expr ?? "";
  const response = await fetch(`${store.logs}/select/logsql/query`, { method: "POST", body: new URLSearchParams({ query: expr.replace("host:in($host)", "") }) });
  return (await response.text()).split("\n").filter((row) => row !== "").map((row) => JSON.parse(row) as { unit: string; last_line?: string });
}

/** The board's own reading of `store`: a Viewer token made as the install makes it, and one item for each of the `expected` failures. */
async function assertBoardLists(store: Store, expected: number): Promise<void> {
  await makeViewerToken(store.dir, store.grafana);
  const items = alertSignals(await boardAlerts({ grafana: store.grafana, tokenFile: viewerTokenFile(store.dir) }), "act");
  assert.equal(items.length, expected, items.map((item) => item.reason).join("\n"));
}

/** What the board sends of its calls is in the metrics store of `store`. */
async function assertCountsArrive(store: Store): Promise<void> {
  await sendSamples(store.metrics, [{ labels: { __name__: "atomaut_calls_last_hour", host: "replay", service: "linear" }, value: 12 }], Date.now() - 60_000);
  await until("the count is stored", async () => {
    const response = await fetch(`${store.metrics}/api/v1/export?match[]=atomaut_calls_last_hour`);
    return (await response.text()).includes('"values":[12]');
  });
}

/** What `atomaut errors` reads from `store`: the failed units, and the coded lines as one kind. */
async function assertErrorsList(store: Store): Promise<void> {
  const read = await readErrors(store.logs, { sinceMs: Date.now() - 4 * 3_600_000, host: "drill" });
  assert.equal(read.errors.find((error) => error.kind === "error=tracker-write-failed")?.total, 24);
  const everyHost = await readErrors(store.logs, { sinceMs: Date.now() - 3_600_000 });
  assert.ok(everyHost.failedUnits.some((unit) => unit.unit === "atomaut-chairman-listen.service" && unit.failed > 0));
}

const FAILING = [
  "a11ign-event-tunnel.service",
  ...["board-report", "chairman-listen", "chairman-watch", "instance", "manager-spend-post", "terminal", "tmp-prune", "trace-ingest", "trace-publish", "ui"].map((name) => `atomaut-${name}.service`),
].sort();

const COMMENTS = "keeps-failing agents atomaut-instance.service ticket:serve: the comment on HEY-<N> (<UUID>) failed: Entity not found";
const TERMINAL = "keeps-failing agents atomaut-terminal.service unit-failed";
const OTHER_ROWS = [
  "keeps-failing agents a11ign-event-tunnel.service unit-failed",
  "keeps-failing ai-server atomaut-chairman-listen.service unit-failed",
  "keeps-failing ai-server atomaut-chairman-watch.service unit-failed",
  "keeps-failing ai-server atomaut-trace-ingest.service unit-failed",
  "keeps-failing ai-server atomaut-trace-publish.service unit-failed",
];

const drillKind = (rule: string, call: string): string => `${rule} drill drill-instance.service ticket:serve: ${call} failed`;
const DRILL = [
  drillKind("new-and-repeats", "the new call"),
  drillKind("new-and-repeats", "the ongoing call"),
  drillKind("far-above-usual", "the spiking call"),
  drillKind("keeps-failing", "the spiking call"),
  drillKind("keeps-failing", "the steady call"),
  "new-and-repeats drill drill-instance.service error=tracker-write-failed",
  "keeps-failing drill drill-instance.service error=tracker-write-failed",
  "should-have-run drill drill-auto-update.service no-success",
];

test("a replay of the ticket's 24 hours raises one alert for each row, once, and a success ends it", { skip, timeout: 4 * WAIT_MS }, async () => {
  const store = await startStore();
  await load(store, ticketDay(Date.now()));
  const rows = [COMMENTS, TERMINAL, ...OTHER_ROWS];
  await firesExactly(store, rows);
  assert.ok(rows.length <= 10);
  const terminal = (await firingAlerts(store)).find((alert) => alert.labels.unit === "atomaut-terminal.service");
  assert.match(terminal?.annotations.summary ?? "", /^atomaut-terminal\.service on agents keeps failing: \d+ in 3 h/);
  const failingRows = await failingNow(store);
  assert.deepEqual(failingRows.map((row) => row.unit).sort(), FAILING, "the recovered service is not failing now");
  assert.equal(failingRows.find((row) => row.unit === "atomaut-terminal.service")?.last_line, "cannot listen: the port is in use", "its own last line, not systemd's");

  await assertBoardLists(store, rows.length);
  await assertCountsArrive(store);

  await sleep(EVALUATION_MS);
  assert.deepEqual(await firing(store), [...rows].sort(), "raised once, and not again while open");

  await load(store, [finished(Date.now(), { host: "agents", unit: "atomaut-terminal.service" }), ...drill(Date.now())]);
  await firesExactly(store, [COMMENTS, ...OTHER_ROWS, ...DRILL]);
  assert.ok(!(await failingNow(store)).some((row) => row.unit === "atomaut-terminal.service"), "a success takes a unit off the panel");
  await assertErrorsList(store);
});
