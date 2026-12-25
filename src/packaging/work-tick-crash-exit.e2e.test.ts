// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the ticks run with an empty PATH and no GH_CONFIG_DIR, so nothing reaches GitHub

/** #3038: what only real processes show of a crash's exit code: the preload itself, and that the tick starts both its children under it (`work-tick-crash-exit.test.ts` holds the rest). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { EXIT } from "../work-tick.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const PRELOAD = join(SRC, "lib", "crash-exit.ts");

/**
 * Run a temporary entry module under node, with or without the preload.
 * @param body the source of the entry module
 * @param options how the entry runs
 * @param options.preload true to load the crash-exit preload before the entry
 */
function runEntry(body: string, { preload }: { preload: boolean }) {
  const entry = writeEntryModule(tmpDir("crash-exit-"), body);
  return spawnSync(process.execPath, [...(preload ? [`--import=${PRELOAD}`] : []), entry], { encoding: "utf8" });
}

function writeEntryModule(dir: string, body: string) {
  const entry = join(dir, "entry.mjs");
  writeFileSync(entry, body);
  return entry;
}

test("#3038 layer 1: an entry that throws at IMPORT exits with the crash code under the preload, and with 1 without it", () => {
  const throwing = 'throw new Error("ENOENT: open /home/agent/.agent-org/project.json");\n';
  const bare = runEntry(throwing, { preload: false });
  assert.equal(bare.status, 1, "POSITIVE CONTROL: this is the collision -- node's own exit for a throw is the contract's ATTENTION");
  const crashed = runEntry(throwing, { preload: true });
  assert.equal(crashed.status, EXIT.CRASH);
  assert.notEqual(EXIT.CRASH, EXIT.ATTENTION);
  assert.match(crashed.stderr, /ENOENT: open .*project\.json/, "the preload replaces node's own report of the throw, so it must write one");
});

test("#3038 layer 1: the preload changes no exit that was not a crash, and catches an unhandled rejection too", () => {
  assert.equal(runEntry("process.exit(1);\n", { preload: true }).status, 1, "a deliberate ATTENTION is still 1");
  assert.equal(runEntry("await Promise.reject(new Error('late'));\n", { preload: true }).status, EXIT.CRASH);
});

/**
 * A tool checkout of one file's worth: the real `work-tick.ts` is COPIED, because it finds its children beside itself and a symlink would find the real ones, with every other entry of `src/` linked.
 * `work-gate.ts` and `wake.ts` are stubs, and `wake.ts` re-exports the real module and leaves a marker only when it RUNS as the child, not when the tick merely imports it.
 * The empty PATH and `GH_CONFIG_DIR` keep herdr and GitHub unreached, and `--ledger` keeps a real queued order out of a quiet tick.
 * Without the stub `package.json`, tsx reads a loose .ts as CommonJS, and a .mjs it reaches then fails on its top-level await.
 * @param options how the stubs behave
 * @param options.gate the source written as the work-gate stub
 * @param options.wake the statements the wake stub runs when it runs as the child
 */
function tickWith({ gate, wake }: { gate: string; wake: string }) {
  const dir = tmpDir("tick-crash-");
  const marker = writeTickTree(dir, gate, wake);
  return { ran: runTick(dir), wakeRan: existsSync(marker) };
}

function writeTickTree(dir: string, gate: string, wake: string) {
  const src = join(dir, "src");
  mkdirSync(src);
  writeFileSync(join(src, "package.json"), '{"type":"module"}');
  linkTickSources(src);
  writeFileSync(join(src, "work-gate.ts"), gate);
  const marker = join(dir, "wake-ran");
  writeWakeStub(src, marker, wake);
  mkdirSync(join(dir, "empty"));
  return marker;
}

function linkTickSources(src: string) {
  const own = new Set(["work-tick.ts", "work-gate.ts", "wake.ts"]);
  for (const name of readdirSync(SRC).filter((entry) => !own.has(entry))) symlinkSync(join(SRC, name), join(src, name));
  copyFileSync(join(SRC, "work-tick.ts"), join(src, "work-tick.ts"));
}

function writeWakeStub(src: string, marker: string, wake: string) {
  writeFileSync(join(src, "wake.ts"),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { writeFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) {\n  writeFileSync(${JSON.stringify(marker)}, "ran");\n  ${wake}\n}\n`);
}

function runTick(dir: string) {
  return spawnSync(process.execPath, [join(dir, "src", "work-tick.ts"), `--ledger=${join(dir, "ledger.jsonl")}`], {
    encoding: "utf8", cwd: dir, env: { ...process.env, PATH: join(dir, "empty"), GH_CONFIG_DIR: "" },

  });
}

const GATE_THROWS ='throw new Error("ENOENT: open /home/agent/.agent-org/project.json");\n';

test("#3038 layer 2: a work-gate that crashes ends the tick with the crash code, names the gate, and does NOT take the GATE.WORK branch", () => {
  const { ran, wakeRan } = tickWith({ gate: GATE_THROWS, wake: "process.exit(0);" });
  assert.equal(ran.status, EXIT.CRASH, ran.stderr);
  assert.match(ran.stderr, /work-gate CRASHED/);
  assert.match(ran.stderr, /ENOENT: open .*project\.json/, "the gate's own stack reaches the journal");
  assert.equal(wakeRan, false, "wake was NOT handed an empty stdin as though the gate had found work");
});

test("#3038 (positive control): a quiet tick still exits 0 and wakes nobody", () => {
  const { ran, wakeRan } = tickWith({ gate: "process.exit(0);", wake: "process.exit(0);" });
  assert.equal(ran.status, EXIT.QUIET, ran.stderr);
  assert.equal(wakeRan, false, ran.stderr);
  assert.match(ran.stdout.split("\n")[0], /^atomaut (v\d+\.\d+\.\d+|\(at no release tag: \w+\)|\(version unreadable: .+\))$/, ran.stdout);
});

test("#3038: a wake that crashes ends the tick with the crash code and says it was wake", () => {
  const { ran } = tickWith({ gate: "process.exit(1);", wake: 'throw new Error("wake blew up");' });
  assert.equal(ran.status, EXIT.CRASH, ran.stderr);
  assert.match(ran.stderr, /wake CRASHED/);
});
