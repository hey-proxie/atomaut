// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- the log store is a server this file runs, and nothing is read of GitHub
/** HEY-340: an alert for a unit that its host's update removed, and that has not failed since, is no item of the board */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { parseHostConfig } from "../../host/host-config.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { PROJECT_ROOT } from "../../packaging/host-units-project.ts";
import type { Alert } from "./grafana.types.ts";
import { removalPattern } from "../units-down/store.ts";
import { removeUnaskedUnits } from "../../host-units/unit-removal.ts";
import { withoutRemovedUnits } from "./removed-units.ts";
import type { ClosableServer, ListenPort, RemovalLine, StoreRows } from "./removed-units.types.ts";

const NOW = Date.parse("2026-12-23T12:00:00Z");
const TUNNEL = "a11ign-event-tunnel.service";
const WATCH = "atomaut-chairman-watch.service";

const servers: ClosableServer[] = [];
after(() => { for (const server of servers) server.close() });

/** A stand-in log store that holds `removed` update lines and `failed` last failures, and remembers what it was asked. It answers with `status`. */
async function store({ removed = [], failed = [] }: StoreRows = {}, status = 200) {
  const queries: string[] = [];
  const server = createServer(async (request, response) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk as Buffer);
    const query = new URLSearchParams(String(Buffer.concat(chunks))).get("query") ?? "";
    queries.push(query);
    const rows = query.startsWith("event:=failed")
      ? failed.map(({ host, unit, at }) => ({ host, unit, last: at }))
      : removed.map(({ host, unit, at }) => ({ host, _time: at, _msg: `atomaut update: REMOVED ${unit}: this host's exposure is \`local\`` }));
    response.writeHead(status).end(rows.map((row) => JSON.stringify(row)).join("\n"));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  servers.push(server);
  return { queries, url: `http://127.0.0.1:${(server.address() as ListenPort).port}` };
}

const alert = (unit: string, host = "agents", kind = "unit-failed"): Alert => ({ state: "Alerting", labels: { alertname: "A unit stays failed", host, unit, kind } });

const kept = async (alerts: readonly Alert[], logs: string | null) => {
  const standing = await withoutRemovedUnits(alerts, { logs, now: NOW, board: {} });
  return standing.map(({ labels }) => `${labels.host} ${labels.unit}`);
};

const removedAt = (at: string, unit = TUNNEL, host = "agents"): RemovalLine => ({ host, unit, at });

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
    exposureProvider: () => "local", units: { prefix: "a11ign-", boardReportWorkflow: "board-report.yml", own: [] }, declaredKeys: new Set(), projectUnitsDir: null,
  });

  const line = said.find((each) => each.startsWith(`REMOVED ${TUNNEL}: `));
  assert.ok(line, said.join(""));
  assert.match(`atomaut update: ${line.trimEnd()}`, new RegExp(removalPattern([TUNNEL])));
});
