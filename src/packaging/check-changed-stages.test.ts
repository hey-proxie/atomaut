// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `node` children and `git` over temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * `check:changed` RUNS LINT AND TYPECHECK BESIDE THE TESTS, AND RECORDS HOW LONG EACH TOOK (HEY-232).
 *
 * The stages are fakes: a child that sleeps and prints a marker, or exits non-zero. They show that the run takes about as long as its slowest stage and not the sum, that the output is in the order of the stages and not
 * of their ends, that every failure is named, that a large output does not block the run while the tests stage holds this process's event loop, and that the record has its fields.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { main } from "../../scripts/check-changed.ts";
import { CHECK_LOG, describeRun, failedStages, recordRun, runStages, type Stage } from "../../scripts/check-stages.ts";
import { gitOutput } from "../lib/check-stamp.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";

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

/**
 * What `run` printed to stdout, and what it answered.
 * @param run what to run
 * @returns the output and the answer
 */
async function capture<T>(run: () => Promise<T>): Promise<{ printed: string; answer: T }> {
  const written: string[] = [];
  const restore = divertStdout(written);
  try {
    return { answer: await run(), printed: written.join("") };
  } finally {
    restore();
  }
}

/**
 * Send what is printed to stdout, through `console.log` or directly, to `written`.
 * @param written where the text goes
 * @returns the function that puts stdout back
 */
function divertStdout(written: string[]): () => void {
  const [log, write] = [console.log, process.stdout.write.bind(process.stdout)];
  console.log = (...args: unknown[]) => void written.push(`${args.join(" ")}\n`);
  process.stdout.write = ((chunk: string | Uint8Array) => {
    written.push(Buffer.from(chunk).toString());
    return true;
  }) as typeof process.stdout.write;
  return () => {
    Object.assign(process.stdout, { write });
    Object.assign(console, { log });
  };
}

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

/**
 * A repository on `main` with one commit whose `typecheck` script ends with `typecheckExit`, and an uncommitted change.
 * @param typecheckExit the exit status of its `typecheck` script
 * @returns the repository's root
 */
function repository(typecheckExit = 0): string {
  const root = tmpDir("check-stages-repo-");
  gitOutput(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture", scripts: { typecheck: `exit ${typecheckExit}` } }));
  writeFileSync(join(root, ".gitignore"), "node_modules/\n");
  writeFileSync(join(root, "NOTES.md"), "one\n");
  gitOutput(root, ["add", "-A"]);
  gitOutput(root, ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "c"]);
  writeFileSync(join(root, "NOTES.md"), "two\n");
  return root;
}

test("a run that executes appends one line of nine tab-separated fields to check-changed.log in the slot directory", async () => {
  const slotDir = tmpDir("check-stages-slots-");
  const root = repository();
  const { printed, answer } = await capture(() => main([], root, { record: { dir: slotDir, label: "ticket HEY-1 · check:changed (x)" } }));
  assert.equal(answer, 0);
  assert.match(printed, /check:changed: passed in \d+ s \(lint 0 s, typecheck \d+ s, changesets 0 s, tests 0 s\)/);
  const lines = readFileSync(join(slotDir, CHECK_LOG), "utf8").trimEnd().split("\n");
  assert.equal(lines.length, 1);
  const fields = lines[0].split("\t");
  assert.equal(fields.length, 9, lines[0]);
  const [at, label, wall, lint, typecheck, tests, files, mode, outcome] = fields;
  assert.ok(Number.isFinite(Date.parse(at)), at);
  assert.equal(label, "ticket HEY-1 · check:changed (x)");
  for (const ms of [wall, lint, typecheck, tests, files]) assert.match(ms, /^\d+$/);
  assert.ok(Number(wall) >= Number(typecheck));
  assert.deepEqual([mode, outcome], ["selected", "passed"]);
});

test("a failed run is recorded as failed, with its exit code unchanged", async () => {
  const slotDir = tmpDir("check-stages-slots-");
  const { answer } = await capture(() => main([], repository(1), { record: { dir: slotDir, label: "l" } }));
  assert.equal(answer, 1);
  assert.equal(readFileSync(join(slotDir, CHECK_LOG), "utf8").trimEnd().split("\t").at(-1), "failed");
});

test("a changeset that names another package fails the run, which says the right name, and the last line names `changesets`", async () => {
  const root = repository();
  mkdirSync(join(root, ".changeset"));
  writeFileSync(join(root, ".changeset", "one.md"), "---\nagent-org: patch\n---\n");
  const { printed, answer } = await capture(() => main([], root));
  assert.equal(answer, 1);
  assert.match(printed, /== changesets ==[^]*names "agent-org", which is not a package of this workspace: write "fixture"/);
  assert.match(printed, /check:changed: FAILED: changesets in /);
});

test("the plan says the changesets are checked", async () => {
  const { printed } = await capture(() => main(["--plan"], repository()));
  assert.match(printed, /^changesets: every file in \.changeset\/ names this package$/m);
});

test("a --plan run runs nothing and appends nothing", async () => {
  const slotDir = tmpDir("check-stages-slots-");
  const { answer } = await capture(() => main(["--plan"], repository(), { record: { dir: slotDir, label: "l" } }));
  assert.equal(answer, 0);
  assert.equal(existsSync(join(slotDir, CHECK_LOG)), false);
});

test("a caller that names no record leaves none", async () => {
  const slotDir = tmpDir("check-stages-slots-");
  assert.equal((await capture(() => main([], repository()))).answer, 0);
  assert.equal(existsSync(join(slotDir, CHECK_LOG)), false);
});

test("a record that cannot be written is said on stderr and changes neither the exit code nor the stamp's result", async () => {
  const notADirectory = join(tmpDir("check-stages-slots-"), "file");
  writeFileSync(notADirectory, "a file, not a directory\n");
  const said: string[] = [];
  recordRun(notADirectory, { at: 0, label: "l", run: { stages: [], wallMs: 1 }, testFiles: 0, mode: "selected" }, (text) => void said.push(text));
  assert.match(said.join(""), /could not record this run in .*check-changed\.log/);
  const { answer } = await capture(() => main([], repository(), { record: { dir: notADirectory, label: "l" } }));
  assert.equal(answer, 0);
});

test("a machine with no slot directory records nothing and says nothing", () => {
  const said: string[] = [];
  const missing = join(tmpDir("check-stages-slots-"), "absent");
  recordRun(missing, { at: 0, label: "l", run: { stages: [], wallMs: 1 }, testFiles: 0, mode: "selected" }, (text) => void said.push(text));
  assert.deepEqual(said, []);
  assert.equal(existsSync(join(missing, CHECK_LOG)), false);
});
