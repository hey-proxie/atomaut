// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the one real process is a stub `fleet` script on a PATH of its own
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { FleetClientAbsent, fleetStatusVia } from "./read.ts";
import { boxRecordOf } from "./record.ts";

/** A `fleet` on a PATH of its own, which is the one the read runs: a script of `body`, cut after `timeoutMs`. */
const fleetThat = (body: string, timeoutMs?: number) => {
  const directory = temporaryDirectory("fleet-boxes-read-");
  const path = join(directory, "fleet");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return fleetStatusVia({ timeoutMs, env: { ...process.env, PATH: `${directory}:${process.env.PATH}` } });
};

test("HEY-209: the client is run with status --json and no shell, rejects on a non-zero exit, and is cut when it outlives its timeout", async () => {
  const printed = await fleetThat('echo "$*"')();
  assert.equal(printed.trim(), "status --json");
  await assert.rejects(fleetThat('echo "no control plane" >&2; exit 3')(), /^Error: fleet status failed: no control plane$/);
  const started = Date.now();
  await assert.rejects(fleetThat("exec sleep 30", 200)(), /^Error: fleet status did not answer in 0.2 s$/);
  assert.ok(Date.now() - started < 5_000, "the program that outlives its timeout does not hold the read");
  await assert.rejects(fleetStatusVia({ env: { PATH: "" } })(), FleetClientAbsent, "a host with no fleet program");
});

test("HEY-209: the host's command comes first, and a pnpm banner before the JSON is read past", async () => {
  const directory = temporaryDirectory("fleet-boxes-command-");
  const script = join(directory, "client.sh");
  writeFileSync(script, '#!/bin/sh\necho "> control@0.0.0 fleet"\necho\necho "{\\"boxAlerts\\":[{\\"box\\":2,\\"condition\\":\\"unreachable\\",\\"since\\":1000,\\"args\\":\\"$*\\"}]}"\n');
  chmodSync(script, 0o755);
  const text = await fleetStatusVia({ command: [script, "--silent", "run", "fleet", "--"], env: { PATH: "" } })();
  assert.match(text, /--silent run fleet -- status --json/);
  assert.deepEqual(boxRecordOf(text), { alerts: [{ box: "2", condition: "unreachable", since: 1000 }], skipped: [] });
});
