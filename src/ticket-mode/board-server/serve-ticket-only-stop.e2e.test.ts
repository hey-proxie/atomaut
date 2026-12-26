// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every child runs `ticket:serve` against a fake herdr on PATH and a key file; nothing reaches GitHub, Linear or the real herdr
/**
 * What a running `ticket:serve` reads and ends: the stored deliveries, and the checks it started.
 * The request thread starts the Plugins checks as process groups of their own, whose exit handlers do not run when the instance exits, so stopping the instance must end them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { freePort, hostFile, runServe } from "./serve-ticket-only-host.test.support.ts";

test("A11-282: stopping the instance stops the plugin checks it started, and the programs they run", async () => {
  const root = temporaryDirectory("serve-stop-checks-");
  const pidFile = join(root, "gh.pid");
  const host = await hostFile(root, {});
  const outcome = await runServe(host, root, { gh: `echo $$ > ${pidFile}\nexec sleep 60`, stopWhen: () => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "" });
  const pid = Number(readFileSync(pidFile, "utf8"));
  try {
    assert.equal(outcome.code, 143, outcome.stderr);
    await assertCheckEnded(pid);
  } finally {
    try { process.kill(pid, "SIGKILL"); } catch {
      // eslint-disable-next-line clean-code/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
      // already gone
    }
  }
});

async function assertCheckEnded(pid: number): Promise<void> {
  const alive = await awaitEnded(pid);
  assert.equal(alive, false, "the gh a check started ended with the instance");
}

/**
 * Waits for `pid` to end, after at most 100 polls of 30ms.
 * @param pid the process to watch
 * @returns true while `pid` is still alive
 */
async function awaitEnded(pid: number): Promise<boolean> {
  let isAlive = true;
  for (let waited = 0; isAlive && waited < 100; waited += 1) {
    try {
      process.kill(pid, 0);
      await new Promise((done) => { setTimeout(done, 30); });
    } catch {
      isAlive = false;
    }
  }
  return isAlive;
}

test("HEY-287: ticket:serve on a host with a webhook receiver looks at the stored deliveries, by a cursor of its own", async () => {
  const root = temporaryDirectory("serve-webhook-");
  const events = { source: "webhook", receiver: { port: await freePort(), secretPath: join(root, "secret"), tunnel: "tailscale" } };
  const host = await hostFile(root, { events });
  const cursor = join(root, "state", "tickets", "github-events.cursor");
  const outcome = await runServe(host, root, { stopWhen: () => existsSync(cursor) });
  assert.equal(existsSync(cursor), true, outcome.stderr);
  assert.doesNotMatch(outcome.stderr, /change hints: the host file's events could not be read/);
});
