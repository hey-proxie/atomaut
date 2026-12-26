// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * A crash is a process's own: the preload turns a throw into exit 70, so these ticks run as processes, with stubs for the gate and `wake`.
 * Everything else about the record is decided in `work-tick-completion-record.test.ts`, which starts nothing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT } from "../../work-tick-program.ts";
import { completionPath, readCompletion } from "../../lib/state-files/tick-completion.ts";
import type { Tick } from "./work-tick-completion-record.e2e.types.ts";
import { addTickScripts, OWN_TICK_ENTRIES, wakeScriptIn } from "../tick/tick-tree.test.support.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const PRELOAD = join(SRC, "lib", "crash-exit.ts");

/**
 * A tool checkout of one file's worth: the real `work-tick.ts` COPIED (it finds its children beside itself), every other entry of `src/` linked, and
 * `work-gate.ts` and `wake.ts` written as stubs. The tick runs under the preload, as the unit runs it. Returns what the record held when the tick ended.
 * The package.json marks it as ESM, and GH_CONFIG_DIR is empty so the tick probes no GitHub account.
 * @param given the tick to run and the variations it is run with
 * @param given.gate the source of `work-gate.ts`
 * @param given.wake the code the stub `wake.ts` runs when started directly
 * @param given.tickPrefix code written before the tick's own source, to make it throw at import
 */
function runTick({ gate, wake = "process.exit(0);", tickPrefix = "" }: Tick) {
  const directory = mkdtempSync(join(tmpdir(), "tick-record-"));
  try {
    return runTickIn(directory, { gate, wake, tickPrefix });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function runTickIn(directory: string, tick: Required<Tick>) {
  writeTickTree(directory, tick);
  const ledger = join(directory, "ledger.jsonl");
  const record = completionPath(ledger);
  const ran = runTickProcess(directory, ledger);
  return { ran, record: existsSync(record) ? readCompletion(record) : null };
}

function writeTickTree(directory: string, tick: Required<Tick>) {
  const source = join(directory, "src");
  mkdirSync(source);
  writeFileSync(join(source, "package.json"), '{"type":"module"}');
  linkSourceEntries(source);
  writeFileSync(join(source, "work-tick-program.ts"), tick.tickPrefix + readFileSync(join(SRC, "work-tick-program.ts"), "utf8"));
  writeFileSync(join(source, "work-gate.ts"), tick.gate);
  writeWakeStub(source, tick.wake);
  mkdirSync(join(directory, "empty"));
}

function linkSourceEntries(source: string) {
  addTickScripts(SRC, source);
  const names = readdirSync(SRC).filter((entry) => !OWN_TICK_ENTRIES.has(entry));
  for (const name of names) symlinkSync(join(SRC, name), join(source, name));
}

function writeWakeStub(source: string, wake: string) {
  writeFileSync(wakeScriptIn(source),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) {\n  ${wake}\n}\n`);
}

function runTickProcess(directory: string, ledger: string) {
  return spawnSync(process.execPath, [`--import=${PRELOAD}`, join(directory, "src", "work-tick.ts"), `--ledger=${ledger}`], {
    encoding: "utf8", cwd: directory, env: { ...process.env, PATH: join(directory, "empty"), GH_CONFIG_DIR: "" },
  });
}

const GATE_THROWS = 'throw new Error("ENOENT: open /home/agent/.agent-org/project.json");\n';

test("#3040: a tick that CRASHES writes NO record -- the gate throwing, wake throwing, and the tick itself throwing at import", () => {
  const gate = runTick({ gate: GATE_THROWS });
  assert.equal(gate.ran.status, EXIT.CRASH, gate.ran.stderr);
  assert.equal(gate.record, null, "a gate that crashed is not a tick that completed");
  const wake = runTick({ gate: "process.exit(1);", wake: 'throw new Error("wake blew up");' });
  assert.equal(wake.ran.status, EXIT.CRASH, wake.ran.stderr);
  assert.equal(wake.record, null);
  const atImport = runTick({ gate: "process.exit(0);", tickPrefix: 'throw new Error("ENOENT: open /home/agent/.agent-org/project.json");\n' });
  assert.equal(atImport.ran.status, EXIT.CRASH, atImport.ran.stderr);
  assert.equal(atImport.record, null);
});
