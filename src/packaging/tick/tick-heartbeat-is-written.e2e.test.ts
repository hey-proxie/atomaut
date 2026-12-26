// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * The heartbeat through a real tick process: the exact `gh` arguments and their order after the completion file, and no write after a crash.
 * The tick runs from a temporary `src/`, with PATH pointing at one directory holding a `gh` stub. What a refused write does is `tick-heartbeat-is-written.test.ts`'s, in process.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { EXIT, HEARTBEAT_COMMENT_ID, HEARTBEAT_ACTIONS_NAME, heartbeatCommentBody, writeHeartbeat } from "../../work-tick-program.ts";
import type { TestBody } from "../../lib/stand-ins/environment-fixture.types.ts";
import type { Restore } from "../suite-slots/suite-slot-hold.types.ts";
import type { Call, Tick, TickPaths } from "./tick-heartbeat-is-written.e2e.types.ts";
import { withEnvironment } from "../../lib/stand-ins/environment-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { completionPath, readCompletion } from "../../lib/state-files/tick-completion.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { addTickScripts, OWN_TICK_ENTRIES, wakeScriptIn } from "./tick-tree.test.support.ts";

afterEach(() => forgetActivation());

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const PRELOAD = join(SRC, "lib", "crash-exit.ts");
const TRACKERS = homeProjectDeclaration().tracker.map((tracker) => tracker.repo);
const TRACKER = TRACKERS[0];
/**
 * Every declared tracker gets its variable written, and the standing comment goes to the first tracker alone, so the write count follows the project's declaration.
 */
const WRITES = TRACKERS.length + 1;
const GATE_THROWS = 'throw new Error("gate blew up");\n';

/**
 * The temporary `src/` needs its own package.json: without it tsx reads a loose .ts as CommonJS, and a .mjs fails on its top-level await.
 * The child takes no GH_CONFIG_DIR: with one, the tick's snapshot refresh makes its own read-only gh probes and writes under that account's config, and this test counts the tick's writes.
 * @param given the tick to run
 * @param given.gate the source of the stub work-gate.ts
 * @param given.tickSource edits the source of work-tick.ts before it runs
 */
function runTick({ gate, tickSource = (original) => original }: Tick) {
  const directory = mkdtempSync(join(tmpdir(), "tick-heartbeat-"));
  try {
    return runTickInDirectory(directory, { gate, tickSource });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runTickInDirectory(directory: string, tick: Required<Tick>) {
  const paths = setUpTick(directory, tick);
  const ran = spawnTick(paths);
  const calls = readCalls(paths.log);
  return { ran, calls, record: existsSync(paths.record) ? readCompletion(paths.record) : null };
}

function setUpTick(directory: string, tick: Required<Tick>): TickPaths {
  const source = join(directory, "src");
  const bin = join(directory, "bin");
  writeTickSource(source, bin, tick);
  const ledger = join(directory, "ledger.jsonl");
  const record = completionPath(ledger);
  const log = join(directory, "gh.log");
  writeFileSync(join(bin, "gh"), ghStub(log, record));
  chmodSync(join(bin, "gh"), 0o755);
  return { dir: directory, src: source, bin, ledger, record, log };
}

function writeTickSource(source: string, bin: string, tick: Required<Tick>) {
  mkdirSync(source);
  writeFileSync(join(source, "package.json"), '{"type":"module"}');
  mkdirSync(bin);
  addTickScripts(SRC, source);
  const shared = readdirSync(SRC).filter((entry) => !OWN_TICK_ENTRIES.has(entry));
  for (const name of shared) symlinkSync(join(SRC, name), join(source, name));
  const original = readFileSync(join(SRC, "work-tick-program.ts"), "utf8");
  writeFileSync(join(source, "work-tick-program.ts"), tick.tickSource(original));
  writeFileSync(join(source, "work-gate.ts"), tick.gate);
  writeWakeStub(source);
}

function writeWakeStub(source: string) {
  writeFileSync(wakeScriptIn(source),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(0);\n`);
}

function spawnTick(paths: TickPaths) {
  return spawnSync(process.execPath, [`--import=${PRELOAD}`, join(paths.src, "work-tick.ts"), `--ledger=${paths.ledger}`], {
    encoding: "utf8", cwd: paths.dir, env: { ...process.env, PATH: paths.bin, GH_CONFIG_DIR: "" },
  });
}

function readCalls(log: string): Call[] {
  return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [];
}

/**
 * The `gh` stub: a node script (the shebang is the absolute `node`, since the PATH holds only this directory) that logs one JSON line per call.
 * @param log the file each call is logged to
 * @param completion the completion file, logged as existing or not at each call
 */
function ghStub(log: string, completion: string) {
  return `#!${process.execPath}\n`
    + `const fs = require("node:fs");\n`
    + `fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv: process.argv.slice(2), completionExisted: fs.existsSync(${JSON.stringify(completion)}) }) + "\\n");\n`;
}

const commentPath = `repos/${TRACKER}/issues/comments/${HEARTBEAT_COMMENT_ID}`;
const variablePath = (repository: string) => `repos/${repository}/actions/variables/${HEARTBEAT_ACTIONS_NAME}`;

test("#3880/#3896/#4080: a tick that reaches its end makes EXACTLY the declared writes, of the completion's own `at` -- each tracker's variable, the standing comment after the first's -- each AFTER the completion file exists", () => {
  const { ran, calls, record } = runTick({ gate: "process.exit(0);" });
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  assert.ok(record !== null);
  assert.ok(TRACKERS.length > 0, "the project declares a tracker, or the expectation below is vacuous");
  const expected = TRACKERS.flatMap((repository, index) => [
    ["api", "-X", "PATCH", variablePath(repository), "-f", `value=${record.at}`],
    ...(index === 0 ? [["api", "-X", "PATCH", commentPath, "-f", `body=${heartbeatCommentBody(record.at)}`]] : []),
  ]);
  assert.equal(calls.length, WRITES, JSON.stringify(calls));
  assert.deepEqual(calls.map((call) => call.argv), expected);
  assert.ok(calls.every((call) => call.completionExisted), "the heartbeat is written AFTER the completion file, never before");
});

test("#3880: a tick that ends with CRASH makes NO write -- the gate throwing, and the tick throwing at import", () => {
  const gate = runTick({ gate: GATE_THROWS });
  assert.equal(gate.ran.status, EXIT.CRASH, gate.ran.stderr);
  assert.deepEqual(gate.calls, []);
  const atImport = runTick({ gate: "process.exit(0);", tickSource: (original) => `throw new Error("ENOENT: project.json");\n${original}` });
  assert.equal(atImport.ran.status, EXIT.CRASH, atImport.ran.stderr);
  assert.deepEqual(atImport.calls, []);
});

/**
 * Run `body` with no reachable host project and a `gh` first on `PATH` that refuses every call (A11-587). `writeHeartbeat` runs `gh` in this process with the
 * PATH it inherited, which on the agents host is the App-authenticated wrapper, and the fixture's first tracker is a real repository: every host run of the
 * test below wrote heartbeat `1` there. A refusing `gh` is the condition that test means, a code host the tick cannot reach.
 */
function withRefusingGh(body: TestBody): void {
  const bin = temporaryDirectory("tick-heartbeat-refusing-gh-");
  writeFileSync(join(bin, "gh"), "#!/bin/sh\necho 'gh: refused by the test' >&2\nexit 1\n", { mode: 0o755 });
  withEnvironment({ ATOMAUT_HOST: "/nonexistent/host.json", PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` }, body);
}

function captureStderr(body: TestBody): string[] {
  const written: string[] = [];
  runThenRestore(body, redirectStderr(written));
  return written;
}

function redirectStderr(written: string[]): Restore {
  const realWrite = process.stderr.write;
  process.stderr.write = ((text: string) => { written.push(text); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = realWrite; };
}

function runThenRestore(body: TestBody, restore: Restore) {
  try {
    body();
  } finally {
    restore();
  }
}

test("#3880: a code host the tick cannot reach is a line on stderr like any refused write, never a throw (the heartbeat is the last thing a completed tick does)", () => {
  substituteCodeHost(null);
  const written = captureStderr(() => withRefusingGh(() => assert.doesNotThrow(() => writeHeartbeat(1, () => [{ repo: TRACKER }]))));
  assert.equal(written.length, 2, "the variable and the comment each say they were not written");
  assert.match(written[0], /HEARTBEAT NOT WRITTEN to /);
});
