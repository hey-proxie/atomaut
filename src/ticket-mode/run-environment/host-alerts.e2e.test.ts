// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- a stand-in journalctl and git over a temporary folder
/** The host alerts' two live reads that are about a real program: journalctl's exit codes, and git over a checkout that is no repository. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { liveHostAlertReads, softLockupInJournal } from "./host-alerts.ts";

/** An environment whose PATH holds a stand-in for `journalctl` alone: a script that prints `stdout`, then `stderr`, and exits with `code`. */
function journalctl(stdout: string, code: number, stderr = ""): NodeJS.ProcessEnv {
  const directory = temporaryDirectory("host-alerts-journal-");
  const path = join(directory, "journalctl");
  writeFileSync(path, `#!/bin/sh\nprintf '%s' '${stdout}'\nprintf '%s' '${stderr}' >&2\nexit ${code}\n`);
  chmodSync(path, 0o755);
  return { ...process.env, PATH: `${directory}:/usr/bin:/bin` };
}

test("A11-279: the kernel log read answers the first soft lockup's time, none when journalctl finds no line, and an error when it fails", async () => {
  assert.equal(await softLockupInJournal(journalctl("1792941622.5 agents kernel: watchdog: BUG: soft lockup - CPU#8 stuck for 26s!\n", 0)), 1792941622500);
  assert.equal(await softLockupInJournal(journalctl("", 1)), undefined, "journalctl exits 1 with nothing printed when no entry matches");
  await assert.rejects(softLockupInJournal(journalctl("", 1, "Failed to open journal")), "an exit 1 that says something is a failure, not 'none'");
  await assert.rejects(softLockupInJournal(journalctl("", 2)));
  await assert.rejects(softLockupInJournal({ ...process.env, PATH: temporaryDirectory("host-alerts-none-") }), "no journalctl on the PATH is an error");
});

test("HEY-247: the live reads take the project checkouts of the host file", async () => {
  const root = temporaryDirectory("host-alerts-checkouts-");
  mkdirSync(join(root, "checkout"), { recursive: true });
  writeFileSync(join(root, "host.json"), JSON.stringify({ primary: "widgets", projects: [{ id: "widgets", checkout: join(root, "checkout") }] }));
  assert.deepEqual(await liveHostAlertReads(join(root, "host.json")).projectCheckouts?.(), [], "a checkout that is not a repository says nothing");
});
