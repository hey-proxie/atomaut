// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a socket in a throwaway folder over a desk in memory
/** HEY-339: a share is kept told to the board until it is closed */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Share, ShareSeams } from "./index.types.ts";
import { connectJobserver } from "./client.ts";
import { closedAfter, madeUpDesk, socketPath, until } from "./desk.test.support.ts";
import type { Connect, Quiet } from "./share-hold.types.ts";
import { keptHeld } from "./share-hold.ts";
import { serveJobserver } from "./socket.ts";

const HELD = { pid: 1, name: "replay", jobs: 2, memoryBytes: 10, at: 0 };
const SHARE: Share = { lease: "local", jobs: 2, memoryBytes: 10, close: () => {} };

/** A board on a real socket, and seams that reach it through `connect`, pausing hardly at all. */
async function served(connect: Connect = connectJobserver) {
  const path = socketPath();
  const made = madeUpDesk();
  const server = await serveJobserver(path, made.desk);
  closedAfter(() => server.close());
  const seams: ShareSeams = { connect: () => connect(path), local: async () => assert.fail("no estimate"), err: () => {}, pause: () => new Promise((done) => setTimeout(done, 1)) };
  return { ...made, seams };
}

/** Nothing to do, until a test says what to do. */
const nothing: Quiet = () => {};

test("HEY-339: a share closed while it is connecting leaves no lease and no open connection", async () => {
  let reach: Quiet = nothing;
  let isClosed = false;
  let isConnecting = false;
  const { desk, seams } = await served(async (path) => {
    isConnecting = true;
    await new Promise<void>((done) => void (reach = done));
    const client = await connectJobserver(path);
    void client.closed.then(() => void (isClosed = true));
    return client;
  });
  const share = keptHeld(seams, SHARE, { held: HELD, client: null });
  await until(() => isConnecting);
  share.close();
  reach();
  await until(() => isClosed);
  assert.equal(desk.leases().length, 0);
});

test("HEY-339: a hold the board refuses is tried again, and the share's lease is there once it is taken", async () => {
  const { desk, world, seams } = await served();
  world.dead.add(1);
  let attempts = 0;
  const share = keptHeld({ ...seams, connect: () => (attempts++, seams.connect()) }, SHARE, { held: HELD, client: null });
  closedAfter(() => share.close());
  await until(() => attempts >= 2);
  assert.equal(desk.leases().length, 0);
  world.dead.delete(1);
  await until(() => desk.leases().length === 1);
});
