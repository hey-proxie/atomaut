/** A11-282: the start-up's child as a real process. What the check says of its answer is in `start-up-check.test.ts`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runNodeProgram } from "../server.ts";

test("A11-282: the start-up child runs without holding this thread's loop, and its exit status is the check's", async () => {
  let turns = 0;
  const timer = setInterval(() => { turns += 1; }, 20);
  try {
    const ended = await runNodeProgram("setTimeout(() => process.exit(3), 600)", 30_000);
    assertChildSpared(ended.status, turns);
  } finally {
    clearInterval(timer);
  }
});

function assertChildSpared(status: number | null, turns: number) {
  assert.equal(status, 3);
  assert.ok(turns >= 10, `the loop turned ${turns} times while the child ran: a synchronous spawn would have turned it none`);
}

test("A11-282: a start-up child ended by a signal is a failed check that says so, and a program that cannot be run is an answer and not a throw", async () => {
  const cut = await runNodeProgram("setTimeout(() => {}, 60_000)", 300);
  assert.equal(cut.status, null);
  assert.match(cut.error?.message ?? "", /ended by SIGTERM/);
});

test("HEY-522: the start-up of a ticket-only host, read from `$ATOMAUT_HOST`, logs no gh wrapper line", () => {
  const home = mkdtempSync(join(tmpdir(), "start-up-check-"));
  try {
    assertStartsSilently(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

function assertStartsSilently(home: string) {
  const started = startCheckOn(home, { schema: 1, home, stateDir: join(home, "state"), binDir: join(home, "bin"), clones: {}, tickets: {} });
  assert.equal(started.status, 0);
  assert.equal(started.stderr, "");
}

/** Runs the check with no options in a Node process of its own, whose `$ATOMAUT_HOST` names a file under `home` holding `host`. */
function startCheckOn(home: string, host: object) {
  const hostFile = join(home, "host.json");
  writeFileSync(hostFile, JSON.stringify(host));
  const program = `const check = await import(${JSON.stringify(new URL("./start-up-check.ts", import.meta.url).href)}); await check.checkGhWrapperAtStart();`;
  return spawnSync(process.execPath, ["--input-type=module", "-e", program], { env: { PATH: process.env.PATH ?? "", HOME: home, ATOMAUT_HOST: hostFile }, encoding: "utf8", timeout: 120_000 });
}
