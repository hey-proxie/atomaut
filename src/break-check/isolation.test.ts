/** HEY-439: the variables a run of the tests is not given */
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { closedEnvironment } from "./isolation.ts";

test("HEY-439: only the tool's variables that name a path are taken out, with the ways to the manager and the ssh agent", () => {
  const environment = { ATOMAUT_HOST: "/h/host.json", AGENT_ORG_HOME: "~/o", ATOMAUT_TICKET: "HEY-1", OTHER_HOME: "/h", HOME: "/h" };
  const ways = ["-u", "DBUS_SESSION_BUS_ADDRESS", "-u", "XDG_RUNTIME_DIR", "-u", "SSH_AUTH_SOCK"];
  assert.deepEqual(closedEnvironment(environment, "/home", "/tmp"), [...ways, "-u", "ATOMAUT_HOST", "-u", "AGENT_ORG_HOME", "HOME=/home", "TMPDIR=/tmp",
    "COREPACK_HOME=/h/.cache/node/corepack", "COREPACK_ENABLE_NETWORK=0", "pnpm_config_verify_deps_before_run=false", "npm_config_verify_deps_before_run=false"]);
});

const folderOf = (environment: NodeJS.ProcessEnv): string | undefined => closedEnvironment(environment, "/home", "/tmp").find((change) => change.startsWith("COREPACK_HOME="));

test("HEY-505: a run is told the person's corepack cache, by corepack's own order", () => {
  assert.equal(folderOf({ COREPACK_HOME: "/own", XDG_CACHE_HOME: "/xdg", HOME: "/h" }), "COREPACK_HOME=/own");
  assert.equal(folderOf({ XDG_CACHE_HOME: "/xdg", HOME: "/h" }), "COREPACK_HOME=/xdg/node/corepack");
  assert.equal(folderOf({ HOME: "/h" }), "COREPACK_HOME=/h/.cache/node/corepack");
  assert.equal(folderOf({}), `COREPACK_HOME=${join(homedir(), ".cache/node/corepack")}`);
});
