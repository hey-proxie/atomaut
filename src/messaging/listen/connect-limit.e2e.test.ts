/**
 * A real `fetch` of a host with two addresses, the first of which accepts only after Node's 250 ms: its server is busy with a full backlog, so the connection is made when the SYN is sent again.
 */
import assert from "node:assert/strict";
import dns from "node:dns";
import { connect, getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout, type Socket } from "node:net";
import { test } from "node:test";
import { Worker } from "node:worker_threads";

import type { Answer, Arrange, BusyServer } from "./connect-limit.e2e.types.ts";
import { raiseConnectLimit } from "./connect-limit.ts";

const BUSY_MS = 600;
const SERVER = `
  const { createServer } = require("node:http");
  const { parentPort, workerData } = require("node:worker_threads");
  const server = createServer((request, response) => response.end("answered"));
  server.listen({ port: 0, host: "127.0.0.1", backlog: 1 }, () => {
    parentPort.postMessage(server.address().port);
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, workerData);
  });
`;

/**
 * The body of a `fetch` of `localhost`, looked up as two addresses: the first is the busy server, and nothing listens on the last. The limit and the lookup are put back.
 * @param arrange sets the limit the call is made under, over Node's 250 ms
 */
async function fetchFromTwoAddresses(arrange: Arrange): Promise<string> {
  const restore = keptSettings();
  const server = await busyServer();
  try {
    return await fetchUnder(arrange, server.port);
  } finally {
    restore();
    await server.stop();
  }
}

/** What puts back the process's connect limit and its lookup, as they are now. */
function keptSettings(): Arrange {
  const limit = getDefaultAutoSelectFamilyAttemptTimeout();
  const { lookup } = dns;
  return () => {
    Object.assign(dns, { lookup });
    setDefaultAutoSelectFamilyAttemptTimeout(limit);
  };
}

/** A server on 127.0.0.1 that accepts nothing for {@link BUSY_MS}, with its backlog full. */
async function busyServer(): Promise<BusyServer> {
  const worker = new Worker(SERVER, { eval: true, workerData: BUSY_MS });
  const port = await new Promise<number>((resolve) => { worker.once("message", resolve); });
  const fillers = [await connected(port), await connected(port)];
  return {
    port,
    stop: () => {
      for (const filler of fillers) filler.destroy();
      return worker.terminate();
    },
  };
}

const connected = (port: number) => new Promise<Socket>((resolve) => {
  const socket: Socket = connect(port, "127.0.0.1", () => resolve(socket));
});

async function fetchUnder(arrange: Arrange, port: number): Promise<string> {
  setDefaultAutoSelectFamilyAttemptTimeout(250);
  arrange();
  Object.assign(dns, { lookup: twoAddresses });
  const response = await fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(10_000) });
  return response.text();
}

function twoAddresses(_host: string, _options: unknown, answer: Answer): void {
  answer(null, [{ address: "127.0.0.1", family: 4 }, { address: "127.0.0.2", family: 4 }]);
}

const linuxOnly = { skip: process.platform !== "linux" };

test("a `fetch` under Node's own 250 ms gives up on an address that accepts later", linuxOnly, async () => {
  await assert.rejects(fetchFromTwoAddresses(() => {}), (error: Error) => error.cause instanceof AggregateError);
});

test("with the listener's limit the same `fetch` is answered", linuxOnly, async () => {
  assert.equal(await fetchFromTwoAddresses(raiseConnectLimit), "answered");
});
