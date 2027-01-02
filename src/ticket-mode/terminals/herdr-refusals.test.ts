/**
 * HEY-697: what herdr's implementation does with a refusal: what a listing of the watch writes on stderr, which failure means the new pane's shell is not ready, and what a start says of a run whose scope was not made.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { startAgent } from "../pool-start/agent-pane-start.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";
import type { Act } from "./herdr-refusals.types.ts";
import { isPaneShellNotReady } from "./herdr-start.ts";
import type { StartOrder } from "./index.types.ts";
import { terminalsOf } from "./terminals-of.ts";

/** What `act` writes on stderr. */
async function writtenBy(act: Act): Promise<string[]> {
  const written: string[] = [];
  await actCapturing(act, written);
  return written;
}

/** Do `act` with stderr written into `written`, and give stderr back whatever happens. */
async function actCapturing(act: Act, written: string[]): Promise<void> {
  const original = process.stderr.write;
  try {
    process.stderr.write = ((chunk: unknown) => { written.push(String(chunk)); return true; }) as typeof process.stderr.write;
    await act();
  } finally {
    process.stderr.write = original;
  }
}

/** herdr's terminals, every call refused with `refusal`. */
const refusing = (refusal: unknown) => terminalsOf({ herdrCall: async () => { throw refusal; }, settings: { herdrSession: "s" } });

test("HEY-697: a refused listing of the watch writes herdr's own words, as one line", async () => {
  const written = await writtenBy(async () => {
    await refusing(new Error("Command failed: herdr\nerror: first\nerror: second\n")).sessions();
    await refusing(new Error("spawn herdr ETIMEDOUT")).sessions();
    await refusing("herdr said no").sessions();
  });
  assert.deepEqual(written, ["error: first error: second\n", "spawn herdr ETIMEDOUT\n", "herdr said no\n"]);
});

test("HEY-697: a refusal that says the agent or the pane is gone is not written", async () => {
  const written = await writtenBy(async () => {
    await refusing(new Error("Command failed\nagent_not_found")).sessions();
    await refusing(new Error("Command failed\npane_not_found")).sessions();
  });
  assert.deepEqual(written, []);
});

test("HEY-697: a shell that is not ready is read off herdr's stderr, as text or as bytes", () => {
  const busy = '{"error":{"code":"agent_pane_busy"}}';
  assert.equal(isPaneShellNotReady({ stderr: busy }), true);
  assert.equal(isPaneShellNotReady({ stderr: Buffer.from(busy) }), true);
  assert.equal(isPaneShellNotReady({ stderr: "agent_not_found" }), false);
  assert.equal(isPaneShellNotReady(null), false);
});

const noShell = async (): Promise<string> => "{}";

const unreadable = (): never => { throw new Error("not there"); };

/** Run scopes that can read nothing, so no scope is made. */
const noScopes: ScopeSeams = { busctl: async () => {}, isLoaded: async () => false, wait: async () => {}, write: () => {}, list: () => [], scopes: async () => [], read: unreadable };

test("HEY-697: a start whose shell could not be scoped says so under the run's name", async () => {
  const made = poolFixture({ keys: ["NBF-1"], max: 1 });
  const context = newPoolContext(made.store, made.deps({ runScopes: noScopes, trustDirs: () => {}, wait: async () => {} }));
  const opened = { pane: "w1:p1", workspace: "w1" };
  Object.assign(context, { herdrCall: noShell, terminals: { start: async (order: StartOrder) => { await order.beforeAgent(opened.pane); return opened; } } });
  const written = await writtenBy(() => startAgent(context, { name: "t-nbf-1", dir: "/work/x", folder: "/work/x" }, { env: {}, tail: [], what: "NBF-1" }));
  assert.match(written.join(""), /^ticket:serve: NBF-1: run scope not made/m);
});
