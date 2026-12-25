/**
 * The handover of a port to its socket (HEY-414), with a fake manager that remembers what it was told. No unit of this host is asked about.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { manager, SERVICE, SOCKET } from "./socket-handover.test.support.ts";
import { unitDrift } from "./host-drift-findings-and-notes/systemd-unit-state.ts";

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

test("HEY-414: a socket that listens and is not enabled names the command that enables it, since no install touches one that listens", () => {
  const [finding] = unitDrift([{ unit: SOCKET, present: true, current: true, identityRevert: [], enabled: "disabled", active: "active" }]);
  assert.equal(finding.manualFix, true);
  assert.match(finding.detail, new RegExp(`systemctl --user enable ${SOCKET}`));
});
