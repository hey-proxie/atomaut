// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the ticks run with an empty PATH and no GH_CONFIG_DIR, so nothing reaches GitHub

/** #3038: what only real processes show of a crash's exit code: the preload itself, and that the tick starts both its children under it (`work-tick-crash-exit.test.ts` holds the rest). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { EXIT } from "../../work-tick-program.ts";
import { withQuietSides } from "./work-tick-copy.test.support.ts";
import type { EntryRunOptions, TickStubs } from "./work-tick-crash-exit.e2e.types.ts";
import { addTickScripts, OWN_TICK_ENTRIES, wakeScriptIn } from "../tick/tick-tree.test.support.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const PRELOAD = join(SRC, "lib", "crash-exit.ts");

/**
 * Run a temporary entry module under node, with or without the preload.
 * @param body the source of the entry module
 * @param options how the entry runs
 * @param options.preload true to load the crash-exit preload before the entry
 */
function runEntry(body: string, { preload }: EntryRunOptions) {
  const entry = writeEntryModule(temporaryDirectory("crash-exit-"), body);
  return spawnSync(process.execPath, [...(preload ? [`--import=${PRELOAD}`] : []), entry], { encoding: "utf8" });
}

function writeEntryModule(directory: string, body: string) {
  const entry = join(directory, "entry.mjs");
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
function tickWith({ gate, wake }: TickStubs) {
  const directory = temporaryDirectory("tick-crash-");
  const marker = writeTickTree(directory, gate, wake);
  return { ran: runTick(directory), wakeRan: existsSync(marker) };
}

function writeTickTree(directory: string, gate: string, wake: string) {
  const source = join(directory, "src");
  mkdirSync(source);
  writeFileSync(join(source, "package.json"), '{"type":"module"}');
  linkTickSources(source);
  writeFileSync(join(source, "work-gate.ts"), gate);
  const marker = join(directory, "wake-ran");
  writeWakeStub(source, marker, wake);
  mkdirSync(join(directory, "empty"));
  return marker;
}

function linkTickSources(source: string) {
  addTickScripts(SRC, source);
  const shared = readdirSync(SRC).filter((entry) => !OWN_TICK_ENTRIES.has(entry));
  for (const name of shared) symlinkSync(join(SRC, name), join(source, name));
  const original = readFileSync(join(SRC, "work-tick-program.ts"), "utf8");
  writeFileSync(join(source, "work-tick-program.ts"), withQuietSides(original));
}

function writeWakeStub(source: string, marker: string, wake: string) {
  writeFileSync(wakeScriptIn(source),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { writeFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) {\n  writeFileSync(${JSON.stringify(marker)}, "ran");\n  ${wake}\n}\n`);
}

function runTick(directory: string) {
  return spawnSync(process.execPath, [join(directory, "src", "work-tick.ts"), `--ledger=${join(directory, "ledger.jsonl")}`], {
    encoding: "utf8", cwd: directory, env: { ...process.env, PATH: join(directory, "empty"), GH_CONFIG_DIR: "", INVOCATION_ID: undefined },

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

test("#3038: a wake that crashes ends the tick with the crash code and says it was wake", () => {
  const { ran } = tickWith({ gate: "process.exit(1);", wake: 'throw new Error("wake blew up");' });
  assert.equal(ran.status, EXIT.CRASH, ran.stderr);
  assert.match(ran.stderr, /wake CRASHED/);
});
