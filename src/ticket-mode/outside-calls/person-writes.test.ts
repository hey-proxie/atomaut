import assert from "node:assert/strict";
import { test } from "node:test";

import { createCallLedger } from "./call-outcomes.ts";
import { createOutsideClient } from "./outside-client.ts";
import { personWrites } from "./person-writes.ts";
import type { EndWrite, Note } from "./person-writes.types.ts";

const WRITE = { method: "POST", path: "/api/tracker/A-1/state" };
const noteAfter = async <T>(ready: Promise<void>, note: Note<T>): Promise<T> => {
  await ready;
  return note();
};
const settled = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

/** A lane that holds for `holdMs`, the outside client over it, and the names of the calls in the order they were made. */
function board(holdMs = 60_000) {
  const writes = personWrites(holdMs);
  const client = createOutsideClient({ writes, ledger: createCallLedger(), sleep: async () => {} });
  const made: string[] = [];
  const call = (name: string, service: "linear" | "github" = "linear"): Promise<void> => client.call(service, async () => { made.push(name); });
  return { writes, client, made, call };
}

/** A write on `writes` that makes `calls` when it starts and is under way until `end` is called. */
function held(writes: ReturnType<typeof personWrites>, calls: EndWrite) {
  const release: PromiseWithResolvers<void> = Promise.withResolvers();
  const ended = writes.during(WRITE, async () => {
    await calls();
    await release.promise;
  });
  return { end: () => { release.resolve(); return ended; } };
}

test("HEY-272: a background call to Linear waits while a person's write is under way, and the write's own calls and other services do not", async () => {
  const { writes, made, call } = board();
  const write = held(writes, () => call("write"));
  const background = call("background read");
  await settled();
  await call("github", "github");
  await settled();
  assert.deepEqual(made, ["write", "github"]);
  await write.end();
  await background;
  assert.deepEqual(made, ["write", "github", "background read"]);
});

test("HEY-272: a background call is made anyway once it has waited the limit", async () => {
  const { writes, made, call } = board(5);
  const write = held(writes, async () => {});
  await call("background read");
  assert.deepEqual(made, ["background read"]);
  await write.end();
});

test("HEY-272: a GET, a POST that writes no ticket, and work a write leaves behind are background calls", async () => {
  const { writes } = board();
  const seen: boolean[] = [];
  const note = async (): Promise<void> => { seen.push(writes.ahead()); };
  for (const request of [{ method: "GET", path: "/api/tracker/A-1/text" }, { method: "POST", path: "/api/budget" }, WRITE, { method: "POST", path: "/api/pulls/close" }]) await writes.during(request, note);
  assert.deepEqual(seen, [false, false, true, true]);
  let later: Promise<unknown> = Promise.resolve();
  await writes.during(WRITE, () => { later = noteAfter(settled(), note); return Promise.resolve(); });
  await later;
  assert.equal(seen.at(-1), false);
});

const down = (): Promise<never> => Promise.reject(new TypeError("fetch failed"));

test("HEY-272: a breaker that background reads opened does not refuse a person's write", async () => {
  const { writes, client, made, call } = board();
  for (let each = 0; each < 3; each += 1) await assert.rejects(client.call("linear", down));
  await assert.rejects(call("background read"), /Linear is unavailable/);
  await writes.during(WRITE, () => call("write"));
  assert.deepEqual(made, ["write"]);
});

test("HEY-272: a long write holds background calls back once, not each of them again", async () => {
  const { writes, made, call } = board(100);
  const write = held(writes, async () => {});
  await call("first");
  const started = Date.now();
  await call("second");
  await call("third");
  assert.ok(Date.now() - started < 90, "the later calls do not wait the limit again");
  assert.deepEqual(made, ["first", "second", "third"]);
  await write.end();
});

test("HEY-272: a person's write tries an open Linear breaker once, and leaves another service's breaker closed to it", async () => {
  const { writes, client } = board();
  let tries = 0;
  const down = (): Promise<never> => { tries += 1; return Promise.reject(new TypeError("fetch failed")); };
  for (const service of ["linear", "github"] as const) for (let each = 0; each < 3; each += 1) await assert.rejects(client.call(service, down));
  tries = 0;
  await writes.during(WRITE, () => assert.rejects(client.call("linear", down), /fetch failed/));
  assert.equal(tries, 1);
  await writes.during(WRITE, () => assert.rejects(client.call("github", down), /GitHub is unavailable/));
  assert.equal(tries, 1);
});

test("HEY-272: work a write starts as background is not part of it", async () => {
  const { writes } = board();
  const seen: boolean[] = [];
  await writes.during(WRITE, async () => writes.background(() => { seen.push(writes.ahead()); }));
  assert.deepEqual(seen, [false]);
});
