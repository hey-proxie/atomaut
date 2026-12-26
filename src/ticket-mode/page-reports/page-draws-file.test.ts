// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a file in a directory of the test's own
/** HEY-30: the file of the draw reports outlasts a restart of its writer, never mixes two reports, is cut when it grows long, and a write that fails is said, not thrown. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { drawRows } from "../../install/doctor/doctor-draws.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { parseDraws } from "./page-draws.ts";
import type { PageDraw } from "./page-draws.types.ts";
import { KEPT_LINES, KEPT_MS, TRIM_ABOVE_LINES, pageDrawsFile, pageDrawsPath } from "./page-draws-file.ts";

const MINUTE = 60_000;
const NOW = Date.UTC(2026, 11, 16, 14, 0);
const draw: PageDraw = { page: "Plugins", kind: "first-load", ms: 640, skeleton: true };
const linesOf = (path: string): string[] => readFileSync(path, "utf8").split("\n").filter((line) => line !== "");

test("HEY-30: 40 minutes of reports are still counted after a restart of the board", async () => {
  const path = pageDrawsPath(temporaryDirectory("page-draws-"));
  let clock = NOW - 40 * MINUTE;
  const before = pageDrawsFile(path, { now: () => clock });
  for (let minute = 0; minute < 20; minute += 1, clock += MINUTE) await before.save(draw);
  const after = pageDrawsFile(path, { now: () => clock });
  for (let minute = 20; minute < 40; minute += 1, clock += MINUTE) await after.save(draw);
  const [row] = drawRows(readFileSync(path, "utf8"), clock, path);
  assert.equal(row.detail, "slowest first load Plugins p95 640 ms, 40 first loads and 0 navigations in the last hour, no navigation showed a skeleton");
});

test("HEY-30: reports saved at once each have a line of their own, stamped with when they arrived", async () => {
  const path = pageDrawsPath(temporaryDirectory("page-draws-"));
  const file = pageDrawsFile(path, { now: () => NOW });
  assert.deepEqual(await Promise.all([1, 2, 3].map((ms) => file.save({ ...draw, ms }))), [true, true, true]);
  assert.deepEqual(parseDraws(readFileSync(path, "utf8")), [1, 2, 3].map((ms) => ({ ...draw, ms, at: NOW })));
});

/** A draws file holding `count` lines that arrived at `at`, their `ms` counting up from 0. */
function filled(count: number, at: number): string {
  const path = pageDrawsPath(temporaryDirectory("page-draws-"));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Array.from({ length: count }, (_, ms) => `${JSON.stringify({ ...draw, ms, at })}\n`).join(""));
  return path;
}

test("HEY-30: the file is cut only once it passes the limit, to the newest reports of the last two hours", async () => {
  const path = filled(TRIM_ABOVE_LINES - 1, NOW - MINUTE);
  const file = pageDrawsFile(path, { now: () => NOW });
  await file.save(draw);
  assert.equal(linesOf(path).length, TRIM_ABOVE_LINES, "at the limit it is left whole");
  await file.save({ ...draw, ms: 9 });
  const kept = parseDraws(readFileSync(path, "utf8"));
  assert.equal(kept.length, KEPT_LINES);
  assert.deepEqual([kept.at(-1)?.ms, kept.at(-2)?.ms], [9, 640], "the newest are the ones kept");
});

test("HEY-30: a cut drops reports older than two hours", async () => {
  const path = filled(TRIM_ABOVE_LINES, NOW - KEPT_MS);
  await pageDrawsFile(path, { now: () => NOW }).save(draw);
  assert.deepEqual(parseDraws(readFileSync(path, "utf8")), [{ ...draw, at: NOW }]);
});

test("HEY-30: a cut that fails keeps the report, says so, and is tried again with the next one", async () => {
  const path = filled(TRIM_ABOVE_LINES, NOW - MINUTE);
  mkdirSync(`${path}.${process.pid}.tmp`);
  const said: string[] = [];
  const file = pageDrawsFile(path, { now: () => NOW, log: (line) => { said.push(line); } });
  assert.deepEqual([await file.save(draw), await file.save(draw)], [true, true]);
  assert.equal(linesOf(path).length, TRIM_ABOVE_LINES + 2);
  assert.equal(said.length, 2);
  assert.match(said[0], /^the draws file .*page-draws\.jsonl was not cut: /);
});

test("HEY-30: a line a crash left unfinished does not take the next report with it", async () => {
  const path = filled(1, NOW);
  appendFileSync(path, '{"page":"Plu');
  await pageDrawsFile(path, { now: () => NOW }).save(draw);
  assert.deepEqual(parseDraws(readFileSync(path, "utf8")), [{ ...draw, ms: 0, at: NOW }, { ...draw, at: NOW }]);
});

test("HEY-30: a write that fails is answered false and said once, and the next one is tried again", async () => {
  const path = pageDrawsPath(temporaryDirectory("page-draws-"));
  writeFileSync(dirname(path), "a file where the directory belongs");
  const said: string[] = [];
  const file = pageDrawsFile(path, { log: (line) => { said.push(line); } });
  assert.equal(await file.save(draw), false);
  assert.equal(said.length, 1);
  assert.match(said[0], /^the draw report was not written to .*page-draws\.jsonl: /);
  assert.equal(await file.save(draw), false);
  assert.equal(said.length, 2);
});
