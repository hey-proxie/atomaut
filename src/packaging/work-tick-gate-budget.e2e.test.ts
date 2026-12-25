// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/** #1080: a gate killed at its budget is a real process's ending, which only real processes show (`work-tick-gate-budget.test.ts` holds the rest). */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { EXIT, GATE_BUDGET_MS } from "../work-tick.ts";
import { completionPath } from "../lib/tick-completion.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { withQuietSides } from "./work-tick-copy.test.support.ts";

const SRC = fileURLToPath(new URL("..", import.meta.url));

/**
 * Runs a tick from a temporary `src/` with the gate's budget replaced by `given.budgetMs` in the copy; the real budget is five minutes, and a test that waited for it would not be a test.
 * The copy's replacement is asserted, so a renamed constant fails here and not silently by running at the full budget.
 * The copy gets a package.json that makes it an ES module, since tsx reads a loose .ts as CommonJS without it.
 * @param given the tick's inputs
 * @param given.gate the source of the copy's work-gate.ts
 * @param given.wake the source of the copy's wake.ts
 * @param given.budgetMs the gate budget the copy runs with, in milliseconds
 */
function tickWith({ gate, wake, budgetMs = GATE_BUDGET_MS }: { gate: string; wake: string; budgetMs?: number; }) {
  return runCopiedTick(temporaryDirectory("tick-budget-"), { gate, wake, budgetMs });
}

function runCopiedTick(dir: string, { gate, wake, budgetMs }: { gate: string; wake: string; budgetMs: number }) {
  const src = join(dir, "src");
  mkdirSync(src);
  writeFileSync(join(src, "package.json"), '{"type":"module"}');
  const own = new Set(["work-tick.ts", "work-gate.ts", "wake.ts"]);
  for (const name of readdirSync(SRC).filter((entry) => !own.has(entry))) symlinkSync(join(SRC, name), join(src, name));
  const tick = readFileSync(join(SRC, "work-tick.ts"), "utf8");
  const budgeted = tick.replace("export const GATE_BUDGET_MS = 300_000;", `export const GATE_BUDGET_MS = ${budgetMs};`);
  assert.notEqual(budgeted, tick, "the budget constant is where this test expects it");
  writeFileSync(join(src, "work-tick.ts"), withQuietSides(budgeted));
  writeFileSync(join(src, "work-gate.ts"), gate);
  const marker = join(dir, "wake-ran");
  writeFileSync(join(src, "wake.ts"),
    `export * from ${JSON.stringify(join(SRC, "wake.ts"))};\n`
    + `import { writeFileSync } from "node:fs";\nimport { fileURLToPath } from "node:url";\n`
    + `if (process.argv[1] === fileURLToPath(import.meta.url)) {\n  writeFileSync(${JSON.stringify(marker)}, "ran");\n  ${wake}\n}\n`);
  mkdirSync(join(dir, "empty"));
  const ledger = join(dir, "ledger.jsonl");
  const ran = spawnSync(process.execPath, [join(src, "work-tick.ts"), `--ledger=${ledger}`], {
    encoding: "utf8", cwd: dir, env: { ...process.env, PATH: join(dir, "empty"), GH_CONFIG_DIR: "", INVOCATION_ID: undefined },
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
  const { ran, wakeRan, record } = tickWith({ gate, wake: "process.exit(0);", budgetMs: 3000 });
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
  const { ran, wakeRan } = tickWith({ gate, wake: WAKE_ECHO, budgetMs: 3000 });
  assert.match(ran.stderr, /GATE OUT OF BUDGET after 3 s: .*, \d+ reads finished\. 2 whole order\(s\) handed on to wake\./, ran.stderr);
  assert.equal(wakeRan, true, ran.stderr);
  assert.ok(ran.stdout.includes(`GOT:${JSON.stringify(`${order("a")}\n${order("b")}\n`)}`),
    `wake received exactly the two whole orders: ${ran.stdout}`);
  assert.equal(ran.status, EXIT.QUIET, "the tick exits with wake's status, as it does for a gate that finished (this wake exits 0)");
});
