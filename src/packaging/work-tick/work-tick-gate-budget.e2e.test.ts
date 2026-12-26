// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/** #1080: a gate killed at its budget is a real process's ending, which only real processes show (`work-tick-gate-budget.test.ts` holds the rest). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT } from "../../work-tick-program.ts";
import { completionPath } from "../../lib/state-files/tick-completion.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withQuietSides } from "./work-tick-copy.test.support.ts";
import type { CopiedTickInput } from "./work-tick-gate-budget.e2e.types.ts";
import { addTickScripts, OWN_TICK_ENTRIES, wakeScriptIn } from "../tick/tick-tree.test.support.ts";

const SRC = fileURLToPath(new URL("../..", import.meta.url));
/** The gate budget of the copy, in milliseconds: short, so that a test does not wait for the real five minutes. */
const COPY_BUDGET_MS = 3000;

/**
 * Runs a tick from a temporary `src/` with the gate's budget replaced by `COPY_BUDGET_MS` in the copy; the real budget is five minutes, and a test that waited for it would not be a test.
 * The copy's replacement is asserted, so a renamed constant fails here and not silently by running at the full budget.
 * The copy gets a package.json that makes it an ES module, since tsx reads a loose .ts as CommonJS without it.
 * @param given the tick's inputs
 * @param given.gate the source of the copy's work-gate.ts
 * @param given.wake the source of the copy's wake.ts
 */
function tickWith({ gate, wake }: CopiedTickInput) {
  return runCopiedTick(temporaryDirectory("tick-budget-"), { gate, wake });
}

function runCopiedTick(directory: string, { gate, wake }: CopiedTickInput) {
  const source = join(directory, "src");
  mkdirSync(source);
  writeFileSync(join(source, "package.json"), '{"type":"module"}');
  addTickScripts(SRC, source);
  const names = readdirSync(SRC).filter((entry) => !OWN_TICK_ENTRIES.has(entry));
  for (const name of names) symlinkSync(join(SRC, name), join(source, name));
  const tick = readFileSync(join(SRC, "work-tick-program.ts"), "utf8");
  const budgeted = tick.replace("export const GATE_BUDGET_MS = 300_000;", () => `export const GATE_BUDGET_MS = ${COPY_BUDGET_MS};`);
  assert.notEqual(budgeted, tick, "the budget constant is where this test expects it");
  writeFileSync(join(source, "work-tick-program.ts"), withQuietSides(budgeted));
  writeFileSync(join(source, "work-gate.ts"), gate);
  const marker = join(directory, "wake-ran");
  writeFileSync(wakeScriptIn(source),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { writeFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) {\n  writeFileSync(${JSON.stringify(marker)}, "ran");\n  ${wake}\n}\n`);
  mkdirSync(join(directory, "empty"));
  const ledger = join(directory, "ledger.jsonl");
  const ran = spawnSync(process.execPath, [join(source, "work-tick.ts"), `--ledger=${ledger}`], {
    encoding: "utf8", cwd: directory, env: { ...process.env, PATH: join(directory, "empty"), GH_CONFIG_DIR: "", INVOCATION_ID: undefined },
  });
  const recordPath = completionPath(ledger);
  return { ran, wakeRan: existsSync(marker), record: existsSync(recordPath) ? readFileSync(recordPath, "utf8") : undefined };
}

/** The wake stub reads what the tick handed it on stdin and returns it on stdout, where the tick copies it to its own stdout. */
const WAKE_ECHO = 'let data = ""; process.stdin.on("data", (chunk) => { data += chunk; }); process.stdin.on("end", () => process.stdout.write(`GOT:${JSON.stringify(data)}\\n`));';

test("#1080 (b): a gate that outlives its budget gets one line naming the unfinished read and the finished count", () => {
  const gate = [
    'import { execFile, execFileSync } from "node:child_process";',
    'execFileSync(process.execPath, ["-e", "0"]);',
    'execFile(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], () => {});',
    "setTimeout(() => {}, 10000);",
  ].join("\n");
  const { ran, wakeRan, record } = tickWith({ gate, wake: "process.exit(0);" });
  assert.match(ran.stderr, /GATE OUT OF BUDGET after 3 s: in node -e setTimeout\(\(\) => \{\}, 10000\), 1 reads finished\. no whole order printed, so CANNOT ASK and nothing was woken\./, ran.stderr);
  assert.equal(ran.status, EXIT.CANNOT_ASK, ran.stderr);
  assert.equal(wakeRan, false, "a gate that printed no order wakes nobody");
  assert.ok(record !== undefined && record.includes(`"exit":${EXIT.CANNOT_ASK}`), "the tick still records its completion");
});

test("#1080 (c): a gate that prints its orders and then hangs hands the whole ones to wake, and drops the line the kill cut", () => {
  const order = (name: string) => JSON.stringify({ order: name });
  const gate = [
    `process.stdout.write(${JSON.stringify(`${order("a")}\n${order("b")}\n`)});`,
    `process.stdout.write(${JSON.stringify('{"order":"cut-by-the-kill')});`,
    "setTimeout(() => {}, 10000);",
  ].join("\n");
  const { ran, wakeRan } = tickWith({ gate, wake: WAKE_ECHO });
  assert.match(ran.stderr, /GATE OUT OF BUDGET after 3 s: .*, \d+ reads finished\. 2 whole order\(s\) handed on to wake\./, ran.stderr);
  assert.equal(wakeRan, true, ran.stderr);
  const handed = `${order("a")}\n${order("b")}\n`;
  assert.ok(ran.stdout.includes(`GOT:${JSON.stringify(handed)}`),
    `wake received exactly the two whole orders: ${ran.stdout}`);
  assert.equal(ran.status, EXIT.QUIET, "the tick exits with wake's status, as it does for a gate that finished (this wake exits 0)");
});
