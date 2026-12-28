/** HEY-441: with programs ended late, a signal arrives late, a question whether a process lives does not, and the programs started are not patched. */
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";

import { LATE_MS } from "../../../scripts/slow-core/late-end-setup.ts";
import { present } from "../../lib/present.ts";
import type { End, WaitingChild } from "./late-end.e2e.types.ts";

/** A timer may fire a few milliseconds early by the clock it is measured with. */
const CLOCK_SLACK_MS = 50;
const PATCH_PROBE = "console.log(Symbol.for('atomaut.slow-core.late-end') in globalThis); setInterval(() => {}, 1000);";

const timers = (): number => process.getActiveResourcesInfo().filter((resource) => resource === "Timeout").length;

async function waitingChild(): Promise<WaitingChild> {
  const child = spawn(process.execPath, ["-e", PATCH_PROBE], { stdio: ["ignore", "pipe", "inherit"] });
  const [said] = await once(child.stdout, "data");
  return { child, said: String(said).trim() };
}

async function msUntilExit(child: ChildProcess, end: End): Promise<number> {
  const asked = Date.now();
  const exited = once(child, "exit");
  end();
  await exited;
  return Date.now() - asked;
}

test("child.kill and process.kill send their signal a second late", async () => {
  const [first, second] = [await waitingChild(), await waitingChild()];
  const taken = await Promise.all([
    msUntilExit(first.child, () => {
      assert.equal(first.child.kill("SIGTERM"), true);
      assert.equal(first.child.killed, true, "killed reads true as soon as it is asked for");
    }),
    msUntilExit(second.child, () => process.kill(present(second.child.pid, "the process id of the second child"), "SIGTERM")),
  ]);
  for (const ms of taken) assert.ok(ms >= LATE_MS - CLOCK_SLACK_MS, `ended after ${ms} ms`);
});

test("a signal that ends nothing goes through at once, a process that is gone is still an error, and a started program has no patch", async () => {
  const { child, said } = await waitingChild();
  assert.equal(said, "false");
  const waiting = timers();
  assert.equal(child.kill(0), true);
  assert.equal(process.kill(present(child.pid, "the process id of the child"), 0), true);
  assert.equal(child.kill("SIGWINCH"), true);
  assert.equal(process.kill(present(child.pid, "the process id of the child"), "SIGWINCH"), true);
  assert.equal(timers(), waiting, "nothing is left to send later");
  await msUntilExit(child, () => child.kill("SIGKILL"));
  assert.equal(child.kill(), false);
  assert.throws(() => process.kill(present(child.pid, "the process id of the child"), "SIGTERM"), { code: "ESRCH" });
});
