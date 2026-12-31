/**
 * `check:changed` NAMES WHAT FAILED, AND RECORDS HOW LONG EACH STAGE TOOK (HEY-232).
 *
 * The stages here run in this process, and the plan, the tree and the stages of the command are stand-ins, so no program is started. That stages run side by side as children, in order of the list and not of
 * their ends, is in `check-changed-stages.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";

import { type RunActs } from "../../../scripts/check-changed.types.ts";
import { main } from "../../../scripts/check-changed/check-changed-program.ts";
import type { CheckPlan } from "../../../scripts/check-changed/check-plan-program.ts";
import { runStages } from "../../../scripts/check-changed/check-stages.ts";
import { type Stage, type StagedRun } from "../../../scripts/check-changed/check-stages.types.ts";
import { checkChangesets, checkLeaks, stagesOf } from "../../../scripts/check-changed/stages.ts";
import { describeRun, failedStages } from "../../../scripts/check-stages/outcome.ts";
import { CHECK_LOG, recordRun } from "../../../scripts/check-stages/run-record.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Change, InlineStageRun, InlineStatus, WhileRunning } from "./check-changed-stages.types.ts";
import { capture } from "./check-stages-capture.test.support.ts";
import type { PendingRun, RestoreStdout } from "./check-stages-capture.test.support.types.ts";

/** A plan for a change that selects no test and lints no file. */
const PLAN: CheckPlan = { base: "0".repeat(40), changed: [], lint: { kind: "files", files: [] }, tests: { kind: "selected", tests: [], unreached: [] }, suite: 0 };

const inline = (name: string, run: InlineStageRun): Stage => ({ kind: "inline", name, run });

/**
 * The command's acts with no program: the plan is {@link PLAN}, and the stages are inline ones, the changesets and leaks stages being the command's own.
 * @param typecheckExit the exit status of the typecheck stage
 */
const standIns = (typecheckExit = 0): RunActs => ({
  plan: () => PLAN,
  tree: () => "a-tree",
  execute: (root, plan) => runStages([inline("lint", () => 0), inline("typecheck", () => typecheckExit), inline("changesets", (out) => checkChangesets(root, out)), inline("leaks", (out) => checkLeaks(root, plan.changed, out)), inline("tests", () => 0)]),
  seed: () => {},
  publish: () => {},
});

/** Refuses a step of a run that a `--plan` run must not take. */
const refuse = (): never => { throw new Error("a --plan run runs nothing"); };

/** The acts of a `--plan` run, which fail it when anything but the plan is asked for. */
const planOnly = (): RunActs => {
  return { plan: () => PLAN, tree: refuse, execute: refuse, seed: refuse, publish: refuse };
};

test("a run that executes appends one line of nine tab-separated fields to check-changed.log in the slot directory", async () => {
  const slotDirectory = temporaryDirectory("check-stages-slots-");
  const root = repository();
  const { printed, answer } = await capture(() => main([], root, { acts: standIns(), record: { dir: slotDirectory, label: "ticket HEY-1 · check:changed (x)" } }));
  assert.equal(answer, 0);
  assert.match(printed, /check:changed: passed in \d+ s \(lint 0 s, typecheck \d+ s, changesets 0 s, leaks 0 s, tests 0 s\)/);
  const lines = readFileSync(join(slotDirectory, CHECK_LOG), "utf8").trimEnd().split("\n");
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
  const slotDirectory = temporaryDirectory("check-stages-slots-");
  const { answer } = await capture(() => main([], repository(), { acts: standIns(1), record: { dir: slotDirectory, label: "l" } }));
  assert.equal(answer, 1);
  assert.equal(readFileSync(join(slotDirectory, CHECK_LOG), "utf8").trimEnd().split("\t").at(-1), "failed");
});

test("a changeset that names another package fails the run, which says the right name, and the last line names `changesets`", async () => {
  const root = repository();
  mkdirSync(join(root, ".changeset"));
  writeFileSync(join(root, ".changeset", "one.md"), "---\nagent-org: patch\n---\n");
  const { printed, answer } = await capture(() => main([], root, { acts: standIns() }));
  assert.equal(answer, 1);
  assert.match(printed, /== changesets ==[^]*names "agent-org", which is not a package of this workspace: write "fixture"/);
  assert.match(printed, /check:changed: FAILED: changesets in /);
});

/** A private address, built from parts: the leak scan reads this file too. */
const PRIVATE_ADDRESS = ["10", "0", "0", "1"].join(".");

test("a private address in a changed file fails the run, which names the file and the address, and the last line names `leaks`", async () => {
  const root = repository();
  writeFileSync(join(root, "changed.ts"), `const host = "${PRIVATE_ADDRESS}";\n`);
  const acts: RunActs = { ...standIns(), plan: () => ({ ...PLAN, changed: ["changed.ts"] }) };
  const { printed, answer } = await capture(() => main([], root, { acts }));
  assert.equal(answer, 1);
  assert.ok(printed.includes(`LEAK: changed.ts: private LAN IPv4 address: ${PRIVATE_ADDRESS} -- `), printed);
  assert.match(printed, /check:changed: FAILED: leaks in /);
});

test("the leak check reads the changed files alone, and passes over one the change removed", async () => {
  const root = repository();
  writeFileSync(join(root, "ignored.log"), `worker at ${PRIVATE_ADDRESS}\n`);
  writeFileSync(join(root, "changed.ts"), "const host = '192.0.2.7';\n");
  const acts: RunActs = { ...standIns(), plan: () => ({ ...PLAN, changed: ["changed.ts", "removed.ts"] }) };
  const { answer } = await capture(() => main([], root, { acts }));
  assert.equal(answer, 0);
});

test("the plan says the changesets are checked", async () => {
  const { printed } = await capture(() => main(["--plan"], repository(), { acts: standIns() }));
  assert.match(printed, /^changesets: every file in \.changeset\/ names this package$/m);
});

test("a --plan run runs nothing and appends nothing", async () => {
  const slotDirectory = temporaryDirectory("check-stages-slots-");
  const { answer } = await capture(() => main(["--plan"], repository(), { acts: planOnly(), record: { dir: slotDirectory, label: "l" } }));
  assert.equal(answer, 0);
  assert.equal(existsSync(join(slotDirectory, CHECK_LOG)), false);
});

test("a caller that names no record leaves none", async () => {
  const slotDirectory = temporaryDirectory("check-stages-slots-");
  const { answer } = await capture(() => main([], repository(), { acts: standIns() }));
  assert.equal(answer, 0);
  assert.equal(existsSync(join(slotDirectory, CHECK_LOG)), false);
});

test("a record that cannot be written is said on stderr and changes neither the exit code nor the stamp's result", async () => {
  const notADirectory = join(temporaryDirectory("check-stages-slots-"), "file");
  writeFileSync(notADirectory, "a file, not a directory\n");
  const said: string[] = [];
  recordRun(notADirectory, { at: 0, label: "l", run: { stages: [], wallMs: 1 }, testFiles: 0, mode: "selected" }, (text) => void said.push(text));
  assert.match(said.join(""), /could not record this run in .*check-changed\.log/);
  const { answer } = await capture(() => main([], repository(), { acts: standIns(), record: { dir: notADirectory, label: "l" } }));
  assert.equal(answer, 0);
});

test("a machine with no slot directory records nothing and says nothing", () => {
  const said: string[] = [];
  const missing = join(temporaryDirectory("check-stages-slots-"), "absent");
  recordRun(missing, { at: 0, label: "l", run: { stages: [], wallMs: 1 }, testFiles: 0, mode: "selected" }, (text) => void said.push(text));
  assert.deepEqual(said, []);
  assert.equal(existsSync(join(missing, CHECK_LOG)), false);
});

test("stages in this process: each failure is named in the stages' order, a stage that throws has failed and says why, and each one's print is under its own heading", async () => {
  const stages = [inline("lint", () => 1), inline("typecheck", () => { console.log("NOTE"); return 0; }), inline("tests", () => { throw new Error("tests stage broke"); })];
  const { printed, answer } = await capture(() => runStages(stages));
  assert.deepEqual(failedStages(answer), ["lint", "tests"]);
  assert.match(printed, /== typecheck == \(\d+\.\d s\)\nNOTE\n[^]*== tests == [^]*tests stage broke/);
  assert.match(describeRun(answer), /^check:changed: FAILED: lint, tests in /);
});

/**
 * Run `stages` with no program: each child ends only after the event loop has turned, and each start and end is noted in `events`.
 * @param stages the stages to run
 * @param events what started and ended, in order
 * @param during what happens while a child of that name runs
 */
function recorded(stages: readonly Stage[], events: string[], during: WhileRunning = {}): Promise<StagedRun> {
  const note = (name: string, run: InlineStatus): number => {
    events.push(`${name} starts`);
    const status = run();
    events.push(`${name} ends`);
    return status;
  };
  const standIn = stages.map((stage): Stage => (stage.kind === "inline" ? { ...stage, run: () => note(stage.name, () => 0) } : stage));
  return runStages(standIn, async (stage, output) => {
    writeFileSync(output, `said by ${stage.name}\n`);
    events.push(`${stage.name} starts`);
    await setTimeout(1);
    const status = during[stage.name]?.() ?? 0;
    events.push(`${stage.name} ends`);
    return { name: stage.name, status, ms: 0 };
  });
}

/** `stages` without the changeset check and the leak scan, which run beside the lint. */
const heavy = (stages: readonly Stage[]): Stage[] => stages.filter(({ name }) => name !== "changesets" && name !== "leaks");

/** A checkout with what `stagesOf` reads to make a lint that is a program and a typed lint with a file, and the plan of a change to it. */
function lintedChange(): Change {
  const root = repository();
  mkdirSync(join(root, "node_modules", "eslint"), { recursive: true });
  writeFileSync(join(root, "node_modules", "eslint", "package.json"), JSON.stringify({ name: "eslint" }));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "a.ts"), "");
  return { root, plan: { ...PLAN, changed: ["src/a.ts"], lint: { kind: "files", files: ["src/a.ts"] } } };
}

/** A checkout: a package named `fixture`, and nothing else the run reads. */
function repository(): string {
  const root = temporaryDirectory("check-stages-repo-");
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "fixture" }));
  return root;
}

/** A stand-in for what happens while a child runs: the run is told to end. */
function toldToEnd(): number {
  process.emit("SIGTERM");
  return 0;
}

/** What `waitsOf` says of the stage `name` that has no `after`. */
const withoutAfter = (name: string): unknown[] => [name, undefined];

/** A child stage called `name` that waits for the stage named in `after`, with no program a test may start. */
const childStage = (name: string, after?: string): Stage => ({ kind: "child", name, command: "none", args: [], cwd: ".", after });

/** What `run` sends past every capture to stdout, which is stood in for meanwhile. */
async function reachingStdout(run: PendingRun<unknown>): Promise<string[]> {
  const reached: string[] = [];
  const restore = standInForStdout(reached);
  try {
    await run();
    return reached;
  } finally {
    restore();
  }
}

/** Keep what is written to stdout in `reached`, and answer what puts stdout back. */
function standInForStdout(reached: string[]): RestoreStdout {
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = ((chunk: Uint8Array) => {
    reached.push(chunk.toString());
    return true;
  }) as typeof process.stdout.write;
  return () => void Object.assign(process.stdout, { write });
}

test("a capture keeps what a run prints and passes on what the test runner reports, so a result is not lost", async () => {
  const report = Buffer.from([0xff, 0x0f]);
  const reached = await reachingStdout(async () => {
    const { printed } = await capture(async () => {
      process.stdout.write(report);
      process.stdout.write(Buffer.from("printed"));
    });
    assert.equal(printed, "printed");
  });
  assert.deepEqual(reached, [report.toString()]);
});

test("HEY-633: the typecheck starts after the lint has ended, and the typed lint and the tests after both", async () => {
  const { root, plan } = lintedChange();
  const events: string[] = [];
  await capture(() => recorded(heavy(stagesOf(root, plan)), events));
  assert.deepEqual(events, ["lint", "typecheck", "lint:types", "tests"].flatMap((name) => [`${name} starts`, `${name} ends`]));
});

test("HEY-633: after a lint that fails the typecheck still runs, and both results are printed", async () => {
  const { root, plan } = lintedChange();
  const events: string[] = [];
  const { printed, answer } = await capture(() => recorded(stagesOf(root, plan), events, { lint: () => 1 }));
  assert.ok(events.includes("typecheck ends"), events.join(", "));
  assert.deepEqual(failedStages(answer), ["lint"]);
  assert.match(printed, /== lint == [^]*said by lint\n[^]*== typecheck == [^]*said by typecheck\n/);
});

test("HEY-633: a run told to end during its lint starts no typecheck and has not passed", async () => {
  const { root, plan } = lintedChange();
  const events: string[] = [];
  const { printed, answer } = await capture(() => recorded(heavy(stagesOf(root, plan)), events, { lint: toldToEnd }));
  assert.deepEqual(events, ["lint starts", "lint ends"]);
  assert.match(printed, /== typecheck == \(0\.0 s\)\nnot run: this run was told to end \(SIGTERM\)/);
  assert.deepEqual(failedStages(answer), ["typecheck", "lint:types", "tests", "ended by SIGTERM"]);
});

test("the command's typecheck waits for a lint that is a program, and its typed lint and tests for both", () => {
  const { root, plan } = lintedChange();
  writeFileSync(join(root, "a.ts"), "");
  const waitsOf = (planned: CheckPlan) => stagesOf(root, planned).map((stage) => [stage.name, stage.after]);
  assert.deepEqual(waitsOf(plan), [withoutAfter("lint"), ["typecheck", ["lint"]], withoutAfter("changesets"), withoutAfter("leaks"), ["lint:types", ["typecheck", "lint"]], ["tests", ["typecheck", "lint"]]]);
  assert.deepEqual(waitsOf({ ...plan, lint: { kind: "files", files: [] } }), [withoutAfter("lint"), ["typecheck", []], withoutAfter("changesets"), withoutAfter("leaks"), ["lint:types", ["typecheck"]], ["tests", ["typecheck"]]]);
  assert.deepEqual(waitsOf({ ...PLAN, lint: { kind: "files", files: ["a.ts"] } }), [withoutAfter("lint"), ["typecheck", ["lint"]], withoutAfter("changesets"), withoutAfter("leaks"), withoutAfter("lint:types"), ["tests", ["typecheck", "lint"]]]);
});

test("HEY-633: a child stage that waits for one listed after it fails the run before any stage starts", async () => {
  const events: string[] = [];
  await assert.rejects(recorded([childStage("typecheck", "lint"), childStage("lint")], events), /the typecheck stage starts after "lint", which names no child stage listed before it/);
  assert.deepEqual(events, []);
});

test("an `after` that names no child stage fails the run, which says the name, before any stage runs", async () => {
  const ran: string[] = [];
  const stages: Stage[] = [inline("typecheck", () => { ran.push("typecheck"); return 0; }), { kind: "inline", name: "tests", after: "typecheck", run: () => 0 }];
  await assert.rejects(runStages(stages), /the tests stage starts after "typecheck", which names no child stage/);
  assert.deepEqual(ran, []);
});

test("a list in `after` with a name that is no child stage fails the run, which says that name", async () => {
  const stages: Stage[] = [inline("lint", () => 0), { kind: "inline", name: "lint:types", after: ["typecheck"], run: () => 0 }];
  await assert.rejects(runStages(stages), /the lint:types stage starts after "typecheck", which names no child stage/);
});

test("a run whose selection fell back is recorded as `fallback`", async () => {
  const slotDirectory = temporaryDirectory("check-stages-slots-");
  const acts: RunActs = { ...standIns(), plan: () => ({ ...PLAN, tests: { kind: "fallback", fallbacks: [{ path: "package.json", why: "why" }] } }) };
  await capture(() => main([], repository(), { acts, record: { dir: slotDirectory, label: "l" } }));
  assert.equal(readFileSync(join(slotDirectory, CHECK_LOG), "utf8").trimEnd().split("\t").at(-2), "fallback");
});

test("HEY-577: a run told to end starts no further stage, prints what the ones it ran said, and is recorded as failed", async () => {
  const slotDirectory = temporaryDirectory("check-stages-slots-");
  const ran: string[] = [];
  const toldToEnd = inline("lint", () => { ran.push("lint"); console.log("said by lint"); process.emit("SIGTERM"); return 0; });
  const acts: RunActs = { ...standIns(), execute: () => runStages([toldToEnd, inline("tests", () => { ran.push("tests"); return 0; })]) };
  const { printed, answer } = await capture(() => main([], repository(), { acts, record: { dir: slotDirectory, label: "l" } }));
  assert.deepEqual([ran, answer], [["lint"], 1]);
  assert.match(printed, /said by lint[\s\S]*== tests == \(0\.0 s\)\nnot run: this run was told to end \(SIGTERM\)[\s\S]*check:changed: FAILED: tests, ended by SIGTERM in /);
  assert.equal(readFileSync(join(slotDirectory, CHECK_LOG), "utf8").trimEnd().split("\t").at(-1), "failed");
});

test("HEY-577: a run told to end after its last stage passed is not passed either, and no listener stays behind", async () => {
  const listeners = process.listenerCount("SIGTERM");
  const run = await runStages([inline("tests", () => { process.emit("SIGTERM"); return 0; })]);
  assert.deepEqual([failedStages(run), process.listenerCount("SIGTERM")], [["ended by SIGTERM"], listeners]);
});

