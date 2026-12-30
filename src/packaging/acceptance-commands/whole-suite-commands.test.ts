/**
 * Commands that run the whole test suite, and the file population each suite script stands for.
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure/body-sections-report.ts";
import { classifyCommand } from "../../acceptance-commands/acceptance-report-and-closure/command-line-checks.ts";
import { SUITE_SCRIPTS } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { runsTheWholeSuite, suiteScriptsFor, suiteTestFiles } from "../../acceptance-commands/suite-and-checkout-commands/suite-test-file-population.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { ASKS_HISTORY, BOARD_STYLE_FIXTURE, FIXTURE_SCRIPTS, HISTORY_FIXTURE, REAL_FILE, startFixtureProject } from "./acceptance-commands-fixture.ts";

/** These populations are what the fixture's test scripts resolve to: `test` runs `test:ts`, and `test:org` with `test:ts` is `test:all`. */
const TS_POPULATION = ["packages/alpha/src/plain.test.ts", "packages/alpha/src/reads-corpus.test.ts", "packages/beta/src/plain.test.ts"];

const ORG_POPULATION = [REAL_FILE, "packages/gamma/src/asks-history.test.ts", "packages/lab/src/dataset-paths.test.ts", BOARD_STYLE_FIXTURE,
  HISTORY_FIXTURE, "packages/lab/src/packaging/lab-fetch-paths.test.ts"];

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);
const FIXTURE_PROJECT = fixtureProject.dir;

test("A WHOLE-SUITE COMMAND IS SEEN BY THE CAPABILITY GATE -- `npm test` names no file and runs all of "
  + "them, and asking whether it NAMES one is a question about the adjacent property", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const verdict = classifyCommand("npm test", { capabilities: caps });
  assert.equal(verdict.verdict, "refused");
  assert.match(verdict.reason, /which this job does not have/);
  assert.match(verdict.reason, /\.test\.ts/, "the refusal must NAME a file, or it is not followable");
});

test("`npm run test:ts` is the same command by another name, and the gate must not be fooled by which "
  + "spelling an author used", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  assert.equal(classifyCommand("npm run test:ts", { capabilities: caps }).verdict, "refused");
});

test("CONTROL: a job WITH the capabilities still runs the suite -- this gate refuses on absence, never "
  + "on the command's shape", () => {
  const caps = { history: true, token: true, fleet: true, corpus: true };
  assert.equal(classifyCommand("npm test", { capabilities: caps }).verdict, "runnable");
});

test("CONTROL: a command that merely mentions the word test is not a whole-suite command", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  assert.equal(runsTheWholeSuite("node scripts/test-helper.mjs"), false);
  assert.equal(runsTheWholeSuite("npm run test:python"), false,
    "python has its own population and its own skip -- widening this to every `test:` script would "
    + "refuse a command whose files this walk never examined");
  assert.equal(classifyCommand("node -e \"process.exit(0)\"", { capabilities: caps }).verdict, "runnable");
});

function assertSuitePopulation(script: string, expectedFiles: string[]): void {
  const files = suiteTestFiles(script);
  assert.ok(files.length > 0, `\`${script}\` resolved to no test file; this gate would be answering about a population it never examined`);
  assert.deepEqual(files.toSorted(compareCodeUnits), expectedFiles.toSorted(compareCodeUnits),
    `\`${script}\` must resolve to exactly the files its glob names, or the glob no longer resolves as written`);
}

test("every suite script's population is real -- a floor, because every check above passes vacuously "
  + "over an empty one", () => {
  const expected: Record<string, string[]> = {
    test: TS_POPULATION, "test:ts": TS_POPULATION, "test:org": ORG_POPULATION, "test:all": [...TS_POPULATION, ...ORG_POPULATION],
  };
  for (const script of SUITE_SCRIPTS) {
    assertSuitePopulation(script, expected[script]);
  }
  assert.ok(suiteTestFiles("test:all").some((f: string) => f.endsWith("asks-history.test.ts")),
    "a file this job refuses must be IN the population, or the gate cannot have "
    + "caught it");
});

test("the four suite script names each resolve to themselves, and the scripts that are not a `.test.ts` glob resolve to nothing", () => {
  assert.equal(SUITE_SCRIPTS.length, 4,
    "four spellings run a whole `.test.ts` suite here, and DROPPING one is the defect this row fixed -- "
    + "an unrecognised whole-suite command is charged nothing at all, not charged less");
  for (const name of SUITE_SCRIPTS) {
    assert.deepEqual(suiteScriptsFor(`npm run ${name}`), [name],
      `\`npm run ${name}\` must resolve to \`${name}\`, or the list and the pattern built from it disagree`);
  }
  assert.deepEqual(suiteScriptsFor("npm run test:python"), [],
    "python's population is the pytest tree, not the `.test.ts` glob these callers walk");
  assert.deepEqual(suiteScriptsFor("npm run test:changed"), [],
    "`test:changed` has no fixed glob -- it is not a whole-suite command and must not be given one");
});

test("#2896: the whole-suite commands are recognised in pnpm's spelling too, and charged what npm's spelling is", () => {
  for (const name of SUITE_SCRIPTS) {
    assert.deepEqual(suiteScriptsFor(`pnpm run ${name}`), suiteScriptsFor(`npm run ${name}`), `\`pnpm run ${name}\` is the same population as npm's`);
  }
  assert.deepEqual(suiteScriptsFor("pnpm test"), ["test"]);
  assert.deepEqual(suiteScriptsFor("pnpm test:org"), ["test:org"], "pnpm runs a script by its bare name");
  assert.deepEqual(suiteScriptsFor("pnpm run test:ts && pnpm run test:org"), ["test:ts", "test:org"], "and a chain names every script it runs");
  assert.deepEqual(suiteScriptsFor("pnpm run test:python"), [], "THE COMPLEMENT: python's population is still not the `.test.ts` glob");
  assert.deepEqual(suiteScriptsFor("pnpmx test"), [], "and a command that merely ends in pnpm is no pnpm");
});

/**
 * The chained script a package runs: the same two steps through the given runner.
 * @param runner the command that runs a script, such as `pnpm`
 */
const chainThrough = (runner: string) => `${runner} run test:ts && ${runner} run test:python`;

function assertChainResolvesLikePnpm(): void {
  assert.deepEqual(suiteTestFiles("test:chain").toSorted(compareCodeUnits), TS_POPULATION.toSorted(compareCodeUnits),
    "the passthrough's delegate `test:ts` was not followed, so the chain resolved to a different population or threw");
  assert.throws(() => suiteTestFiles("test:chain-other"), /names no `\*\.test\.ts` glob/);
}

test("a script chained through `node scripts/pnpm.mjs run` resolves to the same files as the same chain through `pnpm run`", () => {
  const scriptsPath = join(FIXTURE_PROJECT, "package.json");
  const original = readFileSync(scriptsPath, "utf8");
  try {
    writeFileSync(scriptsPath, JSON.stringify({ scripts: {
      ...FIXTURE_SCRIPTS, "test:chain": chainThrough("node scripts/pnpm.mjs"), "test:chain-other": chainThrough("node scripts/other.mjs"),
    } }));
    assertChainResolvesLikePnpm();
  } finally {
    writeFileSync(scriptsPath, original);
  }
});

test("DIRECTION 1 -- `npm test` is charged the files it RUNS, never `test:all`'s wider glob", () => {
  const narrow = suiteTestFiles("test");
  const wide = suiteTestFiles("test:all");
  assert.deepEqual(suiteScriptsFor("npm test"), ["test"]);
  assert.ok(narrow.length < wide.length,
    "`npm test` runs `test:ts` (the product packages) and `test:all` runs every package, so charging "
    + "them the same population is the inversion this row fixed");
  const org = suiteTestFiles("test:org");
  assert.deepEqual(narrow.filter((f: string) => org.includes(f)), [],
    "not one file `npm test` is charged may be a file only `test:org` runs -- a refusal naming a file "
    + "the command cannot load tells its author to change a command for a reason that is not true");
  assert.ok(org.length > 0 && narrow.length > 0, "both halves must be non-empty for the disjointness to mean anything");
  assert.deepEqual([...narrow, ...org].toSorted(compareCodeUnits), wide.toSorted(compareCodeUnits),
    "`test:ts` and `test:org` partition `test:all` -- if they do not, one of these three globs has moved "
    + "and the charge is about a population no command runs");
});

function assertWholeSuiteRecognisedAndRefused(command: string): void {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  assert.equal(runsTheWholeSuite(command), true,
    `${command} runs every org test file; reading it as "names no test file" is how it reached the `
    + "runner in a job with no token and no corpus");
  const verdict = classifyCommand(command, { capabilities: caps });
  assert.equal(verdict.verdict, "refused",
    `${command} must be refused, not handed to the runner -- that is the 2026-09-09 failure: a red `
    + "check naming an author for a line they never wrote");
  assert.match(verdict.reason, /\.test\.ts/, "the refusal must NAME a file, or it is not followable");
}

test("DIRECTION 2 -- `npm run test:org` and `npm run test:all` are RECOGNISED and charged their own "
  + "population, rather than executed having been charged nothing", () => {
  for (const command of ["npm run test:org", "npm run test:all"]) {
    assertWholeSuiteRecognisedAndRefused(command);
  }
  assert.equal(classifyCommand("npm run test:all",
    { capabilities: { history: true, token: true, fleet: true, corpus: true } }).verdict, "runnable");
});

test("a CHAINED whole-suite command is charged the UNION of every script it names, not the first", () => {
  const caps = { history: false, token: false, fleet: false, corpus: true };
  const chain = "npm run test:ts && npm run test:org";
  assert.deepEqual(suiteScriptsFor(chain), ["test:ts", "test:org"],
    "both halves run, so both must be named -- resolving only the first is how the org half's "
    + "requirements went unread");
  const verdict = classifyCommand(chain, { capabilities: caps });
  assert.equal(verdict.verdict, "refused",
    "the chain runs `test:org` in a job with no history; reading it as runnable hands the runner a command "
    + "that goes red naming an author for a line they never wrote");
  const named = verdict.reason.match(/[\w.-]+\.test\.ts/)?.[0];
  assert.ok(named, `the refusal must NAME a file, or it is not followable: ${verdict.reason}`);
  const ts = suiteTestFiles("test:ts");
  const org = suiteTestFiles("test:org");
  assert.ok(org.some((f: string) => f.endsWith(named)) && ts.every((f: string) => !f.endsWith(named)),
    `${named} must come from the SECOND script's population -- a refusal sourced from \`test:ts\` alone `
    + "would pass this test while the union was still never taken");
  assert.equal(classifyCommand("npm run test:ts", { capabilities: caps }).verdict, "runnable",
    "CONTROL: the first script alone is runnable under these same capabilities, so the refusal above is "
    + "the second script being charged rather than a chain refused for its shape");
  assert.equal(classifyCommand("npm run test:org && npm run test:ts", { capabilities: caps }).verdict,
    "refused", "order must not decide it: the union is the same set either way round");
  assert.deepEqual(suiteScriptsFor("npm test && npm test"), ["test"],
    "one population named twice is required once -- charging it twice would double every walk this gate "
    + "does for no new fact");
});

test("an unrecognised script name THROWS rather than reading as a population of none", () => {
  assert.throws(() => suiteTestFiles("test:no-such-script"), /names no .* glob/,
    "returning `[]` here is exactly the hole this function exists to close: an empty population makes "
    + "the union of requirements empty, so the command passes the capability gate having examined "
    + "nothing -- and `unmetCommandClosureRequirements` returning `[]` is indistinguishable from `this command "
    + "needs nothing`");
});

test("a whole-suite acceptance line FAILS the job, and the message names the fix rather than the state", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const report = acceptanceReport("Acceptance: npm test", () => 0, { capabilities: caps });
  assert.equal(report.ok, false, "passing here is how `verified` comes to mean `unexamined`");
  assert.match(report.lines[0], /Name the files this change is verified by/);
  assert.match(report.lines[0], /no token and no corpus/,
    "the refusal must say WHY this job cannot, or the author reads it as the tool being broken");
});

function assertNamedRefusalStaysPass(directory: string): void {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const fixture = join(directory, "asks-history.test.ts");
  writeFileSync(fixture, ASKS_HISTORY);
  const named = acceptanceReport(
    `Acceptance:\nnpx tsx --test ${fixture}\nnode -e "process.exit(0)"\n`, () => 0, { capabilities: caps });
  assert.equal(named.ok, true);
  assert.match(named.lines[0], /REFUSED/);
  assert.doesNotMatch(named.lines[0], /Name the files/);
}

test("CONTROL: a refusal of a NAMED file stays a pass -- the author did their part and this job cannot "
  + "run that one file. Failing both would make the two indistinguishable, and they need opposite fixes", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-control-"));
  try {
    assertNamedRefusalStaysPass(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
