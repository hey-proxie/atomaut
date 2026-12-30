/** HEY-123: `bin.ts` keeps the rule it applies for launchd from the program it runs. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { programEnvironment } from "./bin/bin-program.ts";

const UNDER_LAUNCHD = { ATOMAUT_REFUSED_EXIT: "0" };

test("the variable never reaches the program: a command a worker runs under the instance keeps its own exit 2", () => {
  const given = { ...UNDER_LAUNCHD, PATH: "/usr/bin", ATOMAUT_HOST: "/h.json" };
  for (const command of ["ticket:serve", "messaging:listen"]) {
    assert.deepEqual(programEnvironment(command, given, { hostFile: () => "/unused.json" }), { PATH: "/usr/bin", ATOMAUT_HOST: "/h.json" });
  }
});

const account = (): string => "/gh/workers";

test("HEY-267: state:path is handed the host file and no gh account", () => {
  const given = { PATH: "/usr/bin" };
  assert.deepEqual(programEnvironment("state:path", given, { hostFile: () => "/h.json", ghConfigDir: account }), { PATH: "/usr/bin", ATOMAUT_HOST: "/h.json" });
  assert.deepEqual(programEnvironment("state:path", { ATOMAUT_HOST: "/own.json" }, { hostFile: () => "/unused.json", ghConfigDir: account }), { ATOMAUT_HOST: "/own.json" });
  assert.deepEqual(programEnvironment("ticket:serve", given, { hostFile: () => "/h.json", ghConfigDir: account }), { PATH: "/usr/bin", ATOMAUT_HOST: "/h.json", GH_CONFIG_DIR: "/gh/workers" });
  assert.deepEqual(programEnvironment("doctor", given, { hostFile: () => "/h.json", ghConfigDir: account }), given);
});

test("HEY-600: voice:enrol alone is handed the state directory, which its plugin's program may not read a host file for", () => {
  const given = { PATH: "/usr/bin", ATOMAUT_STATE_DIR: "/stale" };
  const options = { hostFile: () => "/unused.json", stateDir: () => "/srv/state" };
  assert.deepEqual(programEnvironment("voice:enrol", given, options), { PATH: "/usr/bin", ATOMAUT_STATE_DIR: "/srv/state" });
  assert.deepEqual(programEnvironment("doctor", { PATH: "/usr/bin" }, options), { PATH: "/usr/bin" });
});
