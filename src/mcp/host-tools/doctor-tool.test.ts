// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the board is a fake in memory; the doctor is never run
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DoctorLine } from "../../ticket-mode/after-merge/observe.ts";
import type { BoardClient } from "../board/board-client.types.ts";
import { CALL_MS } from "../board/board-client.ts";
import { DOCTOR_READ_MS, doctorTools } from "./doctor-tool.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { fieldOf } from "../field-of.test.support.ts";
import type { ReadCall } from "./doctor-tool.test.types.ts";

const LINES: readonly DoctorLine[] = [
  { name: "instance", ok: true, detail: "running", fix: null },
  { name: "tracker key", ok: false, detail: "the file is missing", fix: "atomaut plugin secret tracker" },
  { name: "update lag", ok: true, detail: "2 releases behind", warning: true, fix: null },
  { name: "herdr", ok: true, detail: "running", fix: null },
];

/**
 * `doctor` over a board whose doctor answers `lines`, and the reads it was sent with their options.
 * @param toolArguments the tool's arguments, such as { detail: true }
 * @param lines the doctor's rows that the fake board answers with
 */
async function call(toolArguments: Record<string, unknown>, lines: readonly DoctorLine[] = LINES) {
  const board = fakeBoard({ "GET /api/doctor": { lines } });
  const reads: ReadCall[] = [];
  const recording: BoardClient = { read: (path, options) => { reads.push({ path, options }); return board.read(path); }, send: board.send };
  const [tool] = doctorTools({ board: recording });
  return { ...(await tool.call(toolArguments)), reads };
}

test("the concise answer is the count, then each FAIL row and each WARN row with its fix; passing rows are left out", async () => {
  const { text, isError } = await call({});
  assert.equal(isError, undefined);
  assert.equal(text, ["4 checks: 1 FAIL, 1 WARN", "FAIL tracker key: the file is missing (fix: atomaut plugin secret tracker)", "WARN update lag: 2 releases behind"].join("\n"));
});

test("warnings with no failure are answered, and never as all checks passing", async () => {
  const warned: DoctorLine = { name: "test programs", ok: true, detail: "rstest is missing", warning: true, fix: "pnpm install" };
  assert.equal(await fieldOf(call({}, [LINES[0], warned]), "text"), ["2 checks: 0 FAIL, 1 WARN", "WARN test programs: rstest is missing (fix: pnpm install)"].join("\n"));
});

test("a row that is not ok and only a warning is WARN", async () => {
  const warned: DoctorLine = { name: "update lag", ok: false, detail: "2 releases behind", warning: true, fix: null };
  assert.equal(await fieldOf(call({}, [warned]), "text"), ["1 checks: 0 FAIL, 1 WARN", "WARN update lag: 2 releases behind"].join("\n"));
});

test("every check passing is one line", async () => {
  assert.equal(await fieldOf(call({}, [LINES[0], LINES[3]]), "text"), "all 2 checks pass");
});

test("detail: true answers every row as JSON", async () => {
  const answer = await call({ detail: true });
  assert.deepEqual(JSON.parse(answer.text), LINES);
});

test("the read waits for the doctor's own limit, longer than any other call", async () => {
  const { reads } = await call({});
  assert.deepEqual(reads, [{ path: "/api/doctor", options: { timeoutMs: DOCTOR_READ_MS } }]);
  assert.ok(DOCTOR_READ_MS > 5 * 60_000 && DOCTOR_READ_MS > CALL_MS);
});

test("a doctor that did not run answers the board's sentence as a refusal", async () => {
  const board = fakeBoard({ "GET /api/doctor": () => [503, { error: "the doctor did not run: spawn node ETIMEDOUT" }] });
  const [tool] = doctorTools({ board });
  assert.deepEqual(await tool.call({}), { text: "the doctor did not run: spawn node ETIMEDOUT", isError: true });
});
