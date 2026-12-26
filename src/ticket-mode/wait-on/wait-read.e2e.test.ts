// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the one real process is a stub `fleet` script
/** The real run of the fleet program behind `wait-read.test.ts`: no shell, the host's command, and the timeout that cuts it. */
import { test } from "node:test";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { fleetJobStatusVia, readWait } from "./wait-read.ts";
import type { WaitSeams } from "./wait-read.types.ts";
import assert from "node:assert/strict";

test("A11-245: the fleet program is run with no shell, answers what it printed, and is cut when it outlives its timeout", async () => {
  const fleetThat = (body: string, timeoutMs?: number) => {
    const directory = temporaryDirectory("wait-read-");
    const path = join(directory, "fleet");
    writeFileSync(path, `#!/bin/sh\n${body}\n`);
    chmodSync(path, 0o755);
    return fleetJobStatusVia({ timeoutMs, env: { ...process.env, PATH: `${directory}:${process.env.PATH}` } });
  };
  assert.deepEqual(JSON.parse(await fleetThat(String.raw`echo "{\"state\":\"running\",\"args\":\"$*\"}"`)("fj-1")),{ state: "running", args: "job status fj-1 --json" });
  await assert.rejects(fleetThat('echo "no such job" >&2; exit 3')("fj-1"), /^Error: fleet job status fj-1 failed: no such job$/);
  const started = Date.now();
  await assert.rejects(fleetThat("exec sleep 30", 200)("fj-1"), /^Error: fleet job status fj-1 did not answer in 0.2 s$/);
  assert.ok(Date.now() - started < 5_000, "the program that outlives its timeout does not hold the read");
  await assert.rejects(fleetJobStatusVia({ env: { PATH: "" } })("fj-1"), /failed: /, "a box with no fleet program");
  const refusing = fleetThat('echo "ran" > /dev/null');
  for (const id of ["--help", "-h", "a b", ""]) await assert.rejects(refusing(id), /is not a fleet job ID/, `an ID of ${JSON.stringify(id)} is never handed to the program`);
});

const via = (output: string) => readWait({ kind: "fleetJob", id: "fj-1" }, { fleetJobStatus: async () => output } as unknown as WaitSeams);

test("HEY-187: the client is the host's command: its own arguments come first, and a pnpm banner before the JSON is read past", async () => {
  const directory = temporaryDirectory("wait-read-command-");
  const script = join(directory, "client.sh");
  writeFileSync(script, '#!/bin/sh\necho "> control@0.0.0 fleet"\necho\necho "{\\"state\\":\\"done\\",\\"results\\":\\"/srv/r\\",\\"args\\":\\"$*\\"}"\n');
  chmodSync(script, 0o755);
  const text = await fleetJobStatusVia({ command: [script, "--silent", "run", "fleet", "--"], env: { PATH: "" } })("fj-1");
  const json = text.slice(text.indexOf("{"));
  assert.equal(JSON.parse(json).args,"--silent run fleet -- job status fj-1 --json", "the prefix, then job status <id> --json");
  { const result = await via(text); assert.equal(result.status, "finished", "a banner, a blank line, then the JSON"); }
  { const result = await via('> control@0.0.0 fleet\n> node cli.ts job status fj-1 --json\n\n{\n  "state": "running"\n}\n'); assert.equal(result.status, "pending", "a status over several lines"); }
  { const result = await via("> control@0.0.0 fleet\nno job here"); assert.equal(result.status, "unreadable", "text with no line that starts with { is unreadable"); }
  { const result = await via('> banner\n{"state": '); assert.equal(result.status, "unreadable", "a cut-off status is unreadable"); }
  { const result = await via('> banner\n{"nostate":1}'); assert.equal(result.status, "unreadable", "JSON with no state is unreadable"); }
  await assert.rejects(fleetJobStatusVia({ command: ["/nonexistent/client"] })("fj-1"), /failed: spawn \/nonexistent\/client ENOENT/, "a command that cannot start says why");
});
