/**
 * Fixtures only: scratch stores and scratch source trees, and nothing here reads `~/.cache/atomaut`, GitHub or a transcript.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- no test here calls `gh`; the CLI cases run `trace.ts duplicates` and `trace.ts cost` against a scratch store
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { duplicateIds, PRICES } from "../trace/store.ts";
import type { TraceEvent } from "../trace/store.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const ENV_HOST = "ATOMAUT_HOST";
const MILLION = 1_000_000;

/**
 * `node src/trace/trace.ts <word> ...`, as the host runs it.
 * @param dir the scratch directory the host file and project are written into
 * @param args the arguments after the script path
 */
function trace(dir: string, ...args: string[]) {
  const run = spawnSync(process.execPath, ["src/trace/trace.ts", ...args], { cwd: ROOT, env: hostEnv(dir), encoding: "utf8" });
  return { status: run.status, out: run.stdout, err: run.stderr };
}

/**
 * What `trace.ts` refuses to import without: a declared project, which the caller's own wins over (`trace-store-compact.test.ts` does the same).
 * @param dir the scratch directory the project and host file are copied and written into
 */
function hostEnv(dir: string): NodeJS.ProcessEnv {
  if (process.env[ENV_HOST]) return process.env;
  const project = join(dir, "project");
  cpSync(join(ROOT, "src/packaging/fixtures/org-health/project"), project, { recursive: true });
  const hostFile = join(dir, "host.json");
  writeFileSync(hostFile, JSON.stringify({ schema: 1, home: dir, binDir: join(dir, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: project }],
    gh: { workers: join(dir, "workers"), leads: join(dir, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
  return { ...process.env, [ENV_HOST]: hostFile };
}

const turn = (id: string, extra: Record<string, unknown> = {}) => ({
  id, kind: "turn", source: "transcript", at: Date.UTC(2026, 9, 10, 12), session: "worker-9001", row: 9001, pr: null, repo: null, cause: "ready-row-unclaimed", causeKey: null, wakeId: null, ...extra,
}) as unknown as TraceEvent;
const write = (path: string, events: TraceEvent[]) => writeFileSync(path, events.map((event) => `${JSON.stringify(event)}\n`).join(""));
const scratch = (prefix: string) => {
  const dir = tmpDir(prefix);
  return { dir, store: join(dir, "events.ndjson") };
};

test("an id on three lines is the one duplicate, with 2 extra lines, and `trace.ts duplicates` exits 1 naming it", () => {
  const { dir, store } = scratch("trace-readers-dup-");
  write(store, [turn("a"), turn("b"), turn("a", { n: 2 }), turn("c"), turn("a", { n: 3 })]);
  const found = duplicateIds(store);
  assert.deepEqual([...found.ids], [["a", 3]]);
  assert.equal(found.extra, 2);
  assert.deepEqual([found.lines, found.distinct], [5, 3]);
  const run = trace(dir, "duplicates", "--store", store);
  assert.equal(run.status, 1, run.err);
  assert.match(run.out, /^duplicate ids: 1 \(2 extra lines\)$/m);
  assert.match(run.out, /^ {2}a: 3 lines$/m);
});

test("negative control: a store with every id once has no duplicates, and `trace.ts duplicates` exits 0", () => {
  const { dir, store } = scratch("trace-readers-once-");
  write(store, [turn("a"), turn("b"), turn("c")]);
  const found = duplicateIds(store);
  assert.deepEqual([found.ids.size, found.extra, found.lines], [0, 0, 3]);
  const run = trace(dir, "duplicates", "--store", store);
  assert.equal(run.status, 0, run.err);
  assert.match(run.out, /^duplicate ids: 0 \(0 extra lines\)$/m);
});

const SONNET = "claude-sonnet-5-5";
const TOKENS = { input: 1000, output: 100, cacheRead: 3 * MILLION, cacheWrite5m: 0, cacheWrite1h: 20_000 };
const sonnet = PRICES.find((price) => price.prefix === SONNET) as (typeof PRICES)[number];
/** The price of `TOKENS` worked from the `PRICES` row by hand, so the expectation is not `costOf` agreeing with itself. */
const BY_HAND = (TOKENS.input * sonnet.input + TOKENS.output * sonnet.output + TOKENS.cacheRead * sonnet.cacheRead + TOKENS.cacheWrite1h * sonnet.input * 2) / MILLION;
const STORED_WRONG = 99;

/**
 * Columns of the row of `key` in the printed table.
 * @param out the printed output of the command
 * @param key the first cell of the row to find
 */
const rowOf = (out: string, key: string) => (out.split("\n").find((line) => line.startsWith(key)) ?? "").trim().split(/\s{2,}/);

test("`cost --by day` counts a turn that is on three lines once and prices it from PRICES, not from the stored costUsd", () => {
  const { dir, store } = scratch("trace-readers-cost-");
  const one = turn("t1", { model: SONNET, tokens: TOKENS, costUsd: STORED_WRONG });
  write(store, [one, turn("t2", { model: SONNET, tokens: { ...TOKENS, cacheRead: 0 }, costUsd: STORED_WRONG, at: Date.UTC(2026, 9, 11, 1) }), one, one]);
  const run = trace(dir, "cost", "--by", "day", "--store", store);
  assert.equal(run.status, 0, run.err);
  assert.match(run.out.split("\n")[0], /read through readStore, repriced from PRICES/, "the first line names how the sum was read");
  const [key, turns, unpriced, usd] = rowOf(run.out, "2026-10-10");
  assert.deepEqual([key, turns, unpriced], ["2026-10-10", "1", "0"], "the turn once, not three times");
  assert.equal(Number(usd), Math.round(BY_HAND * 10_000) / 10_000, "priced from PRICES");
  assert.notEqual(Number(usd), STORED_WRONG * 3, "CONTROL: the raw sum of the file is not what is printed");
  assert.equal(rowOf(run.out, "2026-10-11")[1], "1", "a second day is a second row");
  assert.deepEqual(rowOf(run.out, "total").slice(0, 3), ["total", "2", "0"]);
  const raw = readFileSync(store, "utf8").split("\n").filter(Boolean).reduce((sum, line) => sum + JSON.parse(line).costUsd, 0);
  assert.equal(raw, STORED_WRONG * 4, "positive control: the raw sum is four stored values, and it is not the answer");
});

test("`cost --by day` prints a second column with the cache reads at $0.20, and the two differ by exactly the cache-read tokens times $0.10 per million", () => {
  const { dir, store } = scratch("trace-readers-cost-20-");
  write(store, [turn("t1", { model: SONNET, tokens: TOKENS }), turn("t2", { model: SONNET, tokens: { ...TOKENS, cacheRead: 1_500_000 }, at: Date.UTC(2026, 9, 10, 13) })]);
  const run = trace(dir, "cost", "--by", "day", "--store", store);
  assert.equal(run.status, 0, run.err);
  assert.match(run.out, /usd \(cache reads at \$0\.20\/M\)/, "the column is labelled with its rate");
  const [, turns, , primary, atClient] = rowOf(run.out, "2026-10-10");
  assert.equal(turns, "2");
  const cacheRead = TOKENS.cacheRead + 1_500_000;
  const gap = (cacheRead * (0.2 - sonnet.cacheRead)) / MILLION;
  assert.equal(sonnet.cacheRead, 0.1, "the fixture's model is the one whose primary rate is $0.10");
  assert.equal(Math.round((Number(atClient) - Number(primary)) * 10_000), Math.round(gap * 10_000), `the columns differ by ${gap}`);
  assert.equal(Math.round(gap * 10_000), 4500, "4,500,000 cache-read tokens x $0.10 per million is $0.45");
  assert.ok(run.out.split("\n")[0].includes("PRICES"), "the first line still names the primary");
});

test("`cost` groups by row, cause and session, counts an unpriced model without dollaring it, honours --since, and refuses a missing or unknown --by", () => {
  const { dir, store } = scratch("trace-readers-cost-by-");
  write(store, [
    turn("a", { model: SONNET, tokens: TOKENS }), turn("b", { model: SONNET, tokens: TOKENS, row: 9002, session: "worker-9002", cause: "blocker-cleared" }),
    turn("c", { model: "some-model-with-no-price", tokens: TOKENS, row: null, rows: [9001, 9002] }),
    turn("old", { model: SONNET, tokens: TOKENS, at: Date.UTC(2026, 8, 1) }),
  ]);
  const since = "2026-10-01T00:00:00Z";
  const byRow = trace(dir, "cost", "--by", "row", "--since", since, "--store", store).out;
  assert.deepEqual(rowOf(byRow, "#9001").slice(0, 3), ["#9001", "2", "1"], "the unpriced turn on several rows is under each, counted and not dollared");
  assert.deepEqual(rowOf(byRow, "#9002").slice(0, 3), ["#9002", "2", "1"]);
  assert.deepEqual(rowOf(byRow, "total").slice(0, 3), ["total", "3", "1"], "the total counts the several-row turn once, and the pre-since turn not at all");
  assert.deepEqual(rowOf(trace(dir, "cost", "--by", "session", "--since", since, "--store", store).out, "worker-9002").slice(0, 2), ["worker-9002", "1"]);
  assert.deepEqual(rowOf(trace(dir, "cost", "--by", "cause", "--since", since, "--store", store).out, "blocker-cleared").slice(0, 2), ["blocker-cleared", "1"]);
  assert.equal(trace(dir, "cost", "--store", store).status, 1, "no --by");
  assert.equal(trace(dir, "cost", "--by", "week", "--store", store).status, 1, "an unknown --by");
});
