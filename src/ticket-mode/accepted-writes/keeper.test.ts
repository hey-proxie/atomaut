import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { hasDecision } from "../decisions/answer-decision.ts";
import { createOutsideClient } from "../outside-calls/outside-client.ts";
import { deferred } from "./deferred.ts";
import type { Answer } from "./index.types.ts";
import { createKeeper } from "./keeper.ts";
import type { ErrorBody, KeeperDependencies, NotYetBody } from "./keeper.types.ts";
import { until } from "./until.test.support.ts";

const COMMENT = "/api/tracker/HEY-1/comment";
const CLOSE = "/api/pulls/close";
const notYet = ([, body]: Answer): string => (body as NotYetBody).notYet;
/**
 * Make a Linear call that fails with a reset connection, and answer the failure.
 * @param client the outside client the call is made with
 */
async function failedLinearCall(client: ReturnType<typeof createOutsideClient>): Promise<unknown> {
  try {
    await client.call("linear", async () => { throw Object.assign(new Error("reset"), { code: "ECONNRESET" }); });
    return null;
  } catch (error) {
    return error;
  }
}
const decisionEntry = (who: string) => `## Decisions (${who}, 2026-12-04)\n\n* **Decision:** Ship it.\n`;

function keeper(run: KeeperDependencies["run"], over: Partial<KeeperDependencies> = {}) {
  const path = join(temporaryDirectory("keeper-"), "accepted-writes.json");
  const lines: string[] = [];
  return { path, lines, keeper: createKeeper({ path, run, waitsMs: [10], searchPauseMs: 10, log: (line) => void lines.push(line), ...over }) };
}

test("HEY-272: a route slow for another reason than the tracker does not name Linear", async () => {
  const { keeper: writes } = keeper(() => new Promise<Answer>(() => {}));
  const [status, body] = await present(writes.answer(COMMENT, { body: "hi" }, 10), "the answer to the comment write");
  assert.equal(status, 202);
  assert.match(notYet([status, body]), /^not yet: comment HEY-1 is accepted, not done\. The board is still working on it after \d+ s\. The board keeps it/);
});

test("HEY-272: a write that is only answered goes on, is held in memory, and is neither saved nor tried again", async () => {
  const gate = deferred<Answer>();
  let runs = 0;
  const run = () => { runs += 1; return gate.promise; };
  const { keeper: writes, path } = keeper(run);
  const first = await present(writes.answer(CLOSE, { pull: "o/r#1" }, 10), "the answer to the close write");
  assert.match(notYet(first), /^not yet: close_pr o\/r#1 is under way, not done\..*does not keep it over a restart/);
  assert.equal(existsSync(path), false);
  gate.resolve([502, { error: "GitHub refused" }]);
  const [status, body] = await present(writes.answer(CLOSE, { pull: "o/r#1" }, 10), "the answer to the close write");
  assert.deepEqual([status, (body as ErrorBody).error, runs], [502, "GitHub refused", 1]);
  createKeeper({ path, run }).resume();
  assert.equal(runs, 1, "a restarted board does not try it again");
});

test("HEY-272: a write answered at once is passed on unchanged, and can be made again", async () => {
  let runs = 0;
  const { keeper: writes, path } = keeper(async () => { runs += 1; return [409, { error: "held by another instance" }]; });
  const call = () => present(writes.answer(COMMENT, { body: "hi" }, 1000), "the immediate answer to the comment write");
  assert.deepEqual(await call(), [409, { error: "held by another instance" }]);
  assert.deepEqual(await call(), [409, { error: "held by another instance" }]);
  assert.deepEqual([runs, existsSync(path)], [2, false]);
});

test("HEY-272: a second write on a ticket waits for the first, and says which it waits for", async () => {
  const order: string[] = [];
  const gate = deferred();
  const { keeper: writes } = keeper(async (_path, body) => {
    if (body.body === "first") await gate.promise;
    order.push(body.body as string);
    return [200, {}];
  });
  await present(writes.answer(COMMENT, { body: "first" }, 5), "the answer to the first comment write");
  const second = await present(writes.answer(COMMENT, { body: "second" }, 5), "the answer to the second comment write");
  assert.match(notYet(second), /It waits for comment HEY-1, which was asked for first\./);
  gate.resolve();
  await until(() => order.length === 2);
  assert.deepEqual(order, ["first", "second"]);
});

test("HEY-272: a write the tracker never lets through ends as not done, and a repeat is told so", async () => {
  const client = createOutsideClient({ retryWaitsMs: [], breakerFailures: 1000 });
  const run = async (): Promise<Answer> => {
    await failedLinearCall(client);
    return [502, { error: "the tracker did not post the comment" }];
  };
  const { keeper: writes, lines } = keeper(run, { giveUpMs: 30 });
  const immediateAnswer = present(writes.answer(COMMENT, { body: "hi" }, 1000), "the immediate answer to the comment write");
  assert.match(notYet(await immediateAnswer), /Linear has not answered for 0 s \(1 try failed\)/);
  await until(() => lines.some((line) => line.startsWith("accepted write comment HEY-1 ended: not done:")));
  const [status, body] = await present(writes.answer(COMMENT, { body: "hi" }, 10), "the answer to the comment write");
  assert.equal(status, 502);
  assert.match((body as ErrorBody).error, /^not done: comment HEY-1 was tried for 0 h\. The last cause: the tracker did not post the comment$/);
});

test("HEY-272: the end of a write is held for a repeat only for its time, then the same call is made anew", async () => {
  let clock = 0;
  let runs = 0;
  const { keeper: writes, lines } = keeper(async () => { runs += 1; await new Promise((done) => setTimeout(done, 20)); return [200, {}]; }, { now: () => clock, heldMs: 100 });
  const call = () => present(writes.answer(COMMENT, { body: "hi" }, 1), "the answer to the repeated comment write");
  await call();
  await until(async () => {
    const [status] = await call();
    return status === 200;
  });
  assert.equal(runs, 1);
  clock = 100;
  await call();
  assert.equal(runs, 2);
  await until(() => lines.length === 2);
});

test("HEY-272: a file of writes that cannot be read is moved aside, not overwritten", () => {
  const path = join(temporaryDirectory("keeper-"), "accepted-writes.json");
  writeFileSync(path, "not json");
  const lines: string[] = [];
  createKeeper({ path, run: async () => [200, {}], log: (line) => void lines.push(line) });
  assert.deepEqual([existsSync(path), readFileSync(`${path}.unreadable`, "utf8"), lines.length], [false, "not json", 1]);
});

test("HEY-272: a decision counts as held under its own name and date or later, in any position and however the tracker marks it", () => {
  const description = "## Decisions (Dana, 2026-12-04)\n\n- **Decision:** Ship it *now*.\n- **Decision:** And test it.\n";
  const decision = { text: "Ship it now.", who: "Dana", date: "2026-12-04" };
  assert.equal(hasDecision(description, decision), true);
  assert.equal(hasDecision(description, { ...decision, date: "2026-12-05" }), false);
  assert.equal(hasDecision(description, { ...decision, who: "Sam" }), false);
  assert.equal(hasDecision(description, { ...decision, text: "Ship it." }), false);
});

test("HEY-272: a setting's preview is no write, so the confirmed call is not answered with it", () => {
  const { keeper: writes } = keeper(async () => [200, {}]);
  assert.equal(writes.answer("/api/settings/set", { key: "a", value: 1 }, 10), undefined);
});

test("HEY-272: a write the board cannot keep is not tried again", async () => {
  let runs = 0;
  const client = createOutsideClient({ retryWaitsMs: [], breakerFailures: 1000 });
  const lines: string[] = [];
  const writes = createKeeper({ path: "/dev/null/accepted-writes.json", waitsMs: [5], log: (line) => void lines.push(line), run: async () => {
    runs += 1;
    await failedLinearCall(client);
    return [502, { error: "the tracker did not post the comment" }];
  } });
  const [status] = await present(writes.answer(COMMENT, { body: "hi" }, 1000), "the immediate answer to the comment write");
  await new Promise((done) => setTimeout(done, 40));
  assert.deepEqual([status, runs], [502, 1]);
});

test("HEY-272: a repeat finds its decision under a name the tracker could not be asked for, then or now", () => {
  const decision = { text: "Ship it.", date: "2026-12-04" };
  assert.equal(hasDecision(decisionEntry("Dana"), { ...decision, who: "a person" }), true);
  assert.equal(hasDecision(decisionEntry("a person"), { ...decision, who: "Dana" }), true);
});
