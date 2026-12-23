// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- only files in a directory of the test's own
/**
 * HEY-318: the record of moves under way, which keeps a ticket from being filed twice.
 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { toolVerdict } from "../hook.ts";
import { dropMoveRecord, MOVED_TICKETS_FILE, moveRecordOf, type Refiled, saveMoveRecord } from "./move-record.ts";

const FILED: Refiled = { key: "B-9", url: "https://tracker.example.invalid/B-9", board: "atomaut", repo: "o/r", movedTo: "o/r" };

test("HEY-318: each ticket's record is read back until it is dropped, and the others stay", () => {
  const dir = tmpDir("move-record-");
  assert.equal(moveRecordOf(dir, "X-1"), undefined);
  saveMoveRecord(dir, "X-1", FILED);
  saveMoveRecord(dir, "X-2", { ...FILED, key: "B-10" });
  assert.deepEqual(moveRecordOf(dir, "X-1"), FILED);
  dropMoveRecord(dir, "X-1");
  assert.equal(moveRecordOf(dir, "X-1"), undefined);
  assert.equal(moveRecordOf(dir, "X-2")?.key, "B-10");
});

test("HEY-318: dropping a record there is none of writes nothing", () => {
  const dir = tmpDir("move-record-");
  dropMoveRecord(dir, "X-1");
  assert.equal(existsSync(join(dir, MOVED_TICKETS_FILE)), false);
});

test("HEY-318: a file that is not the record throws, so nothing is filed again on its account", () => {
  const dir = tmpDir("move-record-");
  writeFileSync(join(dir, MOVED_TICKETS_FILE), '{"X-1":{"key":"B-9"}}');
  assert.throws(() => moveRecordOf(dir, "X-1"), /is not the board's record of moved tickets/);
});

test("HEY-318: a run may not write the record in a command, and HEY-332: it may read it", () => {
  assert.equal(toolVerdict("Bash", { command: "cat ~/.local/state/atomaut/moved-tickets.json" }).code, 0);
  const verdict = toolVerdict("Bash", { command: "echo '{}' > ~/.local/state/atomaut/moved-tickets.json" });
  assert.equal(verdict.code, 2);
  assert.match(verdict.say[0], /moved-tickets\.json are the board's to write/);
});
