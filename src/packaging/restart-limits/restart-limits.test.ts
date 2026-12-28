/**
 * HEY-296: EVERY UNIT TEMPLATE THAT ATOMAUT SHIPS AND THAT RESTARTS HAS A LIMIT IT CAN REACH, or says why it never stops trying. The units `service.ts` writes are held to the same check in
 * `src/install/service/unit-text.test.ts`.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { limitFault, restarts } from "./restart-limit-fixture.ts";

const HOST_DIR = fileURLToPath(new URL("../../../host/", import.meta.url));

const templates = readdirSync(HOST_DIR, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".service.in"))
  .map((name) => ({ name, text: readFileSync(join(HOST_DIR, name), "utf8") }));

test("every unit template that restarts has a limit it can reach, or says why it is endless", () => {
  const restarting = templates.filter(({ text }) => restarts(text));
  const names = restarting.map(({ name }) => name);
  assert.ok(names.includes("event-tunnel.service.in") && names.some((name) => name.startsWith("monitoring/")), "POSITIVE CONTROL: the walk reaches both folders");
  assert.deepEqual(restarting.flatMap(({ name, text }) => { const fault = limitFault(text); return fault === null ? [] : `${name}: ${fault}`; }), []);
});

test("the check fails a unit with no limit, an endless one with no reason and a limit that is never reached", () => {
  assert.match(limitFault("[Unit]\n[Service]\nRestart=on-failure\nRestartSec=10\n") ?? "", /no StartLimit/);
  assert.match(limitFault("[Unit]\nStartLimitIntervalSec=0\n[Service]\n") ?? "", /ENDLESS RESTARTS/);
  assert.match(limitFault("[Unit]\nStartLimitIntervalSec=10\nStartLimitBurst=5\n[Service]\nRestartSec=10\n") ?? "", /never reached/);
});
