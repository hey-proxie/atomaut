/** HEY-387: the environment the supervisor gives a ticket process's command */
import assert from "node:assert/strict";
import { test } from "node:test";

import { commandEnvironment } from "./command-environment.ts";
import { specWith } from "./process.test.support.ts";

const UNIT = { PATH: "/bin", HOME: "/home/me", LANG: "C", XDG_RUNTIME_DIR: "/run/user/7", DBUS_SESSION_BUS_ADDRESS: "disabled:", INVOCATION_ID: "abc" };

test("HEY-387: the command gets the runtime directory with the session bus off, and nothing that is neither passed nor named", () => {
  assert.deepEqual(commandEnvironment(specWith(), UNIT), { PATH: "/bin", HOME: "/home/me", LANG: "C", XDG_RUNTIME_DIR: "/run/user/7", DBUS_SESSION_BUS_ADDRESS: "disabled:" });
});

test("HEY-387: a named session bus is the caller's own value", () => {
  const spec = specWith({ env: ["DBUS_SESSION_BUS_ADDRESS"] });
  assert.equal(commandEnvironment(spec, { ...UNIT, DBUS_SESSION_BUS_ADDRESS: "unix:path=/own" }).DBUS_SESSION_BUS_ADDRESS, "unix:path=/own");
});

test("HEY-387: a unit with no session bus variable still gives the command one that is off", () => {
  assert.deepEqual(commandEnvironment(specWith({ env: ["DBUS_SESSION_BUS_ADDRESS"] }), { PATH: "/bin" }), { PATH: "/bin", DBUS_SESSION_BUS_ADDRESS: "disabled:" });
});

test("HEY-711: the command gets the gh routing variables its unit has", () => {
  const routing = { GH_CONFIG_DIR: "/home/me/workers/gh", ATOMAUT_GH_ROLE: "workers", HERDR_WORKSPACE_ID: "w9", HERDR_SOCKET_PATH: "/run/herdr/own.sock" };
  assert.deepEqual(commandEnvironment(specWith(), { ...UNIT, ...routing }), { ...commandEnvironment(specWith(), UNIT), ...routing });
});
