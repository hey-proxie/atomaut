/**
 * no-token: gh -- nothing here reaches the network or a real `gh`: each reading of the default directories is a child `node` that imports the tool's own
 * modules against a `host.json` this file writes, with `HOME` pointed at a temporary directory.
 */

/**
 * HEY-213: `run-job.yml` writes `${HOME}/.cache/a11ign/lab-jobs` whatever the host declares, so the gate reads that directory as well as
 * the routed one (`stateEntryPath("lab-jobs")`) and a finished lab job wakes the row's holder on every host.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { labJobFinishedOrders, readLabJobRecords, type LabJobRecord } from "./lab-job-orders.ts";

const MODULE = JSON.stringify(fileURLToPath(new URL("./lab-job-orders.ts", import.meta.url)));
const STDERR_EXCERPT = 400;
const FINISHED_AT = "2026-12-20T00:00:00.000Z";
const NOW_MS = Date.parse(FINISHED_AT) + 60_000;

const record = (invocation: string, extra: Partial<LabJobRecord> = {}): LabJobRecord => ({
  schema: 1, job: "corpus-snapshot", row: 7, invocation, outcome: "success", exit: 0, finishedAt: FINISHED_AT, ...extra,
});

/** Write `records` as one file each into `dir`. */
function writeRecords(dir: string, records: LabJobRecord[]): void {
  mkdirSync(dir, { recursive: true });
  for (const r of records) writeFileSync(join(dir, `${r.invocation}.json`), JSON.stringify(r));
}

/** A copy of the host file this run uses, declaring `stateDir` when given and none when not. */
function hostFile(stateDir?: string): string {
  const path = hostFileWithoutStateDir();
  if (stateDir === undefined) return path;
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), stateDir }));
  return path;
}

/** Run `expression` (over `lab`, the module) as a child under `host` and `home`, and return what it printed, parsed. */
function inChild(expression: string, host: string, home: string): unknown {
  const script = `const lab = await import(${MODULE}); process.stdout.write(JSON.stringify(${expression}));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ATOMAUT_HOST: host, HOME: home }, encoding: "utf8" });
  assert.equal(run.status, 0, `the child failed: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return JSON.parse(run.stdout);
}

test("HEY-213: a stateDir host reads the record the playbook wrote under the old cache path", () => {
  const home = tmpDir("lab-job-home-");
  const stateDir = tmpDir("lab-job-state-");
  writeRecords(`${home}/.cache/a11ign/lab-jobs`, [record("inv-a")]);
  const read = inChild("lab.readLabJobRecords()", hostFile(stateDir), home) as LabJobRecord[];
  assert.deepEqual(read.map((r) => r.invocation), ["inv-a"]);
  const row = { number: 7, labels: [{ name: "in-progress" }, { name: "session:s1" }] };
  const orders = labJobFinishedOrders([row], read, NOW_MS);
  assert.equal(orders.length, 1, "the row's holder is woken with the record");
  assert.match(orders[0]!.prompt, /inv-a/);
});

test("HEY-213: with no stateDir both the routed default and the playbook's path are read", () => {
  const home = tmpDir("lab-job-home-");
  writeRecords(`${home}/.cache/atomaut/lab-jobs`, [record("inv-routed")]);
  writeRecords(`${home}/.cache/a11ign/lab-jobs`, [record("inv-playbook")]);
  const read = inChild("lab.readLabJobRecords()", hostFile(), home) as LabJobRecord[];
  assert.deepEqual(read.map((r) => r.invocation).sort(), ["inv-playbook", "inv-routed"]);
});

test("HEY-213: the same invocation in both directories is one record", () => {
  const first = tmpDir("lab-job-first-");
  const second = tmpDir("lab-job-second-");
  writeRecords(first, [record("inv-a"), record("inv-b")]);
  writeRecords(second, [record("inv-a"), record("inv-c")]);
  const read = readLabJobRecords({ dirs: [first, second] });
  assert.deepEqual(read.map((r) => r.invocation).sort(), ["inv-a", "inv-b", "inv-c"]);
});

test("HEY-213: no directory at all is nothing ended", () => {
  const missing = join(tmpDir("lab-job-none-"), "absent");
  assert.deepEqual(readLabJobRecords({ dirs: [missing, `${missing}-too`] }), []);
});

/** A `list` that throws an error with `code` for the directories in `broken` and lists one record file for the rest. */
function listing(broken: Record<string, string>) {
  return ((dir: string) => {
    const code = broken[dir];
    if (code !== undefined) throw Object.assign(new Error(code), { code });
    return ["inv-a.json"];
  }) as unknown as typeof readdirSync;
}
const readOne = (() => JSON.stringify(record("inv-a"))) as unknown as typeof readFileSync;

test("HEY-213: an unreadable directory of either kind throws", () => {
  const dirs = ["/routed", "/legacy"];
  assert.throws(() => readLabJobRecords({ dirs, list: listing({ "/routed": "EACCES" }), read: readOne }), /EACCES/);
  assert.throws(() => readLabJobRecords({ dirs, list: listing({ "/legacy": "EACCES" }), read: readOne }), /EACCES/);
  assert.throws(() => readLabJobRecords({ dirs, list: listing({ "/routed": "EACCES", "/legacy": "ENOENT" }), read: readOne }), /EACCES/);
  assert.throws(() => readLabJobRecords({ dirs, list: listing({ "/routed": "ENOENT", "/legacy": "EACCES" }), read: readOne }), /EACCES/);
  assert.deepEqual(readLabJobRecords({ dirs, list: listing({ "/routed": "ENOENT" }), read: readOne }).map((r) => r.invocation), ["inv-a"]);
});

test("HEY-213: a stateDir that is the old cache path is read once", () => {
  const home = tmpDir("lab-job-home-");
  const dirs = inChild("lab.labJobRecordDirs()", hostFile(`${home}/.cache/a11ign`), home);
  assert.deepEqual(dirs, [`${home}/.cache/a11ign/lab-jobs`]);
});

test("HEY-213: a stateDir host lists the routed directory first and the playbook's second", () => {
  const home = tmpDir("lab-job-home-");
  const stateDir = tmpDir("lab-job-state-");
  assert.deepEqual(inChild("lab.labJobRecordDirs()", hostFile(stateDir), home), [`${stateDir}/lab-jobs`, `${home}/.cache/a11ign/lab-jobs`]);
});
