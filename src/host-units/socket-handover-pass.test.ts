/**
 * A whole pass of an update over a host that runs the receiver without a socket (HEY-414). No unit of this host is asked about.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { hostUnitsUpkeep } from "../host-units.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { manager, SERVICE, SOCKET } from "./socket-handover.test.support.ts";

const UNITS = { prefix: "p-", boardReportWorkflow: "board-report.yml", own: [] as string[] };
const WEBHOOK = { source: "webhook", receiver: { port: 8787, secretPath: "/x/secret", tunnel: "tailscale" } };

/** A host that ran the receiver before it had a socket: its unit is installed, enabled and active. `failing` is the command the manager refuses. */
function upgradingHost({ failing = "" } = {}) {
  const installedDir = join(tmpDir("socket-handover-"), "systemd/user");
  mkdirSync(installedDir, { recursive: true });
  writeFileSync(join(installedDir, SERVICE), "[Service]\n");
  const fake = manager({ enabled: [SERVICE], active: [SERVICE], failing });
  const config = { ...JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")), mode: "tickets", events: WEBHOOK };
  const host = parseHostConfig(JSON.stringify(config), "socket-handover test host.json");
  const upkeep = () => hostUnitsUpkeep({ installedDir, systemctl: fake.systemctl, systemctlRead: () => "0", out: () => {}, host, units: UNITS, projectUnitsDir: null, declaredKeys: new Set(), git: () => "" });
  return { installedDir, fake, upkeep };
}

test("HEY-414: the unattended pass of an update hands the port over after the reload, and a second pass changes nothing", () => {
  const { installedDir, fake, upkeep } = upgradingHost();
  upkeep();
  const ofReceiver = fake.changes.filter((change) => change.includes("event-receiver"));
  assert.deepEqual(ofReceiver, [`stop ${SERVICE}`, `enable ${SOCKET}`, `restart ${SOCKET}`, `start ${SERVICE}`]);
  assert.ok(fake.changes.indexOf("daemon-reload") < fake.changes.indexOf(`stop ${SERVICE}`));
  assert.ok(existsSync(join(installedDir, SOCKET)));
  fake.changes.length = 0;
  upkeep();
  assert.deepEqual(fake.changes, []);
});

test("HEY-414: a socket that cannot start is put back alone: the other units are installed and started, and the pass still fails", () => {
  const { installedDir, fake, upkeep } = upgradingHost({ failing: `restart ${SOCKET}` });
  assert.throws(upkeep, new RegExp(`could not hand the port over to ${SOCKET}: the manager said no`));
  assert.equal(existsSync(join(installedDir, SOCKET)), false, "so the next pass tries again");
  assert.ok(fake.changes.includes(`disable --now ${SOCKET}`));
  assert.ok(existsSync(join(installedDir, "p-tmp-prune.timer")));
  assert.ok(fake.units.active.has("p-tmp-prune.timer"));
  assert.ok(fake.units.active.has(SERVICE));
});
