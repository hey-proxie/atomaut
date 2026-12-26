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
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseHostConfig } from "../host/host-config.ts";
import { inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { main as statePath } from "../ticks/state-path-command.ts";
import { labJobFinishedOrders } from "./lab-job-orders.ts";
import type { LabJobRecord } from "./lab-job-orders.types.ts";
import type { LabJobReading } from "./lab-job-orders.e2e.types.ts";
import { FINISHED_AT, record, writeRecords } from "./lab-job-orders.test.support.ts";

const MODULE = JSON.stringify(fileURLToPath(new URL("./lab-job-orders.ts", import.meta.url)));
const STDERR_EXCERPT = 400;
const NOW_MS = Date.parse(FINISHED_AT) + 60_000;

/**
 * A record written where `state:path` points on a host declaring `stateDir` is read, and wakes the row's holder.
 * @param stateDirectory the `stateDir` the host declares, or `undefined` when it declares none
 */
async function assertAskedRecordWakes(stateDirectory: string | undefined): Promise<void> {
  const { directory, read } = await readUnder(stateDirectory);
  assert.equal(directory, `${stateDirectory ?? `${homeOf(stateDirectory)}/.cache/atomaut`}/lab-jobs`);
  assert.deepEqual(read.map((r) => r.invocation), ["inv-a"]);
  const row = { number: 7, labels: [{ name: "in-progress" }, { name: "session:s1" }] };
  const orders = labJobFinishedOrders([row], read, NOW_MS);
  assert.equal(orders.length, 1, "the row's holder is woken with the record");
  assert.match(orders[0]!.prompt, /inv-a/);
}

/**
 * A record only under the old cache path is not read on a host declaring `stateDir`.
 * @param stateDirectory the `stateDir` the host declares, or `undefined` when it declares none
 */
async function assertOldPathUnread(stateDirectory: string | undefined): Promise<void> {
  const { read } = await readUnder(stateDirectory);
  assert.ok(read.every((r) => r.invocation !== "inv-old"));
}

const readings = new Map<string | undefined, Promise<LabJobReading>>();
const homes = new Map<string | undefined, string>();
const homeOf = (stateDirectory: string | undefined): string => homes.get(stateDirectory) ?? homes.set(stateDirectory, temporaryDirectory("lab-job-home-")).get(stateDirectory)!;

/**
 * What one real start of the gate's reader reads on a host declaring `stateDir`, started once for each host.
 * @param stateDirectory the `stateDir` the host declares, or `undefined` when it declares none
 */
function readUnder(stateDirectory: string | undefined): Promise<LabJobReading> {
  const known = readings.get(stateDirectory) ?? firstReading(stateDirectory);
  readings.set(stateDirectory, known);
  return known;
}

/**
 * Lays a record where `state:path` says and one under the old cache path, then reads, on a host declaring `stateDir`.
 * @param stateDirectory the `stateDir` the host declares, or `undefined` when it declares none
 */
async function firstReading(stateDirectory: string | undefined): Promise<LabJobReading> {
  const home = homeOf(stateDirectory);
  const host = hostFile(stateDirectory);
  const directory = await askedRecordDirectory(host, home);
  writeRecords(directory, [record("inv-a")]);
  writeRecords(`${home}/.cache/a11ign/lab-jobs`, [record("inv-old")]);
  return { directory, read: inChild("lab.readLabJobRecords()", host, home) as LabJobRecord[] };
}

/**
 * A copy of the host file this run uses, declaring `stateDir` when given and none when not.
 * @param stateDirectory the `stateDir` the copy declares, or `undefined` for none
 */
function hostFile(stateDirectory?: string): string {
  const path = hostFileWithoutStateDirectory();
  if (stateDirectory === undefined) return path;
  const declared = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...declared, stateDir: stateDirectory }));
  return path;
}

/** What `atomaut state:path lab-jobs` prints under `host` and `home`: the directory the playbook is told to write. */
async function askedRecordDirectory(host: string, home: string): Promise<string> {
  const declared = parseHostConfig(readFileSync(host, "utf8"));
  const run = await inProcess(() => statePath(["lab-jobs"], { host: declared, home, env: {} }));
  assert.equal(run.status, 0, `state:path failed: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return run.stdout.trim();
}

/** Run `expression` (over `lab`, the module) as a child under `host` and `home`, and return what it printed, parsed. */
function inChild(expression: string, host: string, home: string): unknown {
  const script = `const lab = await import(${MODULE}); process.stdout.write(JSON.stringify(${expression}));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, ATOMAUT_HOST: host, HOME: home }, encoding: "utf8" });
  assert.equal(run.status, 0, `the child failed: ${run.stderr.slice(0, STDERR_EXCERPT)}`);
  return JSON.parse(run.stdout);
}

const DECLARED = temporaryDirectory("lab-job-state-");

test("HEY-267: the gate reads the record where state:path says it is", async () => {
  await assertAskedRecordWakes(DECLARED);
  await assertAskedRecordWakes(undefined);
});

test("HEY-267: the old cache path is no longer read", async () => {
  await assertOldPathUnread(DECLARED);
  await assertOldPathUnread(undefined);
});
