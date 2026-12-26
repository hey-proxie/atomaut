// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the tracker, the clock and the restart reads are injected; the pool is driven over fakes and nothing is spawned
import { test } from "node:test";
import type { Release } from "./index.types.ts";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { poolFixture } from "./pool-fixture.ts";
import { herdrName } from "./pool.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { newPoolContext } from "./pool-context.ts";
import { closesSettled, closesSettledWithin, closeWorkspaceLater } from "./pool-close.ts";
import type { PoolDependencies } from "./pool-seams.types.ts";
import { programStandIns } from "./fixtures/program-stand-ins.test.support.ts";

const NEVER_USED = { assigned: async () => [], read: async () => { throw new Error("unused"); }, download: async () => [] };

/** A herdrAsync that holds each `workspace close` until `release` is called, and records every call it was asked. */
function holdingCloses() {
  const asked: string[][] = [];
  const held: Release[] = [];
  const herdrAsync: NonNullable<PoolDependencies["herdrAsync"]> = (arguments_) => {
    asked.push(arguments_);
    return arguments_.includes("close") ? new Promise<string>((resolve) => { held.push(() => resolve("{}")); }) : Promise.resolve("{}");
  };
  return { asked, herdrAsync, release: () => { for (const resolve of held.splice(0)) resolve(); } };
}

function contextOver(herdrAsync: NonNullable<PoolDependencies["herdrAsync"]>) {
  const made = poolFixture();
  return newPoolContext(made.store, { settings: made.settings, source: NEVER_USED, codeHost: {} as never, ...programStandIns(), hook: { node: "n", bin: "b" }, herdr: made.herdr.run, herdrAsync });
}

test("A11-282: closeWorkspaceLater asks herdr to close the workspace in the board's session and returns before herdr answers", async () => {
  const held = holdingCloses();
  const context = contextOver(held.herdrAsync);
  closeWorkspaceLater(context, "w7");
  assert.deepEqual(held.asked, [["--session", "tickets", "workspace", "close", "w7"]]);
  assert.equal(context.workspaceCloses.size, 1, "the close is out until herdr answers");
  held.release();
  await closesSettled(context);
  assert.equal(context.workspaceCloses.size, 0, "an answered close leaves nothing out");
});

test("A11-282: closesSettled waits for a close that is out, so a start opens its workspace after the one it replaces is closed", async () => {
  const held = holdingCloses();
  const context = contextOver(held.herdrAsync);
  closeWorkspaceLater(context, "w7");
  const states: string[] = [];
  const settled = (async () => { await closesSettled(context); states.push("settled"); })();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(states, [], "still waiting while herdr has not answered");
  held.release();
  await settled;
  assert.deepEqual(states, ["settled"]);
});

test("A11-282: a close herdr refuses is not thrown into the pass and is no longer out", async () => {
  const context = contextOver(async () => { throw Object.assign(new Error("herdr exited 1"), { stdout: JSON.stringify({ error: { message: "workspace_not_found" } }) }); });
  closeWorkspaceLater(context, "w7");
  await closesSettled(context);
  assert.equal(context.workspaceCloses.size, 0);
});

test("A11-282: a run that ends is closed through herdrCall, and the pass's fill waits for that close without the pass holding the loop", async () => {
  const held = holdingCloses();
  const made = poolFixture({ keys: ["NBF-1"] });
  const pool = made.restart({ herdrAsync: (arguments_, timeoutMs) => (arguments_.includes("close") ? held.herdrAsync(arguments_, timeoutMs) : Promise.resolve(made.herdr.run(arguments_))) });
  await pool.tick();
  made.status.set(herdrName("NBF-1"), "working");
  await pool.tick();
  writeFileSync(join(ticketDirectory(made.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "checked", reason: "nothing to change" }));
  made.status.set(herdrName("NBF-1"), "idle");
  let isPassed = false;
  const pass = (async () => { await pool.tick(); isPassed = true; })();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(held.asked.filter((arguments_) => arguments_.includes("close")).length, 1, "the ended run's workspace is closed through the async seam");
  assert.equal(made.herdr.calls.filter((arguments_) => arguments_.includes("close")).length, 0, "and not through the synchronous call that holds the board thread");
  assert.equal(isPassed, false, "the pass's fill waits for the close, so settleSessions never lists a workspace that is closing");
  held.release();
  await pass;
  assert.equal(isPassed, true);
});

test("A11-282: an ending instance waits for the closes it asked, and no longer than its limit", async () => {
  const held = holdingCloses();
  const context = contextOver(held.herdrAsync);
  closeWorkspaceLater(context, "w7");
  const started = Date.now();
  await closesSettledWithin(context, 40);
  assert.ok(Date.now() - started >= 30, "it waited for the close that herdr had not answered");
  assert.equal(context.workspaceCloses.size, 1, "and gave up on it at the limit, the close still out");
  held.release();
  await closesSettledWithin(context, 5_000);
  assert.equal(context.workspaceCloses.size, 0);
});
