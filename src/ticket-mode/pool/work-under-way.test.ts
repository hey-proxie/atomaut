/** HEY-537: the register of the work a pool starts and does not wait for. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { underWay, workNames, workSettled } from "./work-under-way.ts";

function held() {
  const { promise: work, resolve: end } = Promise.withResolvers<void>();
  return { work, end };
}

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

test("HEY-537: a wait ends only once the work begun while it waits has ended too, and the names follow what is held", async () => {
  const owner = {};
  const [first, second] = [held(), held()];
  void underWay(owner, "first", first.work);
  let isSettled = false;
  const waiting = (async () => {
    await workSettled(owner);
    isSettled = true;
  })();
  void underWay(owner, "second", second.work);
  assert.deepEqual(workNames(owner), ["first", "second"]);
  first.end();
  await turn();
  assert.deepEqual([isSettled, workNames(owner)], [false, ["second"]]);
  second.end();
  await waiting;
  assert.deepEqual(workNames(owner), []);
});

test("HEY-537: work that fails is dropped, still fails for its caller, and fails no wait", async () => {
  const owner = {};
  const given = underWay(owner, "refused", Promise.reject(new Error("refused")));
  const waiting = workSettled(owner);
  await assert.rejects(given, /refused/);
  await waiting;
  assert.deepEqual(workNames(owner), []);
});

test("HEY-537: a wait for one owner does not wait for another's work", async () => {
  const [mine, theirs] = [{}, {}];
  const other = held();
  void underWay(theirs, "theirs", other.work);
  await workSettled(mine);
  assert.deepEqual(workNames(theirs), ["theirs"]);
  other.end();
});
