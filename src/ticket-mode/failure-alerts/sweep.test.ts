/** HEY-289: a firing alert is one item of needs_attention, raised once while it fires and gone when it ends; the replay's seven alerts are seven items */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { createServer } from "node:http";
import { hostname } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import { loopHoldRecord } from "../loop-holds/record.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import type { MonitoringSettings } from "../settings/monitoring-settings.types.ts";
import type { Alert } from "./grafana.types.ts";
import { writeRequest } from "./remote-write.ts";
import { syncFailureAlerts, UNREAD_AFTER_MS } from "./sweep.ts";
import type { BoardDependenciesHolder, ClosableServer, ListeningAddress, StandInState } from "./sweep.types.ts";

const servers: ClosableServer[] = [];
after(() => { for (const server of servers) server.close() });

function board(monitoring: MonitoringSettings | null) {
  const stateDirectory = temporaryDirectory("failure-alerts-");
  const clock = { at: Date.parse("2026-12-23T03:00:00Z") };
  const calls = createCallLedger(() => clock.at);
  return { stateDirectory, clock, ctx: { settings: { stateDir: stateDirectory, monitoring }, now: () => clock.at, calls, deps: {} } as never, calls };
}

/** What was posted to the metrics address of `store`: its other requests are the reads of the read door (HEY-592). */
const sendsTo = (store: Awaited<ReturnType<typeof standIn>>) => store.state.requests.filter(({ url }) => !url.startsWith("/read/"));

/** A stand-in Grafana and metrics store on one port, answering the alerts `alerts` holds. */
async function standIn() {
  const state: StandInState = { alerts: [], status: 200, requests: [], removed: [] };
  const server = createServer(async (request: IncomingMessage, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    state.requests.push({ url: request.url ?? "", authorization: request.headers.authorization, body: Buffer.concat(chunks) });
    const lines = String(Buffer.concat(chunks)).startsWith("query=unit") ? state.removed.map((row) => JSON.stringify(row)).join("\n") : "";
    response.writeHead(state.status).end(request.url?.startsWith("/select/") ? lines : JSON.stringify({ data: { alerts: state.alerts } }));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { state, url: `http://127.0.0.1:${(server.address() as ListeningAddress).port}` };
}

function reading(url: string): MonitoringSettings {
  const tokenFile = join(temporaryDirectory("failure-alerts-token-"), "viewer_token");
  writeFileSync(tokenFile, "made-up-token\n");
  return { grafana: url, tokenFile, logs: null, metrics: null };
}

function alert(unit: string, { host = "agents", ...over }: Partial<Alert["labels"]> = {}): Alert {
  const labels = { alertname: "A unit keeps failing", rule: "keeps-failing", host, unit, kind: "unit-failed", ...over };
  return { state: "Alerting", labels, annotations: { summary: `${unit} on ${host} keeps failing: 40 in 3 h` }, activeAt: "2026-12-23T02:00:00Z" };
}

/** The rows the replay of the ticket's 24 hours fires (`src/monitoring/replay.host.test.ts`). */
const REPLAYED = [
  alert("atomaut-instance.service", { kind: "ticket:serve: the comment on HEY-<N> (<UUID>) failed: Entity not found" }),
  alert("atomaut-terminal.service"),
  alert("a11ign-event-tunnel.service"),
  alert("atomaut-chairman-listen.service", { host: "ai-server" }),
  alert("atomaut-chairman-watch.service", { host: "ai-server" }),
  alert("atomaut-trace-ingest.service", { host: "ai-server" }),
  alert("atomaut-trace-publish.service", { host: "ai-server" }),
];

test("the seven alerts of the replay are seven signals, each one item of the board", async () => {
  const grafana = await standIn();
  grafana.state.alerts = REPLAYED;
  const { ctx, stateDirectory } = board(reading(grafana.url));
  await syncFailureAlerts(ctx);
  const items = loadSignals(stateDirectory);
  assert.equal(items.length, 7);
  assert.ok(items.every((item) => item.kind === "failure-repeats"));
  assert.match(items.map((item) => item.reason).join("\n"), /atomaut-terminal\.service on agents keeps failing: 40 in 3 h/);
  assert.match(items[0]?.act ?? "", new RegExp(`${grafana.url}/d/hosts-and-failures.*file_ticket`));
  assert.equal(grafana.state.requests[0]?.authorization, "Bearer made-up-token");
});

/** A rule Grafana 13.4.1 could not run, as `/api/prometheus/grafana/api/v1/alerts` answers it: named by the rule's `title`, with no `rulename`, host or unit. */
const unrun = (title: string): Alert => ({ state: "Error", labels: { alertname: title }, annotations: { summary: "[no value] on [no value] has not succeeded in 2h" }, activeAt: "2026-12-23T02:00:00Z" });

test("each rule that could not be run is one item that names it", async () => {
  const grafana = await standIn();
  grafana.state.alerts = [unrun("A unit keeps failing"), unrun("A unit stays failed")];
  const { ctx, stateDirectory } = board(reading(grafana.url));
  await syncFailureAlerts(ctx);
  assert.deepEqual(loadSignals(stateDirectory).map((signal) => signal.reason), ["A unit keeps failing", "A unit stays failed"].map((title) => `the monitoring rule "${title}" could not be run, so what it watches for is not seen`));
});

test("an alert is raised once, not again while it fires, and its item is gone when a success ends it", async () => {
  const grafana = await standIn();
  grafana.state.alerts = [alert("atomaut-terminal.service"), { ...alert("atomaut-terminal.service", { rule: "new-and-repeats" }), annotations: { summary: "a new way" } }];
  const { ctx, stateDirectory } = board(reading(grafana.url));
  await syncFailureAlerts(ctx);
  await syncFailureAlerts(ctx);
  assert.deepEqual(loadSignals(stateDirectory).map((signal) => signal.reason), ["a new way; atomaut-terminal.service on agents keeps failing: 40 in 3 h"], "one item for both rules");
  grafana.state.alerts = [{ ...alert("atomaut-terminal.service"), state: "Normal" }];
  await syncFailureAlerts(ctx);
  assert.deepEqual(loadSignals(stateDirectory), []);
});

test("a Grafana that cannot be read keeps the last items for an hour, then is one item that says so", async () => {
  const grafana = await standIn();
  grafana.state.alerts = [alert("atomaut-terminal.service")];
  const { ctx, stateDirectory, clock } = board(reading(grafana.url));
  await syncFailureAlerts(ctx);
  grafana.state.status = 500;
  await syncFailureAlerts(ctx);
  clock.at += UNREAD_AFTER_MS - 1;
  await syncFailureAlerts(ctx);
  assert.match(loadSignals(stateDirectory)[0]?.reason ?? "", /atomaut-terminal/);
  clock.at += 1;
  await syncFailureAlerts(ctx);
  assert.equal(loadSignals(stateDirectory).length, 1);
  assert.match(loadSignals(stateDirectory)[0]?.reason ?? "", /have not been read .* since 03:00Z .*answered 500/);
});

test("with no tickets.monitoring the source makes no request and writes no signal", async () => {
  const grafana = await standIn();
  const { ctx, stateDirectory } = board(null);
  await syncFailureAlerts(ctx);
  assert.equal(grafana.state.requests.length, 0);
  assert.equal(existsSync(boardSignalsPath(stateDirectory)), false);
});

test("the board's calls and failed calls are sent to the metrics address by remote write", async () => {
  const store = await standIn();
  const { ctx, calls } = board({ grafana: null, tokenFile: null, logs: null, metrics: store.url });
  calls.record("linear", true);
  await syncFailureAlerts(ctx);
  const [sent] = sendsTo(store);
  assert.equal(sent?.url, "/api/v1/write");
  const body = sent?.body.toString("latin1") ?? "";
  assert.match(body, /atomaut_call_failures_last_hour/);
  assert.match(body, /linear/);
});

test("HEY-330: a `unit-failed` alert for a unit that is listed as failed adds no second item", async () => {
  const grafana = await standIn();
  const unit = "atomaut-terminal.service";
  grafana.state.alerts = [alert(unit), alert("a11ign-event-tunnel.service")];
  const { ctx, stateDirectory } = board(reading(grafana.url));
  const shown = `Id=${unit}\nActiveState=failed\nUnitFileState=enabled\nFragmentPath=/u/${unit}\nInactiveEnterTimestamp=@1`;
  const systemctl = async (systemctlArguments: readonly string[]) => ({ status: 0, stdout: systemctlArguments[1] === "show" ? shown : `${unit} loaded failed failed`, stderr: "" });
  Object.assign((ctx as BoardDependenciesHolder).deps, {
    unitsDown: { host: "agents", platform: "linux", uid: 1, installedDir: "/u", prefix: "", systemctl, journal: async () => "", read: () => null, portHost: { listeners: () => [], process: () => null }, say: () => undefined },
  });
  await syncFailureAlerts(ctx);
  assert.deepEqual(loadSignals(stateDirectory).map(({ target }) => target), ["agents a11ign-event-tunnel.service unit-failed", `unit-down agents ${unit}`]);
});

test("HEY-340: the alert of a unit an update removed is no item, and the others are", async () => {
  const stack = await standIn();
  stack.state.alerts = [alert("a11ign-event-tunnel.service"), alert("atomaut-terminal.service")];
  stack.state.removed = [{ host: "agents", _time: "2026-12-23T02:30:00Z", _msg: "atomaut update: REMOVED a11ign-event-tunnel.service: this host's exposure is `local`" }];
  const { ctx, stateDirectory } = board({ ...reading(stack.url), logs: stack.url });

  await syncFailureAlerts(ctx);

  assert.deepEqual(loadSignals(stateDirectory).map((item) => item.target), ["agents atomaut-terminal.service unit-failed"]);
});

test("HEY-490: the board thread's holds of the last hour are sent with the counts once the thread is watched", async () => {
  const store = await standIn();
  const { ctx, clock } = board({ grafana: null, tokenFile: null, logs: null, metrics: store.url });
  await syncFailureAlerts(ctx);
  assert.doesNotMatch(sendsTo(store)[0]?.body.toString("latin1") ?? "", /atomaut_loop/);
  loopHoldRecord.watch();
  loopHoldRecord.add({ ms: 4256, running: "spin" });
  await syncFailureAlerts(ctx);
  const body = sendsTo(store)[1].body;
  assert.ok(body.includes(seriesOf("atomaut_loop_holds_last_hour", 1, clock.at)), "the count, by host");
  assert.ok(body.includes(seriesOf("atomaut_loop_hold_longest_ms_last_hour", 4256, clock.at)), "the longest hold, by host");
});

test("HEY-660: a hold over 2 s is sent with what held the thread, and one of 1.5 s is not", async () => {
  const store = await standIn();
  const { ctx, clock } = board({ grafana: null, tokenFile: null, logs: null, metrics: store.url });
  loopHoldRecord.watch();
  loopHoldRecord.add({ ms: 1500, running: "statSync at src/a.ts:1" });
  loopHoldRecord.add({ ms: 2400, running: "execFile at src/b.ts:2 < src/c.ts:3" });
  await syncFailureAlerts(ctx);
  const body = sendsTo(store)[0].body;
  const named = writeRequest([{ labels: { __name__: "atomaut_loop_hold_over_2s_longest_ms", host: hostname(), held_by: "execFile at src/b.ts:2" }, value: 2400 }], clock.at);
  const series = named.subarray(named.findIndex((byte) => byte < 128) + 4);
  assert.ok(body.includes(series), "the call and its nearest frame name the series");
  assert.doesNotMatch(body.toString("latin1"), /statSync at src\/a\.ts/);
});

/** The series `name` of this host with `value` at `at`, as a remote-write request holds it: what follows the request's length and its literal's tag. */
function seriesOf(name: string, value: number, at: number): Buffer {
  const request = writeRequest([{ labels: { __name__: name, host: hostname() }, value }], at);
  return request.subarray(request.findIndex((byte) => byte < 128) + 4);
}
