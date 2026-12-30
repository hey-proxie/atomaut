/**
 * `check:changed` RUNS ITS CHILD STAGES BESIDE EACH OTHER (HEY-232), and holds a stage that has `after` until that child has ended (HEY-416), shown with real processes: stages that wait for none take about as long as the slowest and not the sum, the output is in the order of the stages and not
 * of their ends, and a large output does not block the run while an inline stage holds this process's event loop. The command's own acts over a real repository are in `check-changed-command.e2e.test.ts`.
 * What the run keeps and records is in `check-changed-stages.test.ts`, which starts no program.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { runStages } from "../../../scripts/check-changed/check-stages.ts";
import { type Stage } from "../../../scripts/check-changed/check-stages.types.ts";
import { describeRun, failedStages } from "../../../scripts/check-stages/outcome.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Reading } from "./check-changed-stages.types.ts";
import { capture } from "./check-stages-capture.test.support.ts";

const SLEEP_MS = 1000;

/**
 * A child stage that runs the JavaScript `program`.
 * @param name the stage's name
 * @param program the JavaScript it runs
 * @returns the stage
 */
const child = (name: string, program: string): Stage => ({ kind: "child", name, command: process.execPath, args: ["-e", program], cwd: process.cwd() });

/**
 * A child stage that sleeps a second, prints `marker` and exits with `status`.
 * @param name the stage's name
 * @param marker what it prints
 * @param status how it exits
 * @returns the stage
 */
const sleeper = (name: string, marker: string, status = 0): Stage => child(name, `setTimeout(() => { console.log(${JSON.stringify(marker)}); process.exit(${status}); }, ${SLEEP_MS})`);

/**
 * An inline stage named `tests` that sleeps a second in a child of its own, as the tests stage does, prints `marker` and exits with 0.
 * @param marker what it prints
 * @returns the stage
 */
const inlineSleeper = (marker: string): Stage => ({
  kind: "inline",
  name: "tests",
  run: (out) => spawnSync(process.execPath, ["-e", `setTimeout(() => { console.log(${JSON.stringify(marker)}); process.exit(0); }, ${SLEEP_MS})`], { stdio: ["inherit", out, out] }).status ?? 1,
});

test("stages that wait for none run side by side: the run takes about one stage's time, and the output is in the stages' order", async () => {
  const started = Date.now();
  const { printed } = await capture(() => runStages([sleeper("lint", "LINT-MARKER"), sleeper("typecheck", "TYPECHECK-MARKER"), inlineSleeper("TESTS-MARKER")]));
  const took = Date.now() - started;
  assert.ok(took < 2500, `three one-second stages took ${took} ms: they ran one after the other`);
  const at = ["== lint ==", "LINT-MARKER", "== typecheck ==", "TYPECHECK-MARKER", "== tests ==", "TESTS-MARKER"].map((text) => printed.indexOf(text));
  assert.ok(at.every((place, index) => place >= 0 && (index === 0 || place > at[index - 1])), `the output is not in the order lint, typecheck, tests:\n${printed}`);
  for (const name of ["lint", "typecheck", "tests"]) assert.match(printed, new RegExp(String.raw`== ${name} == \(\d+\.\d s\)`), `${name}'s heading carries a time`);
});

test("the time of a child stage is its own, not the time the run waited for the tests: a stage that ends first is not charged the slower one's wait", async () => {
  const { answer } = await capture(() => runStages([child("lint", "process.exit(0)"), inlineSleeper("T")]));
  const lint = answer.stages.find((stage) => stage.name === "lint");
  assert.ok(lint !== undefined && lint.ms < 500, `lint took ${lint?.ms} ms though it ended at once and the tests took a second`);
  assert.ok(answer.wallMs >= SLEEP_MS - 50);
});

test("a failed stage does not stop another: every failure is named, in the stages' order, and the stage after them still ran", async () => {
  const { printed, answer } = await capture(() => runStages([sleeper("lint", "LINT-MARKER", 1), sleeper("typecheck", "TYPECHECK-MARKER", 2), inlineSleeper("TESTS-MARKER")]));
  assert.deepEqual(failedStages(answer), ["lint", "typecheck"]);
  assert.deepEqual(answer.stages.map((stage) => stage.status), [1, 2, 0]);
  assert.match(printed, /TESTS-MARKER/, "the tests ran");
  assert.match(describeRun(answer), /^check:changed: FAILED: lint, typecheck in \d+ s \(lint \d+ s, typecheck \d+ s, tests \d+ s\)$/);
});

test("the last line of a run that passed names the run's time and each stage's", async () => {
  const { answer } = await capture(() => runStages([child("lint", "0"), child("typecheck", "0"), inlineSleeper("T")]));
  assert.match(describeRun(answer), /^check:changed: passed in [1-2] s \(lint \d+ s, typecheck \d+ s, tests 1 s\)$/);
});

test("a stage that cannot start has failed, and the others still run", async () => {
  const missing: Stage = { kind: "child", name: "lint", command: "/nonexistent/stage-command", args: [], cwd: process.cwd() };
  const { answer } = await capture(() => runStages([missing, inlineSleeper("T")]));
  assert.deepEqual(failedStages(answer), ["lint"]);
});

test("an inline stage that throws has failed, says why in its output, and leaves the child stages to finish", async () => {
  const throws: Stage = { kind: "inline", name: "tests", run: () => { throw new Error("tests stage broke"); } };
  const { printed, answer } = await capture(() => runStages([sleeper("lint", "LINT-MARKER"), throws]));
  assert.deepEqual(failedStages(answer), ["tests"]);
  assert.match(printed, /tests stage broke/);
  assert.match(printed, /LINT-MARKER/);
});

test("a megabyte of lint output while the tests stage blocks this process does not hang the run, and all of it is printed", async () => {
  const megabyte = 1024 * 1024;
  const lint = child("lint", String.raw`process.stdout.write("x".repeat(${megabyte}) + "\nEND-OF-LINT\n")`);
  const { printed, answer } = await capture(() => runStages([lint, inlineSleeper("TESTS-MARKER")]));
  assert.deepEqual(failedStages(answer), []);
  assert.ok(printed.length >= megabyte, `only ${printed.length} characters were printed`);
  assert.match(printed, /END-OF-LINT/);
});

test("what an inline stage prints through console goes to its own section, not above the headings", async () => {
  const talks: Stage = { kind: "inline", name: "tests", run: () => { console.log("INLINE-NOTE"); return 0; } };
  const { printed } = await capture(() => runStages([child("lint", 'console.log("LINT-MARKER")'), talks]));
  assert.ok(printed.indexOf("== tests ==") < printed.indexOf("INLINE-NOTE"), printed);
  assert.ok(printed.indexOf("== lint ==") < printed.indexOf("LINT-MARKER"), printed);
});

test("the child stages run while the inline one does: it sees what a child wrote before it ends", async () => {
  const marker = join(temporaryDirectory("check-stages-beside-"), "started");
  const lint = child("lint", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x")`);
  const waits: Stage = { kind: "inline", name: "tests", run: () => (appears(marker) ? 0 : 1) };
  const { answer } = await capture(() => runStages([lint, waits]));
  assert.deepEqual(failedStages(answer), [], "the child had not started when the inline stage gave up waiting for it");
});

/**
 * A child stage named `typecheck` that works for a second, writes `marker` as its last act and exits with `status`.
 * @param marker the file it writes
 * @param status how it exits
 * @returns the stage
 */
const typecheckThatEnds = (marker: string, status = 0): Stage => child("typecheck", `setTimeout(() => { require("node:fs").writeFileSync(${JSON.stringify(marker)}, "x"); process.exit(${status}); }, ${SLEEP_MS})`);

/**
 * An inline stage that starts after `typecheck`, and passes when `isReady` says so at once, without waiting.
 * @param isReady what it reads as it starts
 * @returns the stage
 */
const afterTypecheck = (isReady: Reading): Stage => ({ kind: "inline", name: "tests", after: "typecheck", run: () => (isReady() ? 0 : 1) });

test("a stage with `after` starts only once that child has ended, and an inline stage without one does not wait for it", async () => {
  const marker = join(temporaryDirectory("check-stages-after-"), "ended");
  const free: Stage = { kind: "inline", name: "leaks", run: () => (existsSync(marker) ? 1 : 0) };
  const { answer } = await capture(() => runStages([typecheckThatEnds(marker), free, afterTypecheck(() => existsSync(marker))]));
  assert.deepEqual(failedStages(answer), []);
});

test("a stage with a list in `after` starts only once every child in it has ended", async () => {
  const marker = join(temporaryDirectory("check-stages-after-"), "ended");
  const both: Stage = { kind: "inline", name: "lint:types", after: ["lint", "typecheck"], run: () => (existsSync(marker) ? 0 : 1) };
  const { answer } = await capture(() => runStages([child("lint", "0"), typecheckThatEnds(marker), both]));
  assert.deepEqual(failedStages(answer), []);
});

test("a stage with `after` still runs when that child failed", async () => {
  const marker = join(temporaryDirectory("check-stages-after-"), "ended");
  const { answer } = await capture(() => runStages([typecheckThatEnds(marker, 2), afterTypecheck(() => existsSync(marker))]));
  assert.deepEqual(answer.stages.map((stage) => stage.status), [2, 0]);
});

test("a stage with `after` still runs when that child could not start", async () => {
  const missing: Stage = { kind: "child", name: "typecheck", command: "/nonexistent/stage-command", args: [], cwd: process.cwd() };
  const { answer } = await capture(() => runStages([missing, afterTypecheck(() => true)]));
  assert.deepEqual(failedStages(answer), ["typecheck"]);
});

/** Whether `path` appears within five seconds, asked without giving up this process's event loop, as an inline stage cannot. */
function appears(path: string): boolean {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let tries = 0; tries < 500 && !existsSync(path); tries += 1) Atomics.wait(pause, 0, 0, 10);
  return existsSync(path);
}
