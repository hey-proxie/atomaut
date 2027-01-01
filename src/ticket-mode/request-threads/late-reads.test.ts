import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { test } from "node:test";

import { watchLateRead } from "./late-reads.ts";
import type { EndingResponse } from "./late-reads.types.ts";

/** The lines said of a read that took `ms` and closed as `response`. */
function said(ms: number, response: EventEmitter & EndingResponse): string[] {
  const lines: string[] = [];
  watchLateRead(response, { name: "/api/host", since: 100, now: () => 100 + ms, err: (line) => { lines.push(line); } });
  response.emit("close");
  response.emit("close");
  return lines;
}

const answered = () => Object.assign(new EventEmitter(), { writableFinished: true });
const left = () => Object.assign(new EventEmitter(), { writableFinished: false });

test("HEY-660: a forwarded read answered after over 2 s is said once, with its route and time, and a quicker one is not", () => {
  const [line, ...more] = said(2001, answered());
  assert.match(line, /the forwarded read of \/api\/host was answered after 2001 ms/);
  assert.deepEqual(more, []);
  assert.deepEqual(said(2000, answered()), []);
});

test("HEY-660: a forwarded read whose caller left before the answer is said once, however quick", () => {
  const [line, ...more] = said(40, left());
  assert.match(line, /the forwarded read of \/api\/host was left by its caller after 40 ms, before the answer/);
  assert.deepEqual(more, []);
});
