// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary state folder
/** HEY-48: the span record's file is written by rename, and one that cannot be read is moved aside, never written over. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadSpanRecord, moveAside, saveSpanRecord, spanRecordPath } from "./file.ts";
import { emptySpanRecord, observe } from "./record.ts";

const AT = Date.parse("2026-12-17T09:00:00Z");
const record = observe(emptySpanRecord(AT), { at: AT, holding: [{ id: "A11-253", label: "A11-253 (queuing it), holding back A11-254" }], keepFromMs: 0 });

test("HEY-48: a record is written beside the file and renamed over it, and reads back whole", async () => {
  const stateDirectory = temporaryDirectory("span-file-");
  const path = spanRecordPath(stateDirectory, "no-run-spans.json");
  mkdirSync(dirname(path), { recursive: true });
  assert.equal(await saveSpanRecord(path, record), true);
  assert.deepEqual(readdirSync(dirname(path)), ["no-run-spans.json"], "no `.next` is left behind");
  assert.deepEqual(await loadSpanRecord(path), record);
  assert.equal(path.endsWith(join("tickets", "no-run-spans.json")), true);
});

test("HEY-48: a folder that is not there is not made by a late write, and the write says so", async () => {
  const path = spanRecordPath(join(temporaryDirectory("span-gone-"), "state"), "no-run-spans.json");
  assert.equal(await saveSpanRecord(path, record), false);
  assert.equal(existsSync(dirname(path)), false);
});

test("HEY-48: no file is no record, and a file that is no record throws instead of reading as empty", async () => {
  const directory = temporaryDirectory("span-load-");
  assert.equal(await loadSpanRecord(join(directory, "none.json")), null);
  const bad = join(directory, "bad.json");
  writeFileSync(bad, JSON.stringify({ since: 1, covered: [], open: {}, spans: [{ id: "A11-1" }] }));
  await assert.rejects(loadSpanRecord(bad), /is not a span record/);
  writeFileSync(bad, "not json");
  await assert.rejects(loadSpanRecord(bad));
});

test("HEY-48: a file that cannot be read is moved aside under the time it was found, and the file is gone for a new record", async () => {
  const directory = temporaryDirectory("span-aside-");
  const path = join(directory, "no-run-spans.json");
  mkdirSync(directory, { recursive: true });
  writeFileSync(path, "not a record");
  const aside = await moveAside(path, AT);
  assert.equal(aside, `${path}.unreadable-2026-12-17T09-00-00-000Z`);
  assert.equal(readFileSync(aside, "utf8"), "not a record");
  assert.equal(existsSync(path), false);
});
