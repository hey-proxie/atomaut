import { test } from "node:test";
import assert from "node:assert/strict";
import { createCallLedger } from "./call-outcomes.ts";
import { createOutsideClient } from "./outside-client.ts";
import { personWrites } from "./person-writes.ts";

const WRITE = { method: "POST", path: "/api/tracker/A-1/state" };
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
function held(writes: ReturnType<typeof personWrites>, calls: () => Promise<void>) {
  let end = (): void => undefined;
  const ended = writes.during(WRITE, async () => {
    await calls();
    await new Promise<void>((resolve) => { end = resolve; });
  });
  return { end: () => { end(); return ended; } };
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
  for (const request of [{ method: "GET", path: "/api/tracker/A-1/text" }, { method: "POST", path: "/api/budget" }, WRITE]) await writes.during(request, note);
  assert.deepEqual(seen, [false, false, true]);
  let later = Promise.resolve();
  await writes.during(WRITE, async () => { later = settled().then(note); });
  await later;
  assert.equal(seen.at(-1), false);
});

test("HEY-272: a breaker that background reads opened does not refuse a person's write", async () => {
  const { writes, client, made, call } = board();
  const down = (): Promise<never> => Promise.reject(new TypeError("fetch failed"));
  for (let each = 0; each < 3; each += 1) await assert.rejects(client.call("linear", down));
  await assert.rejects(call("background read"), /Linear is unavailable/);
  await writes.during(WRITE, () => call("write"));
  assert.deepEqual(made, ["write"]);
});
