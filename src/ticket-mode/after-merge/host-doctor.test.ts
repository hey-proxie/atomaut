/**
 * The After-merge sweep reads this host's doctor from a child, so the doctor's synchronous spawns never hold the board's loop.
 */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import type { Asked } from "./host-doctor.types.ts";
import { DOCTOR_MS, DOCTOR_PROGRAM, doctorLineOf, doctorLinesOf, hostDoctorLines } from "./host-doctor.ts";

const LINES = [{ name: "instance", ok: true, detail: "running", fix: null }, { name: "linear mcp", ok: false, detail: "not connected", fix: null }];
const printed = (stdout: string, status: number | null = 0) => ({ status, stdout, stderr: "" });

test("the doctor's lines are the child's last line of JSON, whatever a check printed before it", () => {
  const output = `a check's own output\n${JSON.stringify(LINES)}\n`;
  assert.deepEqual(doctorLinesOf(printed(output)), { lines: LINES });
});

test("a child that failed, printed no lines or printed lines that are not lines answers why", () => {
  assert.deepEqual(doctorLinesOf({ status: 1, stdout: "", stderr: "\nError: cannot find module\n" }), { failure: "Error: cannot find module" });
  assert.deepEqual(doctorLinesOf({ status: null, stdout: "", stderr: "", spawnError: "spawn node ETIMEDOUT" }), { failure: "spawn node ETIMEDOUT" });
  const noLines = { failure: "the doctor's child exited 0 and printed no lines" };
  assert.deepEqual(doctorLinesOf(printed("not json")), noLines);
  const nameOnly = printed(JSON.stringify([{ name: "x" }]));
  assert.deepEqual(doctorLinesOf(nameOnly), noLines);
  const noFix = JSON.stringify([{ name: "x", ok: true, detail: "d" }]);
  assert.deepEqual(doctorLinesOf(printed(noFix)), noLines, "the child is this module, which always writes a fix or null");
  const failedLines = printed(JSON.stringify(LINES), 1);
  assert.deepEqual(doctorLinesOf(failedLines), { failure: "the doctor's child exited 1 and printed no lines" }, "lines from a child that failed are not trusted");
});

test("the doctor runs in a child of this Node, bounded, from the doctor module that exists (A11-377)", async () => {
  const asked: Asked[] = [];
  const answer = await hostDoctorLines(async (file, commandArguments, { timeoutMs }) => {
    asked.push({ file, args: commandArguments, timeoutMs });
    return printed(JSON.stringify(LINES));
  });
  assert.deepEqual(answer, { lines: LINES });
  assert.deepEqual(asked.map(({ file, args, timeoutMs }) => [file, args.slice(0, 2), timeoutMs]), [[process.execPath, ["--input-type=module", "-e"], DOCTOR_MS]]);
  const doctor = /import\("([^"]+)"\)/.exec(DOCTOR_PROGRAM)?.[1] ?? "";
  assert.ok(existsSync(fileURLToPath(doctor)), `the child imports ${doctor}`);
});

test("A11-504: the child prints each check's warning and fix too, through doctorLineOf, from the module that exists, and the lines are read back with them", async () => {
  const lines = /import\("([^"]+)"\)\]/.exec(DOCTOR_PROGRAM)?.[1] ?? "";
  assert.equal(lines, new URL("./host-doctor.ts", import.meta.url).href, "the child maps the checks with this module's doctorLineOf");
  assert.match(DOCTOR_PROGRAM, /checks\.map\(lines\.doctorLineOf\)/);
  assert.deepEqual(doctorLineOf({ name: "update lag", ok: false, detail: "behind", fix: "atomaut update", warning: true, section: "Install" }),
    { name: "update lag", ok: false, detail: "behind", warning: true, fix: "atomaut update" });
  assert.deepEqual(doctorLineOf({ name: "instance", ok: true, detail: "running", fix: null }), { name: "instance", ok: true, detail: "running", fix: null }, "no warning field on a check that is not one");
  const withFix = [{ name: "update lag", ok: false, detail: "behind", warning: true, fix: "atomaut update" }];
  const withFixed = printed(JSON.stringify(withFix));
  assert.deepEqual(doctorLinesOf(withFixed), { lines: withFix });
  const wrongWarning = printed(JSON.stringify([{ name: "x", ok: false, detail: "", warning: "yes" }]));
  assert.deepEqual(doctorLinesOf(wrongWarning), { failure: "the doctor's child exited 0 and printed no lines" }, "a warning of the wrong type is not a line");
});
