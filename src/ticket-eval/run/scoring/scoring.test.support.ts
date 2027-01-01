/**
 * Test support for scoring by single tests: a target repository whose tests are run by a stand-in that writes the JSON report, so nothing installs rstest.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../../lib/test-runs/copied-repository-fixture.ts";
import { calibrate } from "../../calibrate/calibrate.ts";
import { calibrateOptions } from "../../calibrate/command.ts";
import { casesDirectory } from "../../capture/capture.ts";
import { runWorld, writeCase } from "../run.test.support.ts";
import type { RunWorld } from "../run.test.support.types.ts";
import type { RunHost } from "../run.types.ts";
import type { ScoringWorld } from "./scoring.test.support.types.ts";
import { readScoring, writeScoring } from "./scoring-file.ts";

export const OLD = "2000-01-01T00:00:00.000Z";
const testFile = (imports: string, name: string, body: string): string => `${imports}\nimport assert from "node:assert";\ntest("${name}", () => ${body});\n`;
export const SUM_TEST = testFile('import { sum } from "./sum.mjs";', "sum adds", "assert.equal(sum(1, 2), 3)");
const HOST_TEST = testFile("", "needs the host", "assert.fail()");
/** Passes on the first run in a tree and fails on every later one. */
const FLAKY_TEST = testFile('import { existsSync, writeFileSync } from "node:fs";', "flips", '{ if (existsSync("ran")) assert.fail("the second run"); writeFileSync("ran", ""); }');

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
    let errors;
    try { body(); } catch (error) { status = "fail"; errors = [{ message: error.message }]; }
    tests.push({ testPath: file, fullName: name, name, status, errors });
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
export function writeScoredCase(world: ScoringWorld, key: string, merged: "plain" | "withHostTest" | "withFlakyTest" = "plain"): void {
  writeCase(world, { key });
  const held = join(casesDirectory(world.stateDir), key, "held-out");
  const { preWork, repository } = world.target;
  const isFlaky = merged === "withFlakyTest";
  const answer = isFlaky ? commit(repository, { "sum.test.mjs": SUM_TEST, "flaky.test.mjs": FLAKY_TEST }) : world.answers[merged];
  const diff = (...paths: string[]) => fixtureGit(repository, "diff", preWork, answer, "--", ...paths);
  writeFileSync(join(held, "merged.diff"), diff());
  writeFileSync(join(held, "tests.diff"), diff("sum.test.mjs", ...(isFlaky ? ["flaky.test.mjs"] : [])));
}

/** Writes by hand a scoring of the plain case `key` of `world`, not scorable for `reason` when one is given, as an earlier calibration would have left it. */
export function writeOldScoring(world: RunWorld, key: string, reason: string | null = null): void {
  const targets = [{ file: "sum.test.mjs", title: "sum adds" }];
  const guards = [{ file: "double.test.mjs", title: "double doubles" }];
  writeScoring(join(casesDirectory(world.stateDir), key), {
    version: 1, measuredAt: OLD, node: "v24", method: "tests", reason, isWholeSuite: false, workers: 2, testFiles: ["double.test.mjs", "sum.test.mjs"],
    targets, guards, cleanFiles: ["", "double.test.mjs", "sum.test.mjs"], setAside: [{ file: "host.test.mjs", title: "needs the host", kind: "failed" }], proof: { merged: "passed", base: "failed" },
  });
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
