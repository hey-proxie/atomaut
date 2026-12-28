/**
 * When a file last changed, read from real files: chat picks the newest transcript of a session by it, so a file that is gone is `null` and never an error.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { statMtime } from "./pane-and-restart-reads.ts";

const CHANGED_AT = new Date("2026-12-01T10:00:00Z");
const directory = mkdtempSync(join(tmpdir(), "stat-mtime-"));
after(() => rmSync(directory, { recursive: true, force: true }));
const file = join(directory, "transcript.jsonl");
writeFileSync(file, "{}\n");
utimesSync(file, CHANGED_AT, CHANGED_AT);

test("a file answers when it last changed, in milliseconds", () => {
  assert.equal(statMtime(file), CHANGED_AT.getTime());
});

test("a file that is gone, or a path through something that is not a folder, answers null", () => {
  assert.equal(statMtime(join(directory, "gone.jsonl")), null);
  assert.equal(statMtime(join(file, "below-a-file")), null);
});
