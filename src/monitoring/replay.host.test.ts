// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only docker compose, on a throwaway project of its own
/**
 * The alert rules over a replay of the ticket's 24 hours, in a throwaway store started from the installed files. Run with ATOMAUT_HOST_TESTS=1 on a host with Docker: CI has no store.
 * It takes about 4 minutes, most of them waiting for Grafana's one-minute evaluations. The data source is downloaded from grafana.com, as on a real install.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { alertSignals, firingAlerts as boardAlerts } from "../ticket-mode/failure-alerts/grafana.ts";
import { readErrors } from "../ticket-mode/failure-alerts/errors.ts";
import { sendSamples } from "../ticket-mode/failure-alerts/remote-write.ts";
import { compareCodeUnits } from "../org-health/code-unit-order.ts";
import { makeViewerToken, viewerTokenFile } from "./viewer-token.ts";
import { MONITORING_DIR } from "./journal.ts";
import { drill, finished, ticketDay } from "./replay-fixture.ts";
import type { DashboardFile, FailingRow } from "./replay.host.types.ts";
import { EVALUATION_MS, WAIT_MS, firesExactly, firing, firingAlerts, load, skip, startStore, until } from "./store-fixture.ts";
import type { Store } from "./store-fixture.types.ts";

/** The rows of the dashboard's "failing now" panel, from its own query, asked of `store`. */
async function failingNow(store: Store): Promise<FailingRow[]> {
  const dashboard = JSON.parse(readFileSync(join(MONITORING_DIR, "grafana/dashboards/hosts-and-failures.json"), "utf8")) as DashboardFile;
  const expression = dashboard.panels.find((panel) => panel.title.startsWith("Units failing now"))?.targets?.[0]?.expr ?? "";
  const response = await fetch(`${store.logs}/select/logsql/query`, { method: "POST", body: new URLSearchParams({ query: expression.replace("host:in($host)", "") }) });
  const text = await response.text();
  return text.split("\n").filter((row) => row !== "").map((row) => JSON.parse(row) as FailingRow);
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
    const text = await response.text();
    return text.includes('"values":[12]');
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
].toSorted(compareCodeUnits);

const COMMENTS = "keeps-failing agents atomaut-instance.service ticket:serve: the comment on HEY-<N> (<UUID>) failed: Entity not found";
const TERMINAL = "keeps-failing agents atomaut-terminal.service unit-failed";
const OTHER_ROWS = [
  "keeps-failing agents a11ign-event-tunnel.service unit-failed",
  "keeps-failing ai-server atomaut-chairman-listen.service unit-failed",
  "keeps-failing ai-server atomaut-chairman-watch.service unit-failed",
  "keeps-failing ai-server atomaut-trace-ingest.service unit-failed",
  "keeps-failing ai-server atomaut-trace-publish.service unit-failed",
];

/**
 * The units of the day that failed twice or more and that nothing has started since: the "stays failed" rule's (HEY-296). Three fail at every run, and two are services that are down and were not
 * started again. The crash loops are started again each time, so they are not here.
 */
const STAYS_FAILED = ["chairman-watch", "instance", "trace-ingest", "trace-publish", "ui"].map((name) => `stays-failed ai-server atomaut-${name}.service unit-failed`);

/** How many failures `rows` name, each `rule host unit kind`: the rules that fire for one failure are one item of the board's. */
const failuresOf = (rows: readonly string[]): number => new Set(rows.map((row) => row.slice(row.indexOf(" ")))).size;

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
  await firesExactly(store, [...rows, ...STAYS_FAILED]);
  assert.ok(rows.length <= 10);
  const alerts = await firingAlerts(store);
  const terminal = alerts.find((alert) => alert.labels.unit === "atomaut-terminal.service");
  assert.match(terminal?.annotations.summary ?? "", /^atomaut-terminal\.service on agents keeps failing: \d+ in 3 h/);
  const failingRows = await failingNow(store);
  assert.deepEqual(failingRows.map((row) => row.unit).toSorted(compareCodeUnits), FAILING, "the recovered service is not failing now");
  assert.equal(failingRows.find((row) => row.unit === "atomaut-terminal.service")?.last_line, "cannot listen: the port is in use", "its own last line, not systemd's");

  await assertBoardLists(store, failuresOf([...rows, ...STAYS_FAILED]));
  await assertCountsArrive(store);

  await sleep(EVALUATION_MS);
  assert.deepEqual(await firing(store), [...rows, ...STAYS_FAILED].toSorted(compareCodeUnits), "raised once, and not again while open");

  await load(store, [finished(Date.now(), { host: "agents", unit: "atomaut-terminal.service" }), ...drill(Date.now())]);
  await firesExactly(store, [COMMENTS, ...OTHER_ROWS, ...STAYS_FAILED, ...DRILL]);
  const panel = await failingNow(store);
  assert.ok(panel.every((row) => row.unit !== "atomaut-terminal.service"), "a success takes a unit off the panel");
  await assertErrorsList(store);
});
