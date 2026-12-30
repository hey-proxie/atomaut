// @ts-check
/** HEY-339: the asks a socket that has just started keeps */
import assert from "node:assert/strict";
import { test } from "node:test";

import { connectJobserver } from "../client.ts";
import { closedAfter, madeUpDesk, socketPath } from "../desk.test.support.ts";
import { serveJobserver } from "../socket.ts";

test("HEY-339: an ask without --wait in the settling time is answered once it passes, and a hold is answered at once", async () => {
  const path = socketPath();
  const { desk } = madeUpDesk();
  const server = await serveJobserver(path, desk, { settleMs: 200 });
  closedAfter(() => server.close());
  const holder = await connectJobserver(path);
  const client = await connectJobserver(path);
  closedAfter(() => holder.close());
  closedAfter(() => client.close());
  const answered: string[] = [];
  const pending = (async () => {
    const answer = await client.acquire({ pid: 1, name: "suite", jobs: 2 }, () => assert.fail("no --wait"));
    answered.push("acquire");
    return answer;
  })();
  await holder.hold({ pid: 2, name: "live", jobs: 12, memoryBytes: 10, at: 0 });
  answered.push("hold");
  const acquired = await pending;
  assert.equal(acquired.ok, false, "the held cores are not given out");
  assert.deepEqual(answered, ["hold", "acquire"]);
});
