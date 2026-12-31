import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { withoutKeys } from "../../lib/values/without-keys.ts";
import { assertSaysAndTouchesNothing, freshDirectory, hostFile, TICKET_ONLY, WHY } from "./ticket-only-host-host-check.test.support.ts";

const HOST_UNITS = fileURLToPath(new URL("../../commands/host-units-cli.ts", import.meta.url));
const ROW_MODE_NO_PRIMARY = { schema: 1, home: "/home/agent", projects: [{ id: "app", checkout: "/home/agent/projects/app" }], clones: {}, tickets: { port: 4899 } };

/** `host-units/` on `host`, in a new empty `HOME`, which the result names. */
function hostCheck(host: object) {
  const home = freshDirectory();
  const run = spawnSync(process.execPath, [HOST_UNITS], {
    encoding: "utf8", env: { ...withoutKeys(process.env, "ATOMAUT_TICKET"), ATOMAUT_HOST: hostFile(host), HOME: home }, stdio: ["ignore", "pipe", "pipe"], timeout: 60_000,
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr, home };
}

test("HEY-150: host-units.ts run as a program on a ticket-only host loads and says nothing was checked, exit 0, reading no declaration", () => {
  assertSaysAndTouchesNothing(hostCheck(TICKET_ONLY), `host check: nothing checked, ${WHY}`, /HostConfigRefusalError|projects|REFUSED/);
});

test("HEY-150: a row-mode host with no primary still refuses for the primary in host:check", () => {
  const run = hostCheck(ROW_MODE_NO_PRIMARY);
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /field `primary` REFUSED: it is missing/);
  assert.doesNotMatch(run.stdout, /ticket-only/);
});
