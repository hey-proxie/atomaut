/**
 * The handover of a port to its socket (HEY-414), with a fake manager that remembers what it was told. No unit of this host is asked about.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { handOverSocket, type HandoverDeps } from "./socket-handover.ts";
import { unitDrift } from "./host-drift-findings-and-notes/systemd-unit-state.ts";

const SOCKET = "p-event-receiver.socket";
const SERVICE = "p-event-receiver.service";

type Units = { enabled: Set<string>; active: Set<string> };

type Start = { enabled?: string[]; active?: string[]; failing?: string };

/** A manager that begins with `enabled` and `active` units and fails the command `failing`. Like systemd, it refuses to start a socket whose service is active. */
function manager({ enabled = [], active = [], failing = "" }: Start) {
  const units: Units = { enabled: new Set(enabled), active: new Set(active) };
  const changes: string[] = [];
  const said: string[] = [];
  const systemctl = (args: string[]): string => answered(args, units) ?? changed(args, { units, changes, failing });
  const hand = (over: Partial<HandoverDeps> = {}) => handOverSocket(SOCKET, { systemctl, out: (line) => { said.push(line); }, changed: false, keepStopped: true, fresh: [SOCKET], ...over });
  return { units, changes, said, hand };
}

/** What the manager says of a `verb` on `unit` that only reads `units` or forgets a failure, or null for a command that changes something. */
function answered([verb, unit]: string[], units: Units): string | null {
  if (verb === "is-enabled") return word(units.enabled.has(unit) ? "enabled" : "disabled");
  if (verb === "is-active") return word(units.active.has(unit) ? "active" : "inactive");
  return verb === "reset-failed" ? "" : null;
}

/** `systemctl` exits non-zero for the "no" answers, with the `said` word on stdout. */
function word(said: string): string {
  if (said === "enabled" || said === "active") return `${said}\n`;
  throw Object.assign(new Error("exit 3"), { stdout: `${said}\n` });
}

/** Records the command `args` in `changes`, fails it when it is `failing`, and applies it to `units`. */
function changed(args: string[], { units, changes, failing }: { units: Units; changes: string[]; failing: string }): string {
  changes.push(args.join(" "));
  if (args.join(" ") === failing) throw new Error("the manager said no");
  apply(args, units);
  return "";
}

function apply([verb, unit]: string[], units: Units): void {
  if (verb === "enable") units.enabled.add(unit);
  if (verb === "stop") units.active.delete(unit);
  if (verb === "start" || verb === "restart") begin(unit, units);
}

function begin(unit: string, units: Units): void {
  if (unit === SOCKET && units.active.has(SERVICE)) throw new Error("Socket service already active, refusing");
  units.active.add(unit);
}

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
  const state = { unit: SOCKET, present: true, current: true, identityRevert: [] as string[] };
  assert.deepEqual(unitDrift([{ ...state, enabled: "disabled", active: "inactive" }]).map(({ problem }) => problem), ["SOCKET NOT ENABLED"]);
  assert.deepEqual(unitDrift([{ ...state, enabled: "enabled", active: "failed" }]).map(({ problem }) => problem), ["SOCKET ENABLED BUT NOT LISTENING"]);
  assert.deepEqual(unitDrift([{ ...state, enabled: "enabled", active: "active" }]), []);
});
