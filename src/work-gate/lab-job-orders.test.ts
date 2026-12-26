/**
 * no-token: gh -- nothing here reaches the network or a real `gh`: each reading of the default directories is a child `node` that imports the tool's own
 * modules against a `host.json` this file writes, with `HOME` pointed at a temporary directory.
 */

/**
 * HEY-267: `run-job.yml` asks `atomaut state:path lab-jobs` where to write, so the gate reads that one directory
 * (`stateEntryPath("lab-jobs")`) and a finished lab job wakes the row's holder on every host.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { readLabJobRecords } from "./lab-job-orders.ts";
import { record, writeRecords } from "./lab-job-orders.test.support.ts";

test("HEY-213: the same invocation in two directories is one record", () => {
  const first = temporaryDirectory("lab-job-first-");
  const second = temporaryDirectory("lab-job-second-");
  writeRecords(first, [record("inv-a"), record("inv-b")]);
  writeRecords(second, [record("inv-a"), record("inv-c")]);
  const read = readLabJobRecords({ dirs: [first, second] });
  assert.deepEqual(read.map((r) => r.invocation).toSorted(compareCodeUnits), ["inv-a", "inv-b", "inv-c"]);
});

test("HEY-213: no directory at all is nothing ended", () => {
  const missing = join(temporaryDirectory("lab-job-none-"), "absent");
  assert.deepEqual(readLabJobRecords({ dirs: [missing, `${missing}-too`] }), []);
});

/** A `list` that throws an error with `code` for the directories in `broken` and lists one record file for the rest. */
function listing(broken: Record<string, string>) {
  return ((directory: string) => {
    const code = broken[directory];
    if (code !== undefined) throw Object.assign(new Error(code), { code });
    return ["inv-a.json"];
  }) as unknown as typeof readdirSync;
}
const readOne = (() => JSON.stringify(record("inv-a"))) as unknown as typeof readFileSync;

test("HEY-213: an unreadable directory among those read throws", () => {
  const directories = ["/first", "/second"];
  assert.throws(() => readLabJobRecords({ dirs: directories, list: listing({ "/first": "EACCES" }), read: readOne }), /EACCES/);
  assert.throws(() => readLabJobRecords({ dirs: directories, list: listing({ "/second": "EACCES" }), read: readOne }), /EACCES/);
  assert.throws(() => readLabJobRecords({ dirs: directories, list: listing({ "/first": "EACCES", "/second": "ENOENT" }), read: readOne }), /EACCES/);
  assert.throws(() => readLabJobRecords({ dirs: directories, list: listing({ "/first": "ENOENT", "/second": "EACCES" }), read: readOne }), /EACCES/);
  assert.deepEqual(readLabJobRecords({ dirs: directories, list: listing({ "/first": "ENOENT" }), read: readOne }).map((r) => r.invocation), ["inv-a"]);
});
