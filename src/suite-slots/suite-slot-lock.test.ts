import assert from "node:assert/strict";
import { test } from "node:test";

import { isLockOn } from "./suite-slot-record.ts";

/** Device 0x103:0x105 as `stat` gives it, and the line `/proc/locks` shows for a lock on inode 77 of it. */
const file = { dev: 0x11_03_05, ino: 77 };
const line = (device: string, inode: number): string => `3: FLOCK  ADVISORY  WRITE 4614 ${device}:${inode} 0 EOF`;

test("a lock is on a slot's file only when its device and its inode are the file's", () => {
  assert.equal(isLockOn(line("103:105", 77), file), true);
  assert.equal(isLockOn(line("103:106", 77), file), false);
  assert.equal(isLockOn(line("104:105", 77), file), false);
  assert.equal(isLockOn(line("103:105", 78), file), false);
  assert.equal(isLockOn("4: POSIX  ADVISORY  WRITE 1 103:105:77 0 EOF", file), false);
});
