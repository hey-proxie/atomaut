/** HEY-698: the client of a core, on a fake socket. */
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { TerminalUnansweredError } from "../../unanswered.ts";
import { hcClient } from "./client.ts";
import { HcRefusedError } from "./errors.ts";
import { fakeCore, HELLO } from "./fake-core.test.support.ts";
import type { Answering, Ending } from "./fake-core.test.support.types.ts";
import { helloOf, terminalOf, terminalsIn, textOf } from "./guards.ts";
import type { HcLimits } from "./index.types.ts";
import { HC_GENERATION } from "./protocol.ts";
import { HcUnusableError } from "./unusable.ts";

/** What the tests have started, ended after each one. */
const ends: Ending[] = [];
afterEach(async () => {
  for (const end of ends.splice(0)) await end();
});

async function rig(answer: Answering, limits?: Partial<HcLimits>) {
  const core = await fakeCore(answer);
  const client = hcClient({ socket: core.socket, ...(limits !== undefined && { limits }) });
  ends.push(async () => {
    client.close();
    await core.stop();
  });
  return { core, client };
}

/** Long enough for the handles of the tests before to have closed. */
const CLOSING_MS = 100;
const pipes = (): number => process.getActiveResourcesInfo().filter((resource) => resource === "PipeWrap").length;

const line = (id: number, result: unknown): string => `${JSON.stringify({ jsonrpc: "2.0", id, result })}\n`;

test("HEY-698: answers that come out of order reach the calls that asked, on one connection", async () => {
  const held: number[] = [];
  const { core, client } = await rig(({ id }) => {
    held.push(id);
    return held.length < 2 ? { silent: true } : { chunks: () => [line(held[1] as number, "second"), line(held[0] as number, "first")] };
  });
  await client.hello();
  assert.deepEqual(await Promise.all([client.call("terminal.list", {}), client.call("terminal.get", {})]), ["first", "second"]);
  assert.equal(core.connections(), 1);
});

test("HEY-698: calls made together share one connection, at first and after it is lost", async () => {
  let asked = 0;
  const { core, client } = await rig(() => {
    asked += 1;
    return asked === 3 ? { hangUp: true } : { result: "ok" };
  });
  await Promise.all([client.call("terminal.list", {}), client.call("terminal.get", {})]);
  assert.equal(core.connections(), 1);
  await assert.rejects(client.call("terminal.list", {}), TerminalUnansweredError);
  await Promise.all([client.call("terminal.list", {}), client.call("terminal.get", {})]);
  assert.equal(core.connections(), 2);
});

test("HEY-698: an answer whose error is null is an answer", async () => {
  const { client } = await rig(() => ({ chunks: (id) => [`${JSON.stringify({ jsonrpc: "2.0", id, result: "ok", error: null })}\n`] }));
  assert.equal(await client.call("terminal.list", {}), "ok");
});

test("HEY-698: an idle connection does not keep the process up", async () => {
  const { client } = await rig(() => ({ result: "ok" }));
  await sleep(CLOSING_MS);
  const before = pipes();
  await client.call("terminal.list", {});
  assert.equal(pipes() - before, 1, "only the fake core's end of the connection holds the loop");
});

test("HEY-698: an answer cut inside a UTF-8 character is put together", async () => {
  const { client } = await rig(() => ({
    chunks: (id) => {
      const bytes = Buffer.from(line(id, "é€"));
      const cut = bytes.indexOf(Buffer.from("€")) + 1;
      return [bytes.subarray(0, cut), bytes.subarray(cut)];
    },
  }));
  assert.equal(await client.call("terminal.read", {}), "é€");
});

test("HEY-698: two messages in one chunk are both read, and a notification between them is passed over", async () => {
  const held: number[] = [];
  const note = `${JSON.stringify({ jsonrpc: "2.0", method: "surprise", params: {} })}\n`;
  const { client } = await rig(({ id }) => {
    held.push(id);
    return held.length < 2 ? { silent: true } : { chunks: () => [line(held[0] as number, 1) + note + line(held[1] as number, 2)] };
  });
  await client.hello();
  assert.deepEqual(await Promise.all([client.call("terminal.list", {}), client.call("terminal.list", {})]), [1, 2]);
});

test("HEY-698: an error answer is a refusal of its kind, and the connection goes on", async () => {
  const { core, client } = await rig(({ method }) => (method === "terminal.get" ? { kind: "not_found" } : { result: "ok" }));
  await assert.rejects(client.call("terminal.get", {}), (error) => error instanceof HcRefusedError && error.kind === "not_found");
  assert.equal(await client.call("terminal.list", {}), "ok");
  assert.equal(core.connections(), 1);
});

test("HEY-698: a line over the limit closes the connection and the call is unanswered, whole or not", async () => {
  for (const ending of ["\n", ""]) {
    const { client } = await rig(() => ({ chunks: () => [`${"x".repeat(2000)}${ending}`] }), { lineBytes: 1000, answerMs: 60_000 });
    await assert.rejects(client.call("terminal.list", {}), (error) => error instanceof TerminalUnansweredError && /passed 1000 bytes/.test(error.message));
  }
});

test("HEY-698: a line that is no message closes the connection", async () => {
  const { client } = await rig(() => ({ chunks: () => ["nonsense\n"] }));
  await assert.rejects(client.call("terminal.list", {}), /no message/);
});

test("HEY-698: a closed connection fails every call out on it, and the next call connects again", async () => {
  let asked = 0;
  const { core, client } = await rig(() => {
    asked += 1;
    if (asked === 1) return { silent: true };
    return asked === 2 ? { hangUp: true } : { result: "back" };
  });
  await client.hello();
  const out = await Promise.allSettled([client.call("terminal.list", {}), client.call("terminal.get", {})]);
  assert.deepEqual(out.map((each) => each.status === "rejected" && each.reason instanceof TerminalUnansweredError), [true, true]);
  assert.equal(await client.call("terminal.list", {}), "back");
  assert.equal(core.connections(), 2);
});

test("HEY-698: an answer over its time is unanswered, and a send is given longer", async () => {
  const { client } = await rig(({ method, id }) => (method === "terminal.send" ? { chunks: () => ["", "", "", "", "", "", line(id, "sent")] } : { silent: true }), { answerMs: 50, sendMs: 5000 });
  assert.equal(await client.call("terminal.send", {}), "sent");
  await assert.rejects(client.call("terminal.list", {}), /no answer in 50 ms/);
});

test("HEY-698: a socket whose folder others can write to is not connected to", async () => {
  const { core, client } = await rig(() => ({ result: null }));
  chmodSync(core.folder, 0o722);
  await assert.rejects(client.hello(), HcUnusableError);
  assert.equal(core.connections(), 0);
});

test("HEY-698: a file that is no socket, another user's socket and no socket at all are refused", async () => {
  const { core } = await rig(() => ({ result: null }));
  const file = path.join(core.folder, "file");
  writeFileSync(file, "");
  await assert.rejects(hcClient({ socket: file }).hello(), HcUnusableError);
  await assert.rejects(hcClient({ socket: core.socket, uid: (process.getuid?.() ?? 0) + 1 }).hello(), HcUnusableError);
  await assert.rejects(hcClient({ socket: path.join(core.folder, "none") }).hello(), (error) => error instanceof TerminalUnansweredError && /owner of the host starts hc/.test(error.message));
});

test("HEY-698: the greeting states the generation the board speaks", async () => {
  const { core, client } = await rig(() => ({ result: null }));
  await client.hello();
  assert.deepEqual(core.greetings.map(({ params }) => params), [{ generation: HC_GENERATION }]);
});

test("HEY-698: a greeting whose methods are not names is unanswered", () => {
  assert.throws(() => helloOf({ ...HELLO, methods: [1] }), TerminalUnansweredError);
});

test("HEY-698: an answer of another shape is unanswered", () => {
  const record = { address: "t1", state: "live", pid: 4, labels: { a: "b" } };
  assert.deepEqual(terminalsIn({ terminals: [record] }), [record]);
  for (const wrong of [null, [], { terminals: {} }, { terminals: [{ ...record, address: 1 }] }, { terminals: [{ ...record, state: null }] }, { terminals: [{ ...record, pid: "4" }] }, { terminals: [{ ...record, pid: 0 }] }, { terminals: [{ ...record, labels: { a: 1 } }] }, { terminals: [{ ...record, labels: null }] }]) {
    assert.throws(() => terminalsIn(wrong), TerminalUnansweredError);
  }
  assert.throws(() => terminalOf("terminal.get", {}), TerminalUnansweredError);
  assert.throws(() => textOf({ text: 1 }), TerminalUnansweredError);
});
