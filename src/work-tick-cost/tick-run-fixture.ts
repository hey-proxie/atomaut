/**
 * Runs `work-tick.ts` from a temporary copy of `src/`, with its gate and wake replaced by stubs, for the tests that read what a tick records.
 * Only erasable TypeScript may be used (no enum, namespace or parameter property), because node strips the types itself.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { tickCostPath } from "../work-tick-program.ts";
import type { DirectoryUse, ScriptedReadings, Tick } from "./tick-run-fixture.types.ts";
import { addTickScripts, OWN_TICK_ENTRIES, wakeScriptIn } from "../packaging/tick/tick-tree.test.support.ts";

export const SRC = fileURLToPath(new URL("..", import.meta.url));
const PRELOAD = join(SRC, "lib", "crash-exit.ts");

/**
 * A `node -e` script that runs until the CHILD has used `ms` of its own CPU. Looping on `Date.now()` times the wall clock, and a child descheduled on a
 * loaded runner gets less CPU than wall: a 400 ms wall loop read 260 ms of CPU. `process.cpuUsage()` is in microseconds.
 * @param ms the CPU time the child must use, in milliseconds
 */
export const burnCpu = (ms: number): string =>
  `const budget = ${ms * 1000}; while (process.cpuUsage().user + process.cpuUsage().system < budget);`;

/**
 * The same checkout-of-one-file's-worth as `packaging/work-tick-completion-record.test.ts`, returning the cost lines the tick left beside its ledger.
 * It runs the tick from a temporary `src/` whose `work-gate.ts` and `wake.ts` are stubs, with PATH set to an empty directory.
 * The copy's `package.json` marks it a module: tsx reads a loose `.ts` as CommonJS without it, and a `.mjs` would fail on its top-level await.
 * `INVOCATION_ID` is removed so a test run under systemd does not make the tick ask systemd about its own unit, and `GH_CONFIG_DIR` is removed because with none the tick's snapshot refresh says SNAPSHOT OFF and starts nothing, which these tests count.
 * @param given the tick's gate and wake sources, and the options of the run
 * @param given.gate the source of the gate stub, written as `work-gate.ts`
 * @param given.wake the body run when the wake stub is the entry point
 * @param given.costIsADirectory whether the cost file is made a directory, so the line cannot be written
 * @param given.ticks how many ticks run in a row
 */
export function runTick(given: Tick) {
  return withTemporaryDirectory("tick-cost-", (directory) => runTickInFolder(directory, given));
}

function runTickInFolder(directory: string, { gate, wake = "process.exit(0);", costIsADirectory = false, ticks = 1 }: Tick) {
  const source = writeTickCopy(directory, gate, wake);
  const ledger = join(directory, "ledger.jsonl");
  const cost = tickCostPath(ledger);
  if (costIsADirectory) mkdirSync(cost);
  const environment = tickEnvironment(directory);
  const run = () => spawnSync(process.execPath, [`--import=${PRELOAD}`, join(source, "work-tick.ts"), `--ledger=${ledger}`], { encoding: "utf8", cwd: directory, env: environment });
  let ran = run();
  for (let tick = 1; tick < ticks; tick += 1) ran = run();
  const lines = !costIsADirectory && existsSync(cost) ? readFileSync(cost, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
  return { ran, lines };
}

function writeTickCopy(directory: string, gate: string, wake: string): string {
  const source = join(directory, "src");
  mkdirSync(source);
  writeFileSync(join(source, "package.json"), '{"type":"module"}');
  linkSharedSources(source);
  writeFileSync(join(source, "work-tick-program.ts"), readFileSync(join(SRC, "work-tick-program.ts"), "utf8"));
  writeFileSync(join(source, "work-gate.ts"), gate);
  writeFileSync(wakeScriptIn(source), wakeStub(wake));
  mkdirSync(join(directory, "empty"));
  return source;
}

function linkSharedSources(source: string): void {
  addTickScripts(SRC, source);
  const names = readdirSync(SRC).filter((entry) => !OWN_TICK_ENTRIES.has(entry));
  for (const name of names) symlinkSync(join(SRC, name), join(source, name));
}

function wakeStub(wake: string): string {
  return `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) {\n  ${wake}\n}\n`;
}

function tickEnvironment(directory: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = { ...process.env, PATH: join(directory, "empty") };
  delete environment.INVOCATION_ID;
  delete environment.GH_CONFIG_DIR;
  return environment;
}

export function withTemporaryDirectory<T>(prefix: string, use: DirectoryUse<T>): T {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  try {
    return use(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * A clock and a CPU meter that read from a script, so a "tick" of two phases has numbers a test can state.
 * @param readings the wall-clock and CPU readings, in the order they are read
 * @param readings.wall the wall-clock readings in milliseconds, one per read
 * @param readings.cpu the CPU readings in milliseconds, one per read
 */
export function scripted(readings: ScriptedReadings) {
  const wall = [...readings.wall];
  const cpu = [...readings.cpu];
  return { clock: () => wall.shift() as number, cpu: () => ({ selfMs: cpu.shift() as number, childrenMs: 0 }) };
}

export const gateStderrSaying = (...lines: string[]) => lines.map((line) => `${line}\n`).join("");

/**
 * `/proc/self/stat` of a process whose command name has spaces and brackets, with the children's clock ticks given.
 * @param cutime the children's user time
 * @param cstime the children's system time
 */
export function statWithChildren(cutime: number, cstime: number): string {
  const fields = Array.from({ length: 52 }, (_, index) => String(index + 1));
  fields[13] = "0"; fields[14] = "0"; fields[15] = String(cutime); fields[16] = String(cstime);
  return `4242 (a (b) c) ${fields.slice(2).join(" ")}\n`;
}
