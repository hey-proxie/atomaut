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
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseHostConfig } from "../host/host-config.ts";
import { inProcess } from "../lib/in-process-command.test.support.ts";
import { hostFileWithoutStateDir } from "../lib/undeclared-host-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { main as statePath } from "../ticks/state-path-command.ts";
import { labJobFinishedOrders, type LabJobRecord } from "./lab-job-orders.ts";

const MODULE = JSON.stringify(fileURLToPath(new URL("./lab-job-orders.ts", import.meta.url)));
const STDERR_EXCERPT = 400;
const FINISHED_AT = "2026-12-20T00:00:00.000Z";
const NOW_MS = Date.parse(FINISHED_AT) + 60_000;

const record = (invocation: string, extra: Partial<LabJobRecord> = {}): LabJobRecord => ({
  schema: 1, job: "corpus-snapshot", row: 7, invocation, outcome: "success", exit: 0, finishedAt: FINISHED_AT, ...extra,
});

/** A record written where `state:path` points on a host declaring `stateDir` is read, and wakes the row's holder. */
async function assertAskedRecordWakes(stateDir: string | undefined): Promise<void> {
  const { dir, read } = await readUnder(stateDir);
  assert.equal(dir, `${stateDir ?? `${homeOf(stateDir)}/.cache/atomaut`}/lab-jobs`);
  assert.deepEqual(read.map((r) => r.invocation), ["inv-a"]);
  const row = { number: 7, labels: [{ name: "in-progress" }, { name: "session:s1" }] };
  const orders = labJobFinishedOrders([row], read, NOW_MS);
  assert.equal(orders.length, 1, "the row's holder is woken with the record");
  assert.match(orders[0]!.prompt, /inv-a/);
}

/** A record only under the old cache path is not read on a host declaring `stateDir`. */
async function assertOldPathUnread(stateDir: string | undefined): Promise<void> {
  const { read } = await readUnder(stateDir);
  assert.ok(read.every((r) => r.invocation !== "inv-old"));
}

type Reading = { dir: string; read: LabJobRecord[] };
const readings = new Map<string | undefined, Promise<Reading>>();
const homes = new Map<string | undefined, string>();
const homeOf = (stateDir: string | undefined): string => homes.get(stateDir) ?? homes.set(stateDir, tmpDir("lab-job-home-")).get(stateDir)!;

/** What one real start of the gate's reader reads on a host declaring `stateDir`, started once for each host. */
function readUnder(stateDir: string | undefined): Promise<Reading> {
  const known = readings.get(stateDir) ?? firstReading(stateDir);
  readings.set(stateDir, known);
  return known;
}

/** Lays a record where `state:path` says and one under the old cache path, then reads, on a host declaring `stateDir`. */
async function firstReading(stateDir: string | undefined): Promise<Reading> {
  const home = homeOf(stateDir);
  const host = hostFile(stateDir);
  const dir = await askedRecordDir(host, home);
  writeRecords(dir, [record("inv-a")]);
  writeRecords(`${home}/.cache/a11ign/lab-jobs`, [record("inv-old")]);
  return { dir, read: inChild("lab.readLabJobRecords()", host, home) as LabJobRecord[] };
}

/** A copy of the host file this run uses, declaring `stateDir` when given and none when not. */
function hostFile(stateDir?: string): string {
  const path = hostFileWithoutStateDir();
  if (stateDir === undefined) return path;
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), stateDir }));
  return path;
}

/** What `atomaut state:path lab-jobs` prints under `host` and `home`: the directory the playbook is told to write. */
async function askedRecordDir(host: string, home: string): Promise<string> {
  const declared = parseHostConfig(readFileSync(host, "utf8"));
  const run = await inProcess(() => statePath(["lab-jobs"], { host: declared, home, env: {} }));
  assert.equal(run.status, 0, `state:path failed: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return run.stdout.trim();
}

/** Write `records` as one file each into `dir`. */
function writeRecords(dir: string, records: LabJobRecord[]): void {
  mkdirSync(dir, { recursive: true });
  for (const r of records) writeFileSync(join(dir, `${r.invocation}.json`), JSON.stringify(r));
}

/** Run `expression` (over `lab`, the module) as a child under `host` and `home`, and return what it printed, parsed. */
function inChild(expression: string, host: string, home: string): unknown {
  const script = `const lab = await import(${MODULE}); process.stdout.write(JSON.stringify(${expression}));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ATOMAUT_HOST: host, HOME: home }, encoding: "utf8" });
  assert.equal(run.status, 0, `the child failed: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return JSON.parse(run.stdout);
}

const DECLARED = tmpDir("lab-job-state-");

test("HEY-267: the gate reads the record where state:path says it is", async () => {
  await assertAskedRecordWakes(DECLARED);
  await assertAskedRecordWakes(undefined);
});

test("HEY-267: the old cache path is no longer read", async () => {
  await assertOldPathUnread(DECLARED);
  await assertOldPathUnread(undefined);
});
