/** HEY-340: an alert for a unit that its host's update removed, and that has not failed since, is no item of the board */
import { PROJECT_ROOT } from "../../packaging/host-units-project.ts";

import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { after, test } from "node:test";

import { parseHostConfig } from "../../host/host-config.ts";
import { removeUnaskedUnits } from "../../host-units/unit-install/unit-removal.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { GONE_START, goneLinesFor } from "../units-down/gone-units.ts";
import { removalPattern } from "../units-down/store.ts";
import type { Alert } from "./grafana.types.ts";
import { withoutRemovedUnits } from "./removed-units.ts";
import type { ClosableServer, ListenPort, RemovalLine, SaidLine, StoreRows } from "./removed-units.types.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const TUNNEL = "a11ign-event-tunnel.service";
const WATCH = "atomaut-chairman-watch.service";

const servers: ClosableServer[] = [];
after(() => { for (const server of servers) server.close() });

const alert = (unit: string, host = "agents", kind = "unit-failed"): Alert => ({ state: "Alerting", labels: { alertname: "A unit stays failed", host, unit, kind } });

const kept = async (alerts: readonly Alert[], logs: string | null) => {
  const standing = await withoutRemovedUnits(alerts, { logs, now: NOW, board: {} });
  return standing.map(({ labels }) => `${labels.host} ${labels.unit}`);
};

const removedAt = (at: string, unit = TUNNEL, host = "agents"): RemovalLine => ({ host, unit, at });

/** What stands when a host's newest line, after a valid one, holds `body`. */
async function keptAfter(body: string): Promise<string[]> {
  const message = `ticket:serve: ${GONE_START}${body} level=info`;
  const logs = await store({ said: [...goneAt("2026-12-23T09:00:00Z"), { host: "agents", at: "2026-12-23T10:00:00Z", message }] });
  return kept([alert(TUNNEL)], logs.url);
}

/** A stand-in log store that holds `removed` update lines, `failed` last failures and the boards' `said` lines, and remembers what it was asked. It answers with `status`. */
async function store({ removed = [], failed = [], said = [] }: StoreRows = {}, status = 200) {
  const queries: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const query = new URLSearchParams(String(Buffer.concat(chunks))).get("query") ?? "";
    queries.push(query);
    const rows = rowsFor(query, { removed, failed, said });
    response.writeHead(status).end(rows.map((row) => JSON.stringify(row)).join("\n"));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { queries, url: `http://127.0.0.1:${(server.address() as ListenPort).port}` };
}

function rowsFor(query: string, { removed = [], failed = [], said = [] }: StoreRows): object[] {
  if (query.startsWith("event:=failed")) return failed.map(({ host, unit, at }) => ({ host, unit, last: at }));
  if (query.includes(GONE_START)) return said.map(({ host, message, at }) => ({ host, _time: at, _msg: message }));
  return removed.map(({ host, unit, at }) => ({ host, _time: at, _msg: `atomaut update: REMOVED ${unit}: this host's exposure is \`local\`` }));
}

test("a removed unit's alert is left out", async () => {
  const logs = await store({ removed: [removedAt("2026-12-23T09:00:00Z")], failed: [removedAt("2026-12-23T05:00:00Z")] });

  assert.deepEqual(await kept([alert(TUNNEL), alert(WATCH, "ai-server")], logs.url), [`ai-server ${WATCH}`]);
});

test("a unit that failed after its removal was installed again, and its alert stands", async () => {
  const logs = await store({ removed: [removedAt("2026-12-23T09:00:00Z")], failed: [removedAt("2026-12-23T10:00:00Z")] });

  assert.deepEqual(await kept([alert(TUNNEL)], logs.url), [`agents ${TUNNEL}`]);
});

test("another host's unit of the same name, and a removed timer's service, keep their alerts", async () => {
  const logs = await store({ removed: [removedAt("2026-12-23T09:00:00Z"), removedAt("2026-12-23T09:00:00Z", "atomaut-chairman-watch.timer", "ai-server")] });

  assert.deepEqual(await kept([alert(TUNNEL, "ai-server"), alert(WATCH, "ai-server")], logs.url), [`ai-server ${TUNNEL}`, `ai-server ${WATCH}`]);
});

test("a store that does not answer keeps every alert", async () => {
  const logs = await store({ removed: [removedAt("2026-12-23T09:00:00Z")] }, 500);

  assert.deepEqual(await kept([alert(TUNNEL)], logs.url), [`agents ${TUNNEL}`]);
});

test("with no unit-failed alert, or no store, nothing is asked", async () => {
  const logs = await store();

  assert.deepEqual(await kept([alert(TUNNEL, "agents", "error=other")], logs.url), [`agents ${TUNNEL}`]);
  assert.deepEqual(await kept([alert(TUNNEL)], null), [`agents ${TUNNEL}`]);
  assert.deepEqual(logs.queries, []);
});

test("the line the install prints, as the update logs it, matches what the store is asked for", () => {
  const said: string[] = [];
  const hostJson = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"));
  const host = parseHostConfig(JSON.stringify(hostJson), "removed-units test host.json");
  const installedDirectory = temporaryDirectory("removed-units-");
  writeFileSync(join(installedDirectory, TUNNEL), "[Service]\n");

  removeUnaskedUnits({
    installedDir: installedDirectory, systemctl: () => "", out: (line) => { said.push(line); }, host: { ...host, events: { source: "poll", tunnel: "tailscale-funnel" } as never },
    exposureProvider: () => "local", units: { prefix: "a11ign-", boardReportWorkflow: "board-report.yml", own: [] }, declaredKeys: new Set(), projectUnitsDir: "",
  });

  const line = said.find((each) => each.startsWith(`REMOVED ${TUNNEL}: `));
  assert.ok(line, said.join(""));
  assert.match(`atomaut update: ${line.trimEnd()}`, new RegExp(removalPattern([TUNNEL])));
});

const goneAt = (at: string, units: readonly string[] = [TUNNEL]): SaidLine[] =>
  goneLinesFor(Date.parse(at), units).map((line) => ({ host: "agents", at, message: `ticket:serve: ${line}` }));

test("the alert of a unit its host says is gone is left out", async () => {
  const logs = await store({ said: goneAt("2026-12-23T09:00:00Z"), failed: [removedAt("2026-12-23T05:00:00Z")] });

  assert.deepEqual(await kept([alert(TUNNEL), alert(WATCH)], logs.url), [`agents ${WATCH}`]);
});

test("a unit that failed after its host said it was gone, and another host's unit of the same name, keep their alerts", async () => {
  const logs = await store({ said: goneAt("2026-12-23T09:00:00Z"), failed: [removedAt("2026-12-23T10:00:00Z")] });
  const elsewhere = await store({ said: goneAt("2026-12-23T09:00:00Z") });

  assert.deepEqual(await kept([alert(TUNNEL)], logs.url), [`agents ${TUNNEL}`]);
  assert.deepEqual(await kept([alert(TUNNEL, "ai-server")], elsewhere.url), [`ai-server ${TUNNEL}`]);
});

test("a host's newest line ends an earlier one", async () => {
  const logs = await store({ said: [...goneAt("2026-12-23T09:00:00Z"), ...goneAt("2026-12-23T10:00:00Z", [])] });

  assert.deepEqual(await kept([alert(TUNNEL)], logs.url), [`agents ${TUNNEL}`]);
});

test("a newest line that is not valid says nothing is gone", async () => {
  const invalid = ["not JSON", `{"at":"9","units":["${TUNNEL}"]}`, `{"at":1,"units":["a b"]}`, `{"units":["${TUNNEL}"]}`, "null", `{"at":${NOW},"units":["${TUNNEL}","a b"]}`, `{"at":${NOW},"units":["${TUNNEL}",5]}`, `{"at":"${NOW}","units":["${TUNNEL}"]}`];
  for (const body of invalid) assert.deepEqual(await keptAfter(body), [`agents ${TUNNEL}`], body);
});

test("a store that does not answer says nothing is gone", async () => {
  const logs = await store({ said: goneAt("2026-12-23T09:00:00Z") }, 500);

  assert.deepEqual(await kept([alert(TUNNEL)], logs.url), [`agents ${TUNNEL}`]);
});

test("names too long for one line are cut into several, and every one of them counts", async () => {
  const units = Array.from({ length: 1500 }, (_, index) => `announcement-emulator-frozen-pages-follow-test-${1_000_000 + index}.service`);
  const said = goneAt("2026-12-23T09:00:00Z", units);
  const logs = await store({ said });

  assert.ok(said.length > 1);
  assert.ok(said.every(({ message }) => message.length < 48 * 1024));
  const ends = [alert(units[0]), alert(present(units.at(-1), "the last of the removed units"))];
  assert.deepEqual(await kept(ends, logs.url), []);
  const asked = logs.queries.find((query) => query.includes(GONE_START));
  assert.match(asked ?? "", /\| first 16 by \(_time desc\) partition by \(host\)$/);
});
