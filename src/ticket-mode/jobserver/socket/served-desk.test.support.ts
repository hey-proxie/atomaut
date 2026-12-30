// @ts-check
/** A made-up desk served on a socket of its own. */
import assert from "node:assert/strict";
import { createConnection } from "node:net";

import { closedAfter, madeUpDesk, socketPath } from "../desk.test.support.ts";
import type { Answer } from "../index.types.ts";
import { serveJobserver } from "../socket.ts";

export async function served() {
  const path = socketPath();
  const made = madeUpDesk();
  const server = await serveJobserver(path, made.desk);
  closedAfter(() => server.close());
  return { ...made, path, server };
}

export const leaseOf = (answer: Answer) => {
  assert.ok(answer.ok, JSON.stringify(answer));
  return answer.lease;
};

/** Send `text` on a raw connection to `path` and give the first line it answers. */
export const raw = (path: string, text: string): Promise<string> => new Promise((done, failed) => {
  const socket = createConnection(path, () => socket.write(text));
  socket.once("data", (chunk) => {
    socket.destroy();
    done(String(chunk).trim());
  });
  socket.once("error", failed);
});

/** A desk served with a lookup that knows the sandboxed pid 21 as the host's `1`, which is in a run, and keeps what it was asked. */
export async function servedSandboxed() {
  const path = socketPath();
  const made = madeUpDesk();
  const looked: [number, string][] = [];
  const server = await serveJobserver(path, made.desk, { hostPidOf: async (pid, namespace) => {
    looked.push([pid, namespace]);
    return pid === 21 ? 1 : pid;
  } });
  closedAfter(() => server.close());
  return { ...made, path, looked };
}
