// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: declaredGhAccount -- `systemctl` is a seam and the pass writes into a temporary directory; no case asks which GitHub account acts
/**
 * The handover of a port to its socket (HEY-414), with a fake manager that remembers what it was told. No unit of this host is asked about.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { PROJECT_ROOT } from "../packaging/host-units-project.ts";
import { parseHostConfig } from "../host/host-config.ts";
import { hostUnitsUpkeep } from "../host-units.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { handOverSocket } from "./socket-handover.ts";
import type { HandoverDependencies, ManagedUnits, ManagerChanges, ManagerStart } from "./socket-handover.types.ts";
import { unitDrift } from "./host-drift-findings-and-notes/systemd-unit-state.ts";

const SOCKET = "p-event-receiver.socket";
const SERVICE = "p-event-receiver.service";

test("HEY-414: on a host that runs the receiver, the service is stopped, the socket enabled and started, and the service started again", () => {
  const host = manager({ enabled: [SERVICE], active: [SERVICE] });
  host.hand();
  assert.deepEqual(host.changes, [`stop ${SERVICE}`, `enable ${SOCKET}`, `restart ${SOCKET}`, `start ${SERVICE}`]);
  assert.ok(host.units.active.has(SOCKET) && host.units.active.has(SERVICE));
});

test("HEY-414: on a fresh host the socket is enabled and started, and the service is left to the pass that starts services", () => {
  const host = manager({});
  host.hand({ fresh: [SOCKET, SERVICE] });
  assert.deepEqual(host.changes, [`enable ${SOCKET}`, `restart ${SOCKET}`]);
});

test("HEY-414: a service somebody disabled is not started, and its socket is not enabled; a person's install enables it", () => {
  const host = manager({});
  host.hand();
  assert.deepEqual(host.changes, []);
  assert.match(host.said.join(""), new RegExp(`NOT ENABLED ${SOCKET} -- ${SERVICE} is installed and not enabled`));
  host.hand({ keepStopped: false });
  assert.deepEqual(host.changes, [`enable ${SOCKET}`, `restart ${SOCKET}`]);
});

test("HEY-414: a changed port takes effect: the listening socket is stopped before its service, and started again", () => {
  const host = manager({ enabled: [SERVICE, SOCKET], active: [SERVICE, SOCKET] });
  host.hand({ changed: true });
  assert.deepEqual(host.changes, [`stop ${SOCKET}`, `stop ${SERVICE}`, `enable ${SOCKET}`, `restart ${SOCKET}`, `start ${SERVICE}`]);
});

test("HEY-414: a socket that fails leaves the service started again, and the error goes up", () => {
  const host = manager({ enabled: [SERVICE], active: [SERVICE], failing: `restart ${SOCKET}` });
  assert.throws(() => host.hand(), /the manager said no/);
  assert.equal(host.changes.at(-1), `start ${SERVICE}`);
  assert.ok(host.units.active.has(SERVICE));
});

test("HEY-414: a second pass, with the socket listening and unchanged, changes nothing", () => {
  const host = manager({ enabled: [SERVICE], active: [SERVICE] });
  host.hand();
  host.changes.length = 0;
  host.hand({ fresh: [] });
  assert.deepEqual(host.changes, []);
});

test("HEY-414: a socket that does not hold its port is a finding in a socket's words", () => {
  const state = { unit: SOCKET, present: true, current: true, identityRevert: [] as string[], windowEnded: null };
  assert.deepEqual(unitDrift([{ ...state, enabled: "disabled", active: "inactive" }]).map(({ problem }) => problem), ["SOCKET NOT ENABLED"]);
  assert.deepEqual(unitDrift([{ ...state, enabled: "enabled", active: "failed" }]).map(({ problem }) => problem), ["SOCKET ENABLED BUT NOT LISTENING"]);
  assert.deepEqual(unitDrift([{ ...state, enabled: "enabled", active: "active" }]), []);
});

test("HEY-414: a socket that listens and is not enabled names the command that enables it, since no install touches one that listens", () => {
  const [finding] = unitDrift([{ unit: SOCKET, present: true, current: true, identityRevert: [], enabled: "disabled", active: "active", windowEnded: null }]);
  assert.equal(finding.manualFix, true);
  assert.match(finding.detail, new RegExp(`systemctl --user enable ${SOCKET}`));
});

const UNITS = { prefix: "p-", boardReportWorkflow: "board-report.yml", own: [] as string[] };
const WEBHOOK = { source: "webhook", receiver: { port: 8787, secretPath: "/x/secret", tunnel: "tailscale" } };

/** A host that ran the receiver before it had a socket: its unit is installed, enabled and active. `failing` is the command the manager refuses. */
function upgradingHost({ failing = "" } = {}) {
  const installedDirectory = join(temporaryDirectory("socket-handover-"), "systemd/user");
  mkdirSync(installedDirectory, { recursive: true });
  writeFileSync(join(installedDirectory, SERVICE), "[Service]\n");
  const fake = manager({ enabled: [SERVICE], active: [SERVICE], failing });
  const config = { ...JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")), mode: "tickets", events: WEBHOOK };
  const host = parseHostConfig(JSON.stringify(config), "socket-handover test host.json");
  const upkeep = () => hostUnitsUpkeep({ installedDir: installedDirectory, systemctl: fake.systemctl, systemctlRead: () => "0", out: () => {}, host, units: UNITS, projectUnitsDir: "", declaredKeys: new Set(), git: () => "" });
  return { installedDirectory, fake, upkeep };
}

/** A manager that begins with `enabled` and `active` units and fails the command `failing`. Like systemd, it refuses to start a socket whose service is active. */
function manager({ enabled = [], active = [], failing = "" }: ManagerStart) {
  const units: ManagedUnits = { enabled: new Set(enabled), active: new Set(active) };
  const changes: string[] = [];
  const said: string[] = [];
  const systemctl = (commandArguments: string[]): string => answered(commandArguments, units) ?? changed(commandArguments, { units, changes, failing });
  const hand = (over: Partial<HandoverDependencies> = {}) => handOverSocket(SOCKET, { systemctl, out: (line) => { said.push(line); }, changed: false, keepStopped: true, fresh: [SOCKET], ...over });
  return { units, changes, said, hand, systemctl };
}

/** What the manager says of a `verb` on `unit` that only reads `units` or forgets a failure, or null for a command that changes something. */
function answered([verb, unit]: string[], units: ManagedUnits): string | null {
  if (verb === "is-enabled") return word(units.enabled.has(unit) ? "enabled" : "disabled");
  if (verb === "is-active") return word(units.active.has(unit) ? "active" : "inactive");
  return verb === "reset-failed" ? "" : null;
}

/** `systemctl` exits non-zero for the "no" answers, with the `said` word on stdout. */
function word(said: string): string {
  if (said === "enabled" || said === "active") return `${said}\n`;
  throw Object.assign(new Error("exit 3"), { stdout: `${said}\n` });
}

/** Records the command `commandArguments` in `changes`, fails it when it is `failing`, and applies it to `units`. */
function changed(commandArguments: string[], { units, changes, failing }: ManagerChanges): string {
  changes.push(commandArguments.join(" "));
  if (commandArguments.join(" ") === failing) throw new Error("the manager said no");
  apply(commandArguments, units);
  return "";
}

function apply([verb, ...rest]: string[], units: ManagedUnits): void {
  const unit = rest.at(-1)!;
  if (verb === "enable") units.enabled.add(unit);
  else if (verb === "stop") units.active.delete(unit);
  if (verb === "start" || verb === "restart" || rest[0] === "--now") begin(unit, units);
}

function begin(unit: string, units: ManagedUnits): void {
  if (unit === SOCKET && units.active.has(SERVICE)) throw new Error("Socket service already active, refusing");
  units.active.add(unit);
}

test("HEY-414: the unattended pass of an update hands the port over after the reload, and a second pass changes nothing", () => {
  const { installedDirectory, fake, upkeep } = upgradingHost();
  upkeep();
  const ofReceiver = fake.changes.filter((change) => change.includes("event-receiver"));
  assert.deepEqual(ofReceiver, [`stop ${SERVICE}`, `enable ${SOCKET}`, `restart ${SOCKET}`, `start ${SERVICE}`]);
  assert.ok(fake.changes.indexOf("daemon-reload") < fake.changes.indexOf(`stop ${SERVICE}`));
  assert.ok(existsSync(join(installedDirectory, SOCKET)));
  fake.changes.length = 0;
  upkeep();
  assert.deepEqual(fake.changes, []);
});

test("HEY-414: a socket that cannot start is put back alone: the other units are installed and started, and the pass still fails", () => {
  const { installedDirectory, fake, upkeep } = upgradingHost({ failing: `restart ${SOCKET}` });
  assert.throws(upkeep, new RegExp(`could not hand the port over to ${SOCKET}: the manager said no`));
  assert.equal(existsSync(join(installedDirectory, SOCKET)), false, "so the next pass tries again");
  assert.ok(fake.changes.includes(`disable --now ${SOCKET}`));
  assert.ok(existsSync(join(installedDirectory, "p-tmp-prune.timer")));
  assert.ok(fake.units.active.has("p-tmp-prune.timer"));
  assert.ok(fake.units.active.has(SERVICE));
});
