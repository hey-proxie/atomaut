/** HEY-592: a board that reads through the door says once per start whether it can, and states the line's level. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { ago, jsonLines, NOW, rig, standIn } from "../../monitoring/read-door/door.test.support.ts";
import type { Asked } from "../../monitoring/read-door/door.test.types.ts";
import { syncFailureAlerts } from "../failure-alerts/sweep.ts";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import type { SettingsOf } from "./start-line.test.types.ts";
import { sayStoreRead } from "./start-line.ts";

async function said(address: string): Promise<string[]> {
  const lines: string[] = [];
  await sayStoreRead({ address, now: NOW, say: (line) => void lines.push(line) });
  return lines;
}

/** A log store with one failed unit and two kinds of error, told apart by the query among the `fields`. */
function failures({ fields }: Asked) {
  const isUnits = fields.get("query")?.startsWith("event:") === true;
  const units = [{ host: "agents", unit: "a.service", failed: "1", restarts: "0", last: ago(1000) }];
  const kinds = [{ host: "agents", unit: "a.service", kind: "one", total: "3", example: "one" }, { host: "agents", unit: "a.service", kind: "two", total: "4", example: "two" }];
  return { text: jsonLines(isUnits ? units : kinds) };
}

test("HEY-592: the line gives the window, the failed units, the kinds, the total, the hidden rows and the time, at level info", async () => {
  const through = await rig({ logs: failures });
  const [line = "", ...more] = await said(through.url);
  assert.deepEqual(more, []);
  assert.match(line, /^monitoring: read the other host's store from 2026-12-29T11:00:00\.000Z to 2026-12-29T12:00:00\.000Z: 1 failed units, 2 error kinds, 7 error lines, 0 rows hidden, in \d+ ms level=info$/);
});

test("HEY-592: a store that cannot be read, or a door that refuses, is one warn line with the reason", async () => {
  assert.deepEqual(await said("http://127.0.0.1:1"), ["monitoring: the other host's store could not be read: the monitoring store on the other host did not answer in 2 s: the tunnel or that host is down level=warn"]);
  const door = await standIn(({ path }) => (path === "/read/v1" ? { text: "{}" } : { status: 503, text: JSON.stringify({ error: "no floor" }) }));
  assert.deepEqual(await said(door.url), ["monitoring: the other host's store could not be read: no floor level=warn"]);
});

/** The reads of the door that a board set as `monitoring` makes over two refreshes. */
async function reads(monitoring: SettingsOf): Promise<number> {
  const through = await rig();
  const settings = monitoring(through.url);
  const context = { settings: { stateDir: temporaryDirectory("start-line-"), monitoring: settings === null ? null : { grafana: null, tokenFile: null, logs: null, metrics: null, ...settings } }, now: () => NOW, calls: createCallLedger(() => NOW), deps: {} } as never;
  await syncFailureAlerts(context);
  await syncFailureAlerts(context);
  return through.logs.filter(({ fields }) => fields.get("query")?.startsWith("level:=error") === true).length;
}

test("HEY-592: the board reads once per start with metrics and no logs, and never with logs or with neither", async () => {
  assert.equal(await reads((url) => ({ metrics: url })), 1);
  assert.equal(await reads((url) => ({ metrics: url, logs: "http://127.0.0.1:1" })), 0);
  assert.equal(await reads(() => ({})), 0);
  assert.equal(await reads(() => null), 0);
});
