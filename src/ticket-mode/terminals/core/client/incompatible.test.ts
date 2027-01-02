/** HEY-698: a core the board does not speak to is refused before any work starts. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, test } from "node:test";

import { coreTerminals } from "../runs/core-terminals.ts";
import { fakeCore, HELLO } from "./fake-core.test.support.ts";
import type { Ending, FakeAnswer } from "./fake-core.test.support.types.ts";
import { HC_VERSION } from "./protocol.ts";

const order = { name: "t-nbf-1", folder: "/work", env: {}, agentArguments: [], what: "NBF-1", beforeAgent: async () => {} };

/** A start on a core that greets with `greeting`, ended with its test: the refusal, the socket and what was asked of the core. */
/** What the tests have started, ended after each one. */
const ends: Ending[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

async function startOn(greeting: FakeAnswer) {
  const core = await fakeCore(() => ({ result: null }), greeting);
  const state = mkdtempSync(path.join(tmpdir(), "hc-state-"));
  ends.push(async () => {
    await core.stop();
    rmSync(state, { recursive: true, force: true });
  });
  const terminals = coreTerminals({ socket: core.socket, stateFolder: state, runFolder: () => state, environment: {} });
  const [start] = await Promise.allSettled([terminals.start(order)]);
  const refusal = start.status === "rejected" ? (start.reason as Error).message : "the start was not refused";
  return { refusal, socket: core.socket, asked: core.calls };
}

test("HEY-698: another version refuses the start", async () => {
  const { refusal, socket, asked } = await startOn({ result: { ...HELLO, version: "0.1.24" } });
  assert.match(refusal, new RegExp(`is version 0.1.24.*needs version ${HC_VERSION}`));
  assert.match(refusal, /could not start Claude for NBF-1/);
  assert.ok(refusal.includes(socket));
  assert.deepEqual(asked, [], "nothing was asked of the core, terminal.run least of all");
});

test("HEY-698: another generation refuses the start", async () => {
  const { refusal, socket, asked } = await startOn({ result: { ...HELLO, generation: 2 } });
  assert.match(refusal, /generation 2/);
  assert.match(refusal, /could not start Claude for NBF-1/);
  assert.ok(refusal.includes(socket));
  assert.deepEqual(asked, [], "nothing was asked of the core, terminal.run least of all");
});

test("HEY-698: a core that refuses the greeting refuses the start", async () => {
  const { refusal, socket, asked } = await startOn({ kind: "unsupported_generation" });
  assert.match(refusal, /unsupported_generation/);
  assert.match(refusal, /could not start Claude for NBF-1/);
  assert.ok(refusal.includes(socket));
  assert.deepEqual(asked, [], "nothing was asked of the core, terminal.run least of all");
});

test("HEY-698: a missing method refuses the start, and is named", async () => {
  const { refusal, socket, asked } = await startOn({ result: { ...HELLO, methods: HELLO.methods.filter((method) => method !== "terminal.send") } });
  assert.match(refusal, /without terminal\.send/);
  assert.match(refusal, /could not start Claude for NBF-1/);
  assert.ok(refusal.includes(socket));
  assert.deepEqual(asked, [], "nothing was asked of the core, terminal.run least of all");
});

test("HEY-698: a run that is live is still read on another version of the same generation", async () => {
  const record = { address: "t1", state: "live", pid: 7, labels: {} };
  const core = await fakeCore(() => ({ result: record }), { result: { ...HELLO, version: "0.1.24" } });
  ends.push(core.stop);
  const terminals = coreTerminals({ socket: core.socket, stateFolder: "/state", runFolder: () => "/state", environment: {} });
  await terminals.ready();
  await assert.rejects(terminals.read("core:t1:7", { part: "screen" }), /no run/);
  assert.deepEqual(core.calls.map(({ method }) => method), ["terminal.get"]);
});
