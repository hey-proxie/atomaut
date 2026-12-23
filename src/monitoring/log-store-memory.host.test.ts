// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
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
import { tmpDir } from "../lib/tmp-fixture.ts";
import { readErrors } from "../ticket-mode/failure-alerts/errors.ts";
import { writeStoreFiles } from "./install.ts";
import type { Line } from "./replay-fixture.ts";
import { freePort, load, skip, until, WAIT_MS } from "./store-fixture.ts";

const DAY_MS = 24 * 3_600_000;
const LINES = 700_000;
const BATCH = 10_000;
const ROUNDS = 5;
const ERRORS_AT_ONCE = 10;

const project = `atomaut-monitoring-memory-${process.pid}`;
let isStarted = false;
let env: NodeJS.ProcessEnv = process.env;

const docker = (args: readonly string[]): string => execFileSync("docker", args, { env, encoding: "utf8" });

after(removeByProjectName);

/** The folder of the project's files is removed before this runs, so its name is all there is to remove it by. */
function removeByProjectName(): void {
  if (isStarted) docker(["compose", "--project-name", project, "down", "--volumes"]);
}

/** The log store of the installed files, alone, on a free port. */
async function startLogStore(): Promise<{ dir: string; logs: string }> {
  const dir = tmpDir("monitoring-memory-");
  writeStoreFiles(dir, process.getuid?.() ?? 0);
  const port = await freePort();
  env = { ...process.env, MONITORING_UID: String(process.getuid?.()), MONITORING_LOGS_PORT: String(port) };
  isStarted = true;
  docker(["compose", "--project-name", project, "--project-directory", dir, "--file", join(dir, "compose.yaml"), "up", "--detach", "victorialogs"]);
  const logs = `http://127.0.0.1:${port}`;
  await until("the log store answers", async () => (await fetch(`${logs}/health`)).ok);
  return { dir, logs };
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

interface Query {
  path: string;
  query: string;
  from: number;
  step?: string;
}

/** The queries of the alert rules that `dir` holds, the installed ones, over each rule's own range. */
function ruleQueries(dir: string): Query[] {
  const alerting = join(dir, "grafana/provisioning/alerting");
  type Data = { datasourceUid: string; relativeTimeRange?: { from: number }; model: { expr?: string } };
  return readdirSync(alerting)
    .flatMap((file) => (parse(readFileSync(join(alerting, file), "utf8"), { merge: true }) as { groups?: { rules: { data: Data[] }[] }[] }).groups ?? [])
    .flatMap((group) => group.rules.flatMap((rule) => rule.data))
    .filter((data) => data.datasourceUid === "victorialogs")
    .map((data) => ({ path: "stats_query", query: data.model.expr ?? "", from: (data.relativeTimeRange?.from ?? 0) * 1000 }));
}

/** The log queries of the dashboard that `dir` holds, over its last 24 hours with every host picked. */
function dashboardQueries(dir: string): Query[] {
  type Target = { queryType?: string; expr: string };
  type Panel = { datasource?: { uid?: string }; targets?: Target[] };
  const { panels } = JSON.parse(readFileSync(join(dir, "grafana/dashboards/hosts-and-failures.json"), "utf8")) as { panels: Panel[] };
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
  await (await fetch(`${logs}/select/logsql/${path}`, { method: "POST", body })).text();
}

/** `answered`, noting in `refusals` every answer that is not OK, one that `readErrors` asks again included. */
function noting(answered: typeof fetch, refusals: string[]): typeof fetch {
  return async (...request) => {
    const response = await answered(...request).catch((error: unknown) => {
      refusals.push(String(error));
      throw error;
    });
    if (!response.ok) refusals.push(`${response.status}: ${(await response.clone().text()).slice(-120)}`);
    return response;
  };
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
