// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- it runs only docker compose, on a throwaway project of its own
/**
 * The log store's memory (HEY-322): a throwaway VictoriaLogs started from the installed compose file, holding a made-up day, is asked every query of the alert rules and the dashboard and ten `atomaut errors`
 * at once, five times. Run with ATOMAUT_HOST_TESTS=1 on a host with Docker: CI has no store. It takes under a minute.
 */
import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { readErrors } from "../ticket-mode/failure-alerts/errors.ts";
import { writeStoreFiles } from "./install-program.ts";
import type { Line } from "./replay-fixture.types.ts";
import type { AlertRuleFile, DashboardFile, LogStore, Query, StoreState } from "./log-store-memory.host.types.ts";
import { freePort, load, skip, until, WAIT_MS } from "./store-fixture.ts";

const DAY_MS = 24 * 3_600_000;
const LINES = 700_000;
const BATCH = 10_000;
const ROUNDS = 5;
const ERRORS_AT_ONCE = 10;

const project = `atomaut-monitoring-memory-${process.pid}`;
const storeState: StoreState = { isStarted: false, environment: process.env };

const docker = (arguments_: readonly string[]): string => execFileSync("docker", arguments_, { env: storeState.environment, encoding: "utf8" });

after(removeByProjectName);

/** The folder of the project's files is removed before this runs, so its name is all there is to remove it by. */
function removeByProjectName(): void {
  if (storeState.isStarted) docker(["compose", "--project-name", project, "down", "--volumes"]);
}

/** The log store of the installed files, alone, on a free port. */
async function startLogStore(): Promise<LogStore> {
  const directory = temporaryDirectory("monitoring-memory-");
  writeStoreFiles(directory, process.getuid?.() ?? 0);
  const port = await freePort();
  storeState.environment = { ...process.env, MONITORING_UID: String(process.getuid?.()), MONITORING_LOGS_PORT: String(port) };
  storeState.isStarted = true;
  docker(["compose", "--project-name", project, "--project-directory", directory, "--file", join(directory, "compose.yaml"), "up", "--detach", "victorialogs"]);
  const logs = `http://127.0.0.1:${port}`;
  await until("the log store answers", async () => {
    const response = await fetch(`${logs}/health`);
    return response.ok;
  });
  return { dir: directory, logs };
}

async function loadADay(logs: string): Promise<void> {
  const now = Date.now();
  for (let first = 0; first < LINES; first += BATCH) await load({ logs }, Array.from({ length: BATCH }, (_, offset) => madeUpLine(first + offset, now)));
  await fetch(`${logs}/internal/force_flush`);
}

/** The `index`th of the made-up lines of the day that ends at `now`: one in ten is an error, and one error in ten is a failed unit. */
function madeUpLine(index: number, now: number): Line {
  const host = index % 3 === 0 ? "ai-server" : "agents";
  const unit = `atomaut-${["instance", "watchdog", "terminal", "ui", "trace-ingest", "board-report"][index % 6]}.service`;
  const timestamp = new Date(now - Math.floor(((LINES - index) * DAY_MS) / LINES)).toISOString();
  const what = `ticket:serve: HEY-${index % 900} step ${index % 17} of run 00000000-0000-4000-8000-${String(index).padStart(12, "0")}`;
  if (index % 100 === 0) return { timestamp, host, unit, event: "failed", level: "error", message: `${unit}: Failed with result 'exit-code'.` };
  if (index % 10 === 0) return { timestamp, host, unit, event: "log", level: "error", message: `${what} failed: ${["Entity not found", "connection refused", "timed out", "no such file"][index % 4]}` };
  return { timestamp, host, unit, event: index % 101 === 0 ? "started" : "log", level: "info", message: `${what} answered in ${index % 5000} ms with ${index % 250} rows` };
}

/**
 * The queries of the alert rules that `directory` holds, the installed ones, over each rule's own range.
 * @param directory the folder the store's files are in
 */
function ruleQueries(directory: string): Query[] {
  const alerting = join(directory, "grafana/provisioning/alerting");
  return readdirSync(alerting)
    .flatMap((file) => (parse(readFileSync(join(alerting, file), "utf8"), { merge: true }) as AlertRuleFile).groups ?? [])
    .flatMap((group) => group.rules.flatMap((rule) => rule.data))
    .filter((data) => data.datasourceUid === "victorialogs")
    .map((data) => ({ path: "stats_query", query: data.model.expr ?? "", from: (data.relativeTimeRange?.from ?? 0) * 1000 }));
}

/**
 * The log queries of the dashboard that `directory` holds, over its last 24 hours with every host picked.
 * @param directory the folder the store's files are in
 */
function dashboardQueries(directory: string): Query[] {
  const { panels } = JSON.parse(readFileSync(join(directory, "grafana/dashboards/hosts-and-failures.json"), "utf8")) as DashboardFile;
  const paths: Record<string, string> = { stats: "stats_query", statsRange: "stats_query_range", instant: "query" };
  return panels
    .filter((panel) => panel.datasource?.uid === "victorialogs")
    .flatMap((panel) => panel.targets ?? [])
    .map(({ queryType = "instant", expr }) => ({ path: paths[queryType] ?? "query", query: expr.replaceAll("host:in($host)", "*"), from: DAY_MS, ...(queryType === "statsRange" ? { step: "5m" } : {}) }));
}

/** What the store at `logs` refuses when `queries` and ten `atomaut errors` over a day are asked at once, as the test of `context` sees it. */
async function refusalsOfARound(context: TestContext, logs: string, queries: readonly Query[]): Promise<string[]> {
  const refusals: string[] = [];
  const spy = context.mock.method(globalThis, "fetch", noting(globalThis.fetch, refusals));
  const sinceMs = Date.now() - DAY_MS;
  await Promise.allSettled([...queries.map((query) => ask(logs, query)), ...Array.from({ length: ERRORS_AT_ONCE }, () => readErrors(logs, { sinceMs }))]);
  spy.mock.restore();
  return refusals;
}

async function ask(logs: string, { path, query, from, step }: Query): Promise<void> {
  const now = Date.now();
  const body = new URLSearchParams({ query, start: new Date(now - from).toISOString(), end: new Date(now).toISOString(), time: new Date(now).toISOString(), ...(step === undefined ? {} : { step }) });
  const response = await fetch(`${logs}/select/logsql/${path}`, { method: "POST", body });
  await response.text();
}

/** `answered`, noting in `refusals` every answer that is not OK, one that `readErrors` asks again included. */
function noting(answered: typeof fetch, refusals: string[]): typeof fetch {
  return async (...request) => {
    const response = await answeredOrNoted(answered, refusals, request);
    if (!response.ok) {
      const text = await response.clone().text();
      refusals.push(`${response.status}: ${text.slice(-120)}`);
    }
    return response;
  };
}

/**
 * Asks `answered` and gives its answer; a request that fails is noted in `refusals` and thrown on as it was.
 * @param answered the fetch that answers the request
 * @param refusals the list each failed request is noted in
 * @param request the arguments of the request
 */
async function answeredOrNoted(answered: typeof fetch, refusals: string[], request: Parameters<typeof fetch>): Promise<Response> {
  try {
    return await answered(...request);
  } catch (error) {
    refusals.push(String(error));
    throw error;
  }
}

test("a day of lines, the rules, the dashboard and ten atomaut errors at once: no query is refused, and the store stays up", { skip, timeout: 2 * WAIT_MS }, async (context) => {
  const { dir, logs } = await startLogStore();
  await loadADay(logs);
  const panelsAndRules = [...ruleQueries(dir), ...dashboardQueries(dir)];
  context.diagnostic(`${panelsAndRules.length} rule and dashboard queries, beside ${ERRORS_AT_ONCE} atomaut errors, ${ROUNDS} times`);
  for (let round = 1; round <= ROUNDS; round++) assert.deepEqual(await refusalsOfARound(context, logs, panelsAndRules), [], `round ${round}`);
  const container = docker(["ps", "--all", "--quiet", "--filter", `label=com.docker.compose.project=${project}`]).trim();
  assert.equal(docker(["inspect", "--format", "{{.RestartCount}}", container]).trim(), "0");
});
