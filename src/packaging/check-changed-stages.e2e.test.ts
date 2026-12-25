// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `node` children and `git` over temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * `check:changed` RUNS ITS CHILD STAGES BESIDE EACH OTHER (HEY-232), shown with real processes: the run takes about as long as its slowest stage and not the sum, the output is in the order of the stages and not
 * of their ends, and a large output does not block the run while an inline stage holds this process's event loop. The command's own acts over a real repository are in `check-changed-command.e2e.test.ts`.
 * What the run keeps and records is in `check-changed-stages.test.ts`, which starts no program.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describeRun, failedStages, runStages, type Stage } from "../../scripts/check-stages.ts";
import { capture } from "./check-stages-capture.test.support.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";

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
 * An inline stage that sleeps a second in a child of its own, as the tests stage does, prints `marker` and exits with `status`.
 * @param name the stage's name
 * @param marker what it prints
 * @param status how it exits
 * @returns the stage
 */
const inlineSleeper = (name: string, marker: string, status = 0): Stage => ({
  kind: "inline",
  name,
  run: (out) => spawnSync(process.execPath, ["-e", `setTimeout(() => { console.log(${JSON.stringify(marker)}); process.exit(${status}); }, ${SLEEP_MS})`], { stdio: ["inherit", out, out] }).status ?? 1,
});

test("lint, typecheck and tests run side by side: the run takes about one stage's time, and the output is in the stages' order", async () => {
  const started = Date.now();
  const { printed } = await capture(() => runStages([sleeper("lint", "LINT-MARKER"), sleeper("typecheck", "TYPECHECK-MARKER"), inlineSleeper("tests", "TESTS-MARKER")]));
  const took = Date.now() - started;
  assert.ok(took < 2500, `three one-second stages took ${took} ms: they ran one after the other`);
  const at = ["== lint ==", "LINT-MARKER", "== typecheck ==", "TYPECHECK-MARKER", "== tests ==", "TESTS-MARKER"].map((text) => printed.indexOf(text));
  assert.ok(at.every((place, index) => place >= 0 && (index === 0 || place > at[index - 1])), `the output is not in the order lint, typecheck, tests:\n${printed}`);
  for (const name of ["lint", "typecheck", "tests"]) assert.match(printed, new RegExp(`== ${name} == \\(\\d+\\.\\d s\\)`), `${name}'s heading carries a time`);
});

test("the time of a child stage is its own, not the time the run waited for the tests: a stage that ends first is not charged the slower one's wait", async () => {
  const { answer } = await capture(() => runStages([child("lint", "process.exit(0)"), inlineSleeper("tests", "T")]));
  const lint = answer.stages.find((stage) => stage.name === "lint");
  assert.ok(lint !== undefined && lint.ms < 500, `lint took ${lint?.ms} ms though it ended at once and the tests took a second`);
  assert.ok(answer.wallMs >= SLEEP_MS - 50);
});

test("a failed stage does not stop another: every failure is named, in the stages' order, and the stage after them still ran", async () => {
  const { printed, answer } = await capture(() => runStages([sleeper("lint", "LINT-MARKER", 1), sleeper("typecheck", "TYPECHECK-MARKER", 2), inlineSleeper("tests", "TESTS-MARKER")]));
  assert.deepEqual(failedStages(answer), ["lint", "typecheck"]);
  assert.deepEqual(answer.stages.map((stage) => stage.status), [1, 2, 0]);
  assert.match(printed, /TESTS-MARKER/, "the tests ran");
  assert.match(describeRun(answer), /^check:changed: FAILED: lint, typecheck in \d+ s \(lint \d+ s, typecheck \d+ s, tests \d+ s\)$/);
});

test("the last line of a run that passed names the run's time and each stage's", async () => {
  const { answer } = await capture(() => runStages([child("lint", "0"), child("typecheck", "0"), inlineSleeper("tests", "T")]));
  assert.match(describeRun(answer), /^check:changed: passed in [1-2] s \(lint \d+ s, typecheck \d+ s, tests 1 s\)$/);
});

test("a stage that cannot start has failed, and the others still run", async () => {
  const missing: Stage = { kind: "child", name: "lint", command: "/nonexistent/stage-command", args: [], cwd: process.cwd() };
  const { answer } = await capture(() => runStages([missing, inlineSleeper("tests", "T")]));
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
  const lint = child("lint", `process.stdout.write("x".repeat(${megabyte}) + "\\nEND-OF-LINT\\n")`);
  const { printed, answer } = await capture(() => runStages([lint, inlineSleeper("tests", "TESTS-MARKER")]));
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

/** Whether `path` appears within five seconds, asked without giving up this process's event loop, as an inline stage cannot. */
function appears(path: string): boolean {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let tries = 0; tries < 500 && !existsSync(path); tries += 1) Atomics.wait(pause, 0, 0, 10);
  return existsSync(path);
}
