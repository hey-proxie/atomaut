import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";

import { attemptAsync } from "../../lib/attempt.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { forgetMissing, GONE, isGone, postOnTicket, writeOnTicket } from "./post.ts";
import type { Guard, PostOptions } from "./post.types.ts";
import { loadMissing, missingTicketsPath } from "./record.ts";
import { refusingWrite } from "./refusing-fixture.ts";

const refusedAsArchived = async (): Promise<never> => { throw Object.assign(new Error("Linear answered 200: issue archived"), { ticketArchived: true }); };

function world() {
  const lines: string[] = [];
  const path = missingTicketsPath(temporaryDirectory("missing-tickets-"));
  const guard: Guard = { path, now: () => Date.UTC(2026, 11, 22), log: (line) => void lines.push(line) };
  const gone = refusingWrite();
  const post = async ({ key = "HEY-1", guard: over = guard }: PostOptions = {}) => {
    const answer = await attemptAsync(() => postOnTicket(over, key, () => gone.write(key)));
    return answer.ok ? answer.value : ("thrown" as const);
  };
  return { lines, path, guard, gone, post };
}

test("HEY-272: three refusals, then no fourth call, one record and one log line", async () => {
  const { post, gone, path, lines } = world();
  const answers = [];
  for (let at = 0; at < 5; at += 1) answers.push(await post());
  assert.deepEqual(answers, ["thrown", "thrown", GONE, GONE, GONE]);
  assert.equal(gone.calls.length, 3);
  assert.deepEqual(loadMissing(path).tickets, { "HEY-1": { refusals: 3, goneAt: "2026-12-22T00:00:00.000Z", said: "Entity not found: Issue" } });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^HEY-1: .*Entity not found/);
});

test("HEY-272: two posters of one ticket share the count, and a guard loaded anew, as after a restart, makes no call", async () => {
  const { post, gone, guard } = world();
  await post();
  await attemptAsync(() => writeOnTicket(guard, "HEY-1", () => gone.write("HEY-1")));
  await post();
  assert.equal(await post({ guard: { ...guard } }), GONE);
  assert.equal(gone.calls.length, 3);
});

test("HEY-272: ten timeouts never mark a ticket gone", async () => {
  const { guard, path } = world();
  let calls = 0;
  const slow = async (): Promise<never> => { calls += 1; throw new Error("Linear did not answer within 10 s"); };
  for (let at = 0; at < 10; at += 1) await assert.rejects(postOnTicket(guard, "HEY-1", slow), /did not answer/);
  assert.deepEqual([calls, loadMissing(path).tickets, isGone(guard, "HEY-1")], [10, {}, false]);
});

test("HEY-272: a successful post, or one by hand, clears the record", async () => {
  const { post, guard, path } = world();
  await post();
  await post();
  assert.equal(await postOnTicket(guard, "HEY-1", async () => {}), "posted");
  assert.deepEqual(loadMissing(path).tickets, {});
  for (let at = 0; at < 3; at += 1) await post();
  forgetMissing(guard, "HEY-1");
  assert.equal(isGone(guard, "HEY-1"), false);
});

test("HEY-272: a record that cannot be read is said once, the board posts as before, and the file is not overwritten", async () => {
  const { post, gone, path, lines } = world();
  writeFileSync(path, "not json");
  const answers = [await post(), await post(), await post(), await post()];
  assert.deepEqual(answers, ["thrown", "thrown", "thrown", "thrown"]);
  assert.deepEqual([gone.calls.length, lines.length, readFileSync(path, "utf8")], [4, 1, "not json"]);
});

test("HEY-555: a post refused as archived makes one call, one record and one info line", async () => {
  const { guard, path, lines } = world();
  let calls = 0;
  const archived = (): Promise<never> => { calls += 1; return refusedAsArchived(); };
  assert.deepEqual([await postOnTicket(guard, "HEY-2", archived), await postOnTicket(guard, "HEY-2", archived)], [GONE, GONE]);
  assert.equal(calls, 1);
  assert.deepEqual(loadMissing(path).tickets, { "HEY-2": { refusals: 1, goneAt: "2026-12-22T00:00:00.000Z", said: "Linear answered 200: issue archived" } });
  assert.deepEqual(lines, ["HEY-2: the ticket is archived and takes no post (Linear answered 200: issue archived), so the board posts on it no more level=info"]);
});

test("HEY-555: a completion refused as archived is thrown and records nothing, so it is tried again once the ticket is out of the archive", async () => {
  const { guard, path } = world();
  await assert.rejects(writeOnTicket(guard, "HEY-3", refusedAsArchived), /issue archived/);
  assert.deepEqual([loadMissing(path).tickets, isGone(guard, "HEY-3")], [{}, false]);
});
