/** HEY-717: the board writes its run scopes' CPU figures to its journal every 5 minutes */
import assert from "node:assert/strict";
import { test } from "node:test";

import { shapeOf } from "../../monitoring/own-journal/rules.ts";
import { DOCTOR_ROWS_ENV } from "../doctor-rows/write.ts";
import type { Work } from "../doctor-rows/write.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { runLine } from "./lines.ts";
import { scopeFiguresSeam, scopeFiguresSettled, WRITE_EVERY_MS, writeScopeFigures } from "./write.ts";
import type { BoardMade, MadeSlice, ScopeFiguresReads } from "./write.types.ts";

const NOW = Date.parse("2027-01-03T00:00:00Z");
const SLICE = "/slice";
const PRESSURE = "some avg10=7.51 avg60=7.18 avg300=3.74 total=58663624531\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=0\n";
const HOST = "ticket:serve: scope figures: host release=v0.534.0 runs=8 cpu_some_us=58663624531 cpu_some_avg300=3.74 level=info";

const pressureOf = (total: number) => `some avg10=0.00 avg60=0.00 avg300=0.00 total=${total}\nfull avg10=0.00 avg60=0.00 avg300=0.00 total=9\n`;
const statOf = (throttled: number) => `usage_usec 5\nnr_periods 40\nnr_throttled 3\nthrottled_usec ${throttled}\n`;
const scopeFiles = (name: string, wait: number, throttled: number): Record<string, string> => ({ [`${SLICE}/${name}/cpu.pressure`]: pressureOf(wait), [`${SLICE}/${name}/cpu.stat`]: statOf(throttled) });

const FIRST = "ticket:serve: scope figures: run agent-org-run-HEY_1 since=1001 run_wait_us=10 run_throttled_us=1 bare_wait_us=20 bare_throttled_us=2 run_periods=40 run_stopped=3 bare_periods=40 bare_stopped=3 level=info";

/** A board that reads `made`, through `seams` where given, and its clock. */
function board({ made = slice(8), seams = {} }: BoardMade = {}) {
  const clock = { at: NOW };
  const reads: ScopeFiguresReads = { release: "v0.534.0", sliceDir: async () => SLICE, list: async () => made.names, read: async (path) => fileOf(made, path), ...seams };
  const context = { deps: { scopeFigures: reads }, now: () => clock.at } as unknown as PoolContext;
  const pass = (at = clock.at) => logged(async () => {
    clock.at = at;
    writeScopeFigures(context);
    await scopeFiguresSettled(context);
  });
  return { context, clock, pass };
}

/** A slice of `runs` runs, each with a run scope and a bare scope, beside scopes that are no run's. */
function slice(runs: number): MadeSlice {
  const ids = Array.from({ length: runs }, (_, at) => at + 1);
  const names = ids.flatMap((id) => [`agent-org-run-HEY_${id}-100${id}.scope`, `agent-org-run-HEY_${id}-bare-100${id}.scope`]);
  const scopes = ids.flatMap((id) => [
    scopeFiles(`agent-org-run-HEY_${id}-100${id}.scope`, id * 10, id), scopeFiles(`agent-org-run-HEY_${id}-bare-100${id}.scope`, id * 20, id * 2),
  ]);
  const files: Record<string, string> = Object.assign({ "/proc/pressure/cpu": PRESSURE }, ...scopes);
  return { names: [...names, "agent-org-run-HEY_1-cmd-1798874000000123.scope", "cpu.stat"], files };
}

function fileOf({ files }: MadeSlice, path: string): string {
  const text = files[path];
  if (text === undefined) throw new Error(`ENOENT: ${path}`);
  return text;
}

/** The slice of `names` and `files` with no file whose path holds `text`. */
const without = ({ names, files }: MadeSlice, text: string): MadeSlice => ({ names, files: Object.fromEntries(Object.entries(files).filter(([path]) => !path.includes(text))) });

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

test("a board writes one host line and one line for each run, with both scopes' figures", async () => {
  const written = await board().pass();
  assert.equal(written.length, 9);
  assert.equal(written[0], HOST);
  assert.equal(written[1], FIRST);
  assert.match(written[8], /run agent-org-run-HEY_8 since=1008 run_wait_us=80 run_throttled_us=8 bare_wait_us=160 bare_throttled_us=16 /);
});

test("the figures are written again 5 minutes after the last write, and not before", async () => {
  const { pass } = board();
  await pass();
  assert.deepEqual(await pass(NOW + WRITE_EVERY_MS - 1), []);
  const again = await pass(NOW + WRITE_EVERY_MS);
  assert.equal(again.length, 9);
  assert.equal(WRITE_EVERY_MS, 300_000);
});

test("the pass does not wait for the reads, and starts no second write while one runs", async () => {
  const pending = Promise.withResolvers<string>();
  let asked = 0;
  const { context, clock } = board({ made: slice(0), seams: { sliceDir: () => { asked += 1; return pending.promise; } } });
  const written = await logged(async () => {
    writeScopeFigures(context);
    clock.at = NOW + WRITE_EVERY_MS;
    writeScopeFigures(context);
  });
  assert.deepEqual([written, asked], [[], 1]);
  const ended = await logged(async () => { pending.resolve(SLICE); await scopeFiguresSettled(context); });
  assert.equal(ended.length, 1);
});

test("each line is at info level and under 300 characters, and a line with no room leaves out the quota periods only", async () => {
  const big = 999_999_999_999;
  const figures = { waitUsec: big, throttledUsec: big, periods: 99_999_999, stopped: 99_999_999 };
  const usual = `ticket:serve: ${runLine({ unit: "agent-org-run-HEY_717", since: 1_798_874_950_875, run: figures, bare: figures })}`;
  const long = `ticket:serve: ${runLine({ unit: `agent-org-run-${"x".repeat(60)}`, since: 1_798_874_950_875, run: figures, bare: figures })}`;
  const { pass } = board();
  const written = await pass();
  for (const line of [usual, long, ...written]) {
    assert.ok(line.length < 300, line);
    assert.equal(shapeOf({ _SYSTEMD_USER_UNIT: "atomaut-instance.service", PRIORITY: "6" }, line).level, "info");
  }
  assert.doesNotMatch(long, /periods|stopped/);
  assert.match(long, /run_wait_us=999999999999 run_throttled_us=999999999999 bare_wait_us=999999999999 bare_throttled_us=999999999999 level=info$/);
});

test("a line keeps the quota periods up to 299 characters with the board's name, and drops them at 300", () => {
  const figures = { periods: 1 };
  const lengthOf = (unit: string): number => `ticket:serve: ${runLine({ unit, since: 1, run: figures, bare: figures })}`.length;
  const fits = "u".repeat(299 - lengthOf(""));
  assert.equal(lengthOf(fits), 299);
  assert.doesNotMatch(runLine({ unit: `${fits}u`, since: 1, run: figures, bare: figures }), /periods/);
});

test("a run with no bare scope has its run scope's figures and no bare figure", async () => {
  const written = await board({ made: without(slice(1), "-bare-") }).pass();
  assert.equal(written[1], "ticket:serve: scope figures: run agent-org-run-HEY_1 since=1001 run_wait_us=10 run_throttled_us=1 run_periods=40 run_stopped=3 level=info");
});

test("a figure that cannot be read is left out, never written as 0, and the other runs are written", async () => {
  const gone = ["HEY_2-", "HEY_1-1001.scope/cpu.pressure", "/proc/pressure/cpu"];
  let made = slice(3);
  for (const each of gone) made = without(made, each);
  made.files[`${SLICE}/agent-org-run-HEY_1-bare-1001.scope/cpu.stat`] = "usage_usec 5\n";
  const written = await board({ made }).pass();
  assert.deepEqual(written.slice(0, 2), [
    "ticket:serve: scope figures: host release=v0.534.0 runs=2 level=info",
    "ticket:serve: scope figures: run agent-org-run-HEY_1 since=1001 run_throttled_us=1 bare_wait_us=20 run_periods=40 run_stopped=3 level=info",
  ]);
  assert.match(written[2], /HEY_3 since=1003 run_wait_us=30 /);
  assert.equal(written.length, 3);
});

test("a host with a slice and no run writes its host line", async () => {
  assert.deepEqual(await board({ made: slice(0) }).pass(), [HOST.replace("runs=8", "runs=0")]);
});

test("a host with no runs' slice writes no line", async () => {
  assert.deepEqual(await board({ made: slice(1), seams: { sliceDir: async () => null } }).pass(), []);
  assert.deepEqual(await board({ made: slice(1), seams: { sliceDir: async () => { throw new Error("spawn systemctl ENOENT"); } } }).pass(), []);
});

test("a slice that cannot be listed is said, and no figures line is written", async () => {
  const written = await board({ made: slice(1), seams: { list: async () => { throw new Error("EACCES"); } } }).pass();
  assert.deepEqual(written, ["ticket:serve: the runs' slice cannot be listed, so no scope figures are written: EACCES"]);
});

test("a throwaway board, told off, and a pool given no reads write nothing", async () => {
  const { context } = board();
  const reads = context.deps.scopeFigures as ScopeFiguresReads;
  assert.deepEqual(scopeFiguresSeam({}, reads), { scopeFigures: reads });
  assert.deepEqual(scopeFiguresSeam({ [DOCTOR_ROWS_ENV]: "off" }, reads), {});
  const bare = { deps: {}, now: () => NOW } as unknown as PoolContext;
  assert.deepEqual(await logged(async () => { writeScopeFigures(bare); await scopeFiguresSettled(bare); }), []);
});
