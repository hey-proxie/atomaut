// no-token: none -- herdr is a fake on a Unix socket in a temporary folder
/** HEY-281: the one subscription to a herdr session's events. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { closedLine, createdLine, exitedLine, fakeSocket, statusLine, within } from "./fake-socket.ts";
import { herdrEvents, type Timing } from "./subscription.ts";

const QUICK: Timing = { retryMs: 20, maxRetryMs: 80, settledMs: 60_000 };

async function subscribedTo(t: TestContext, panes: string[], timing: Timing = QUICK) {
  const herdr = await fakeSocket(panes);
  const heard = { changed: 0, reconnected: 0 };
  const said: string[] = [];
  const stop = herdrEvents({ path: herdr.path, log: (line) => void said.push(line), timing })({ changed: () => void (heard.changed += 1), reconnected: () => void (heard.reconnected += 1) });
  t.after(async () => {
    stop();
    await herdr.down();
  });
  await within(1_000, "the subscription", () => herdr.live().length === 1);
  return { herdr, heard, said };
}

test("HEY-281: the subscription asks for the session's events and a status for each pane", async (t) => {
  const { herdr, said } = await subscribedTo(t, ["w1:p1", "w2:p1"]);
  assert.deepEqual(herdr.subscribed[0].panes, ["w1:p1", "w2:p1"]);
  assert.deepEqual(said, [], "a first connection says nothing");
});

test("HEY-281: every event is a change except a change to working", async (t) => {
  const { herdr, heard } = await subscribedTo(t, ["w1:p1"]);
  herdr.emit(statusLine("w1:p1", "working"));
  herdr.emit(statusLine("w1:p1", "idle"));
  herdr.emit(exitedLine("w1:p1"));
  herdr.emit(closedLine("w1:p1"));
  await within(1_000, "the events", () => heard.changed >= 3);
  await new Promise((done) => setTimeout(done, 50));
  assert.equal(heard.changed, 3);
});

test("HEY-281: a new pane is subscribed to by a second connection, and the first is then closed", async (t) => {
  const { herdr, heard } = await subscribedTo(t, ["w1:p1"]);
  herdr.panes.push("w2:p1");
  herdr.emit(createdLine("w2:p1"));
  await within(1_000, "the new pane", () => herdr.subscribed.length === 2 && herdr.live().length === 1);
  assert.deepEqual(herdr.live()[0].panes, ["w1:p1", "w2:p1"]);
  assert.equal(heard.reconnected, 0, "nothing was missed");
});

test("HEY-281: a pane gone before it was subscribed to is listed again", async (t) => {
  const { herdr, said } = await subscribedTo(t, ["w1:p1"]);
  herdr.refusing.left = 1;
  herdr.panes.push("w2:p1");
  herdr.emit(createdLine("w2:p1"));
  await within(1_000, "the retry", () => herdr.subscribed.length === 2);
  assert.deepEqual(said, []);
});

test("HEY-281: a dropped subscription is said once, made again, and asks for a pass", async (t) => {
  const { herdr, heard, said } = await subscribedTo(t, ["w1:p1"]);
  await herdr.down();
  await new Promise((done) => setTimeout(done, 200));
  assert.equal(heard.reconnected, 0);
  await herdr.listen();
  await within(1_000, "the new connection", () => heard.reconnected === 1);
  assert.equal(said.length, 2);
  assert.match(said[0], /herdr's events are not reached/);
  assert.equal(said[1], "herdr's events are back");
});

test("HEY-281: the wait between connections doubles, and a connection that did not last keeps it", async (t) => {
  const { herdr } = await subscribedTo(t, ["w1:p1"], { retryMs: 100, maxRetryMs: 400, settledMs: 60_000 });
  const dropAndTime = async (connections: number): Promise<number> => {
    const at = Date.now();
    herdr.live()[0].socket.destroy();
    await within(2_000, "the reconnection", () => herdr.subscribed.length === connections && herdr.live().length === 1);
    return Date.now() - at;
  };
  assert.ok(await dropAndTime(2) < 200);
  assert.ok(await dropAndTime(3) >= 190);
  assert.ok(await dropAndTime(4) >= 390);
});

test("HEY-281: a connection that lasted starts the wait over", async (t) => {
  const { herdr } = await subscribedTo(t, ["w1:p1"], { retryMs: 100, maxRetryMs: 400, settledMs: 0 });
  for (const connections of [2, 3, 4]) {
    const at = Date.now();
    herdr.live()[0].socket.destroy();
    await within(2_000, "the reconnection", () => herdr.subscribed.length === connections && herdr.live().length === 1);
    assert.ok(Date.now() - at < 190);
  }
});

test("HEY-281: a refusal on a subscription under way drops it and makes another", async (t) => {
  const { herdr, heard } = await subscribedTo(t, ["w1:p1"]);
  herdr.emit({ id: "events.subscribe", error: { code: "internal", message: "the stream failed" } });
  await within(1_000, "the new connection", () => heard.reconnected === 1 && herdr.live().length === 1);
});
