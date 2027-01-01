/** HEY-653: the board writes its doctor rows to its journal once a UTC day */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { after, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import type { DoctorRead, DoctorRun } from "../board-routes/doctor-route.types.ts";
import { readDoctorHosts, readJournal } from "../failure-alerts/journal.ts";
import { standInStore } from "../failure-alerts/journal-store-fixture.ts";
import type { StandInStore } from "../failure-alerts/journal-store-fixture.types.ts";
import { duringBoardStop } from "../pool/board-stop.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { DOCTOR_ROWS_ENV, doctorRowsPath, doctorRowsSeam, doctorRowsSettled, RETRY_MS, writeDoctorRows } from "./write.ts";
import type { Work } from "./write.types.ts";

const NOW = Date.parse("2027-01-03T00:01:00Z");
const HOUR = 60 * 60_000;
const ROWS: DoctorRead = { lines: [
  { name: "node", ok: true, detail: "v24", fix: null },
  { name: "file waits 2027-01-02", ok: true, warning: true, detail: "1 overlaps passed by start_anyway: A past B; 40 minutes waited for a file whose holder had nothing left to merge", fix: "f" },
  { name: "tracker", ok: false, detail: "the key was refused\nand the request failed", fix: "f" },
] };
const WRITTEN = [
  "ticket:serve: doctor row: node: ok: v24 level=info",
  "ticket:serve: doctor row: file waits 2027-01-02: WARN: 1 overlaps passed by start_anyway: A past B; 40 minutes waited for a file whose holder had nothing left to merge level=info",
  "ticket:serve: doctor row: tracker: FAIL: the key was refused and the request failed level=info",
];
const stores: StandInStore[] = [];
after(() => { for (const each of stores) each.close(); });

/** A board whose kept file holds `kept` writes its rows. */
async function assertWrites(kept: string): Promise<void> {
  const { pass, stateDirectory } = board();
  mkdirSync(dirname(doctorRowsPath(stateDirectory)), { recursive: true });
  writeFileSync(doctorRowsPath(stateDirectory), kept);
  assert.deepEqual(await pass(), WRITTEN, kept);
}

/** A board over the state folder `stateDirectory`, its clock and a doctor that answers `answers` in turn, then the rows. */
function board(stateDirectory = temporaryDirectory("doctor-rows-"), answers: (DoctorRead | Error)[] = []) {
  const clock = { at: NOW };
  const asked = { times: 0 };
  const doctor: DoctorRun = async () => {
    asked.times += 1;
    const answer = answers.shift() ?? ROWS;
    if (Error.isError(answer)) throw answer;
    return answer;
  };
  const context = { settings: { stateDir: stateDirectory }, deps: { doctorRows: doctor }, now: () => clock.at } as unknown as PoolContext;
  const pass = (at = clock.at) => logged(async () => {
    clock.at = at;
    writeDoctorRows(context);
    await doctorRowsSettled(context);
  });
  return { stateDirectory, context, clock, asked, pass };
}

/** What the board logs while `work` runs, a line at a time. */
async function logged(work: Work): Promise<string[]> {
  const written: string[] = [];
  await capture(written, work);
  return written;
}

async function capture(written: string[], work: Work): Promise<void> {
  const real = process.stderr.write;
  try {
    process.stderr.write = ((chunk: string) => { written.push(chunk.trimEnd()); return true; }) as typeof real;
    await work();
  } finally {
    process.stderr.write = real;
  }
}

test("a board writes one line for each row, with its verdict and detail, once in a UTC day", async () => {
  const { pass, asked } = board();
  assert.deepEqual(await pass(), WRITTEN);
  assert.deepEqual(await pass(Date.parse("2027-01-03T23:59:00Z")), []);
  assert.equal(asked.times, 1);
  assert.deepEqual(await pass(Date.parse("2027-01-04T00:00:00Z")), WRITTEN);
});

test("a restart writes nothing twice in a day, and writes again the next one", async () => {
  const first = board();
  await first.pass();
  const restarted = board(first.stateDirectory);
  assert.deepEqual(await restarted.pass(Date.parse("2027-01-03T09:00:00Z")), []);
  assert.equal(restarted.asked.times, 0);
  assert.deepEqual(await restarted.pass(Date.parse("2027-01-04T00:00:00Z")), WRITTEN);
});

test("the pass does not wait for the doctor, and starts no second one while it runs", async () => {
  const pending = Promise.withResolvers<DoctorRead>();
  let times = 0;
  const context = { settings: { stateDir: temporaryDirectory("doctor-rows-") }, deps: { doctorRows: () => { times += 1; return pending.promise; } }, now: () => NOW } as unknown as PoolContext;
  const written = await logged(async () => {
    writeDoctorRows(context);
    writeDoctorRows(context);
  });
  assert.deepEqual([written, times], [[], 1]);
  assert.deepEqual(await logged(async () => { pending.resolve(ROWS); await doctorRowsSettled(context); }), WRITTEN);
});

test("rows of a doctor that ran over midnight are dropped, and the next pass writes the new day's", async () => {
  const { context, clock, pass } = board();
  const doctor = context.deps.doctorRows as DoctorRun;
  Object.assign(context.deps, { doctorRows: async () => { clock.at = Date.parse("2027-01-04T00:01:00Z"); return doctor(); } });
  assert.deepEqual(await pass(Date.parse("2027-01-03T23:58:00Z")), []);
  assert.deepEqual(await pass(Date.parse("2027-01-04T00:02:00Z")), WRITTEN);
});

test("a failing row is no error of the board's", async () => {
  const written = await board().pass();
  const failing = written.at(-1) ?? "";
  assert.equal(shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service", PRIORITY: "6" }, failing).level, "info");
});

test("a doctor that does not run is said once, writes no row and is asked again no sooner than an hour later, restart or not", async () => {
  const first = board(undefined, [{ failure: "spawn node ENOMEM" }, new Error("the child was lost")]);
  assert.deepEqual(await first.pass(), ["ticket:serve: the doctor did not run, so its rows are not written; it is asked again in an hour: spawn node ENOMEM"]);
  assert.deepEqual(await first.pass(NOW + RETRY_MS - 1), []);
  assert.deepEqual(await first.pass(NOW + RETRY_MS), ["ticket:serve: the doctor did not run, so its rows are not written; it is asked again in an hour: the child was lost"]);
  const restarted = board(first.stateDirectory);
  assert.deepEqual(await restarted.pass(NOW + 2 * RETRY_MS - 1), []);
  assert.deepEqual(await restarted.pass(NOW + 2 * RETRY_MS), WRITTEN);
});

test("a doctor the board's own stop cut is asked again by the next board at once", async () => {
  const first = board(undefined, [{ failure: "killed" }]);
  assert.deepEqual(await duringBoardStop(() => first.pass()), []);
  assert.deepEqual(await board(first.stateDirectory).pass(NOW + 1), WRITTEN);
});

test("a kept file that cannot be understood keeps nothing, so the rows are written", async () => {
  for (const text of ["{", "null", '{"written":1,"failedAt":"x"}']) await assertWrites(text);
});


test("a day that cannot be kept is said, and the rows are still written once by this board", async () => {
  const { pass, stateDirectory } = board();
  mkdirSync(doctorRowsPath(stateDirectory), { recursive: true });
  const written = await pass();
  assert.deepEqual(written.slice(0, 3), WRITTEN);
  assert.match(written[3], /cannot be saved, so a restart may ask the doctor and write them again/);
  assert.deepEqual(await pass(NOW + HOUR), []);
});

test("a pool given no doctor writes no row", async () => {
  const context = { settings: { stateDir: temporaryDirectory("doctor-rows-") }, deps: {}, now: () => NOW } as unknown as PoolContext;
  assert.deepEqual(await logged(async () => { writeDoctorRows(context); await doctorRowsSettled(context); }), []);
});

test("another host reads a day's file waits from the rows, and the store says which hosts write them", async () => {
  const written = await board().pass();
  const lines = written.map((text) => ({ at: NOW, host: "agents", unit: "atomaut-instance.service", text }));
  const store = await standInStore([...lines,
    { at: NOW, host: "quoting", unit: "atomaut-instance.service", text: "ticket:serve: HEY-1: the run said doctor row: node" },
    { at: NOW, host: "shell", unit: "u.service", text: WRITTEN[0] },
    { at: NOW - 48 * HOUR - 1, host: "silent", unit: "atomaut-instance.service", text: WRITTEN[0] },
  ]);
  stores.push(store);
  assert.deepEqual(await readDoctorHosts(store.url, NOW), ["agents"]);
  const read = await readJournal(store.url, { host: "agents", match: "doctor row: file waits 2027-01-02", sinceMs: Date.parse("2027-01-03T00:00:00Z"), untilMs: NOW + HOUR });
  assert.equal(read.count, 1);
  assert.match(read.lines[0].text, /1 overlaps passed by start_anyway.*40 minutes waited/);
});

const doctor: DoctorRun = async () => ROWS;

test("a throwaway board, told off, is given no doctor", () => {
  assert.deepEqual(doctorRowsSeam({}, doctor), { doctorRows: doctor });
  assert.deepEqual(doctorRowsSeam({ [DOCTOR_ROWS_ENV]: "off" }, doctor), {});
});
