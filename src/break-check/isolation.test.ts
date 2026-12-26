/** HEY-439: the variables a run of the tests is not given */
import assert from "node:assert/strict";
import { test } from "node:test";
import { closedEnvironment } from "./isolation.ts";

test("HEY-439: only the tool's variables that name a path are taken out, with the ways to the manager and the ssh agent", () => {
  const environment = { ATOMAUT_HOST: "/h/host.json", AGENT_ORG_HOME: "~/o", ATOMAUT_TICKET: "HEY-1", OTHER_HOME: "/h" };
  const ways = ["-u", "DBUS_SESSION_BUS_ADDRESS", "-u", "XDG_RUNTIME_DIR", "-u", "SSH_AUTH_SOCK"];
  assert.deepEqual(closedEnvironment(environment, "/home", "/tmp"), [...ways, "-u", "ATOMAUT_HOST", "-u", "AGENT_ORG_HOME", "HOME=/home", "TMPDIR=/tmp"]);
});
