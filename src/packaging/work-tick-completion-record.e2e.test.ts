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
import { EXIT } from "../work-tick.ts";
import { completionPath, readCompletion } from "../lib/tick-completion.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));
const PRELOAD = join(SRC, "lib", "crash-exit.ts");

type Tick = { gate: string; wake?: string; tickPrefix?: string };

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
  const dir = mkdtempSync(join(tmpdir(), "tick-record-"));
  try {
    return runTickIn(dir, { gate, wake, tickPrefix });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function runTickIn(dir: string, tick: Required<Tick>) {
  writeTickTree(dir, tick);
  const ledger = join(dir, "ledger.jsonl");
  const record = completionPath(ledger);
  const ran = runTickProcess(dir, ledger);
  return { ran, record: existsSync(record) ? readCompletion(record) : null };
}

function writeTickTree(dir: string, tick: Required<Tick>) {
  const src = join(dir, "src");
  mkdirSync(src);
  writeFileSync(join(src, "package.json"), '{"type":"module"}');
  linkSrcEntries(src);
  writeFileSync(join(src, "work-tick.ts"), tick.tickPrefix + readFileSync(join(SRC, "work-tick.ts"), "utf8"));
  writeFileSync(join(src, "work-gate.ts"), tick.gate);
  writeWakeStub(src, tick.wake);
  mkdirSync(join(dir, "empty"));
}

function linkSrcEntries(src: string) {
  const own = new Set(["work-tick.ts", "work-gate.ts", "wake.ts"]);
  for (const name of readdirSync(SRC).filter((entry) => !own.has(entry))) symlinkSync(join(SRC, name), join(src, name));
}

function writeWakeStub(src: string, wake: string) {
  writeFileSync(join(src, "wake.ts"),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) {\n  ${wake}\n}\n`);
}

function runTickProcess(dir: string, ledger: string) {
  return spawnSync(process.execPath, [`--import=${PRELOAD}`, join(dir, "src", "work-tick.ts"), `--ledger=${ledger}`], {
    encoding: "utf8", cwd: dir, env: { ...process.env, PATH: join(dir, "empty"), GH_CONFIG_DIR: "" },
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
