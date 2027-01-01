/**
 * Test support for scoring by single tests: a target repository whose tests are run by a stand-in that writes the JSON report, so nothing installs rstest.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { calibrate } from "../calibrate/calibrate.ts";
import { calibrateOptions } from "../calibrate/command.ts";
import { casesDirectory } from "../capture/capture.ts";
import { runWorld, writeCase } from "./run.test.support.ts";
import type { RunWorld } from "./run.test.support.types.ts";
import type { RunHost } from "./run.types.ts";
import type { ScoringWorld } from "./scoring.test.support.types.ts";
import { readScoring } from "./scoring-file.ts";

const testFile = (imports: string, name: string, body: string): string => `${imports}\nimport assert from "node:assert";\ntest("${name}", () => ${body});\n`;
export const SUM_TEST = testFile('import { sum } from "./sum.mjs";', "sum adds", "assert.equal(sum(1, 2), 3)");
const HOST_TEST = testFile("", "needs the host", "assert.fail()");

export const FIX_SUM = `echo 'export const sum = (a, b) => a + b;' > "$EVAL_TREE/sum.mjs"`;
export const BREAK_DOUBLE = `echo 'export const double = (a) => a;' > "$EVAL_TREE/double.mjs"`;

/** Runs the named test files, or every one, and writes the report where the run asks, as rstest's JSON reporter does. */
const RUNNER = `import { readdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const named = process.argv.slice(2).filter((word) => !word.startsWith("--"));
const tests = [];
const files = [];
const unhandledErrors = [];
process.on("unhandledRejection", (error) => unhandledErrors.push({ message: String(error) }));
for (const file of named.length > 0 ? named : readdirSync(".").filter((name) => name.endsWith(".test.mjs"))) {
  let after = () => {};
  globalThis.afterAll = (body) => { after = body; };
  globalThis.test = (name, body) => {
    let status = "pass";
    try { body(); } catch { status = "fail"; }
    tests.push({ testPath: file, fullName: name, name, status });
  };
  let status = "pass";
  try { await import(resolve(file)); after(); } catch { status = "fail"; }
  files.push({ testPath: file, status });
}
await new Promise((done) => setImmediate(done));
writeFileSync(process.env.EVAL_REPORT, JSON.stringify({ tests, files, unhandledErrors }));
`;
const PLAN = `console.log("tests: 3 of 3: the tests that import a changed file (3)\\n  double.test.mjs: reaches double\\n  host.test.mjs: reads the tree");\n`;

const repositories = copiedRepository("atomaut-test-eval-scoring-", (root) => scoringRepository(join(root, "widgets")));

/** A run world whose target has a runner config, a guard, a test that fails everywhere and an unfixed `sum`. */
export function scoringWorld(): ScoringWorld {
  const world = runWorld();
  const target = repositories();
  const [plan, runner] = [join(world.root, "plan.mjs"), join(world.root, "runner.mjs")];
  writeFileSync(plan, PLAN);
  writeFileSync(runner, RUNNER);
  const host: RunHost = { ...world.host, sourceOf: () => target.repository, testing: { plan: ["node", plan], run: ["node", runner], readable: [plan, runner] } };
  return { ...world, target, answers: target.answers, host };
}

/** Writes the case `key` of `world`, whose merged work left `sum.test.mjs` as `merged` says. */
export function writeScoredCase(world: ScoringWorld, key: string, merged: "plain" | "withHostTest" = "plain"): void {
  writeCase(world, { key });
  const held = join(casesDirectory(world.stateDir), key, "held-out");
  const { preWork, repository } = world.target;
  const diff = (...paths: string[]) => fixtureGit(repository, "diff", preWork, world.answers[merged], "--", ...paths);
  writeFileSync(join(held, "merged.diff"), diff());
  writeFileSync(join(held, "tests.diff"), diff("sum.test.mjs"));
}

export const scoringOf = (world: RunWorld, key: string) => readScoring(join(casesDirectory(world.stateDir), key));

/** Calibrates `world`'s cases as `words` say, on `host`, and answers the exit code and what was printed. */
export async function calibrateWorld(world: ScoringWorld, words: readonly string[] = [], host: RunHost = world.host) {
  let printed = "";
  const code = await calibrate(calibrateOptions(words, {}), host, { write: (text) => { printed += text; }, cancelled: new AbortController().signal });
  return { code, printed };
}

function scoringRepository(repository: string) {
  mkdirSync(repository, { recursive: true });
  fixtureGit(repository, "init", "--quiet", "--initial-branch=main");
  const preWork = commit(repository, {
    "package.json": JSON.stringify({ name: "widgets" }), "scripts/rstest/rstest.config.ts": "export default {};\n",
    "sum.mjs": "export const sum = (a, b) => a - b;\n", "double.mjs": "export const double = (a) => a * 2;\n",
    "double.test.mjs": testFile('import { double } from "./double.mjs";', "double doubles", "assert.equal(double(2), 4)"), "host.test.mjs": HOST_TEST,
  });
  const plain = commit(repository, { "sum.mjs": "export const sum = (a, b) => a + b;\n", "sum.test.mjs": SUM_TEST });
  const withHostTest = commit(repository, { "sum.test.mjs": `${SUM_TEST}test("sum adds on the host", () => assert.fail());\n` });
  return { repository, preWork, answer: plain, testsDiff: "", answers: { plain, withHostTest } };
}

function commit(repository: string, files: Readonly<Record<string, string>>): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(join(repository, name, ".."), { recursive: true });
    writeFileSync(join(repository, name), text);
  }
  fixtureGit(repository, "add", "--all");
  fixtureGit(repository, "commit", "--quiet", "--message", "a commit");
  return fixtureGit(repository, "rev-parse", "HEAD").trim();
}
