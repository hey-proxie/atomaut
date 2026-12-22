/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 10) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { classifyCommand } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  runsTheWholeSuite, suiteTestFiles, suiteScriptsFor,
} from "../acceptance-commands/suite-and-checkout-commands.ts";
import { SUITE_SCRIPTS } from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  FIXTURE_PROJECT, FIXTURE_SCRIPTS, LAUNCH_DIRECTORY, ORG_POPULATION, TS_POPULATION,
  fixtureProjectFiles, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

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

/**
 * THE FLOOR. Every assertion above is satisfied by finding FEWER files: an empty population makes the
 * union of requirements empty, a whole-suite command reads as needing nothing, and the gate passes having
 * examined nothing -- the failure this whole mechanism exists to prevent, reintroduced one layer up.
 *
 * `suiteTestFiles` throws rather than returning `[]` for the same reason, and this proves the glob it
 * reads out of `package.json` actually resolves, against the fixture project's tree (#3233). PER SCRIPT since #2153, because the
 * floor is now four populations rather than one, and a floor asserted on only the widest of them would
 * be met by three empty ones.
 */
test("every suite script's population is real -- a floor, because every check above passes vacuously "
  + "over an empty one", () => {
  const expected: Record<string, string[]> = {
    test: TS_POPULATION, "test:ts": TS_POPULATION, "test:org": ORG_POPULATION, "test:all": [...TS_POPULATION, ...ORG_POPULATION],
  };
  for (const script of SUITE_SCRIPTS) {
    const files = suiteTestFiles(script);
    assert.ok(files.length > 0, `\`${script}\` resolved to no test file; this gate would be answering about a population it never examined`);
    assert.deepEqual([...files].sort(), [...expected[script]].sort(),
      `\`${script}\` must resolve to exactly the files its glob names, or the glob no longer resolves as written`);
  }
  assert.ok(suiteTestFiles("test:all").some((f: string) => f.endsWith("needs-token.test.ts")),
    "the file whose token requirement started this must be IN the population, or the gate cannot have "
    + "caught it");
});

/**
 * #2153 -- THE PREDICATE AND THE POPULATION MUST ANSWER ABOUT THE SAME SCRIPT.
 *
 * `runsTheWholeSuite` said yes to `npm test`/`npm run test:ts` and no to `npm run test:org`/`test:all`,
 * while the population it selected was `test:all`'s glob for all of them. Both halves were wrong at once
 * and in opposite directions: the narrow commands were charged 419 files they never load (and refused for
 * one of them), and the wide commands were not recognised, fell through to `tsxTestFileArgs`, tokenised
 * into three words that are not files, and were handed to the runner having been charged nothing.
 *
 * MEASURED: at the head this landed on, `test:ts` resolved 220 files and `test:all` 641.
 *
 * #3233: the test below also asserted that a11ign's own `package.json` defines each of the four names. That is a fact about a11ign's tree, so it is
 * not asserted here; what the tool owns is what remains -- the list and the pattern built from it agree, and the near misses are not in it.
 */
test("the four suite script names each resolve to themselves, and the scripts that are not a `.test.ts` glob resolve to nothing", () => {
  assert.equal(SUITE_SCRIPTS.length, 4,
    "four spellings run a whole `.test.ts` suite here, and DROPPING one is the defect this row fixed -- "
    + "an unrecognised whole-suite command is charged nothing at all, not charged less");
  for (const name of SUITE_SCRIPTS) {
    assert.deepEqual(suiteScriptsFor(`npm run ${name}`), [name],
      `\`npm run ${name}\` must resolve to \`${name}\`, or the list and the pattern built from it disagree`);
  }
  // THE COMPLEMENT, so "every name resolves" is not satisfied by a pattern that resolves everything.
  assert.deepEqual(suiteScriptsFor("npm run test:python"), [],
    "python's population is the pytest tree, not the `.test.ts` glob these callers walk");
  assert.deepEqual(suiteScriptsFor("npm run test:changed"), [],
    "`test:changed` has no fixed glob -- it is not a whole-suite command and must not be given one");
});

test("#2896: the whole-suite commands are recognised in pnpm's spelling too, and charged what npm's spelling is", () => {
  // `docs/row-filing.md` says an acceptance must never be the whole suite, and a project that moved to pnpm writes `pnpm test`.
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
 * a11ign/a11ign#3151 -- A DELEGATION THROUGH THE PROJECT'S PNPM PASSTHROUGH IS STILL A DELEGATION.
 *
 * A project whose jobs run `corepack pnpm run <script>` has no `pnpm` on PATH, so a chain such as `pnpm run test:ts && pnpm run
 * test:python` fails at the shell's first word and the project spells it `node scripts/pnpm.mjs run test:ts && ...`. The resolver
 * matched only `pnpm run`, found no glob behind the passthrough and threw, so the project could not change `test` without turning
 * its own CI red (a11ign/a11ign#3141, nine tests).
 */
test("a script chained through `node scripts/pnpm.mjs run` resolves to the same files as the same chain through `pnpm run`", () => {
  const scriptsPath = join(FIXTURE_PROJECT, "package.json");
  const original = readFileSync(scriptsPath, "utf8");
  const chain = (runner: string) => `${runner} run test:ts && ${runner} run test:python`;
  try {
    writeFileSync(scriptsPath, JSON.stringify({ scripts: {
      ...FIXTURE_SCRIPTS, "test:chain": chain("node scripts/pnpm.mjs"), "test:chain-other": chain("node scripts/other.mjs"),
    } }));
    assert.deepEqual([...suiteTestFiles("test:chain")].sort(), [...TS_POPULATION].sort(),
      "the passthrough's delegate `test:ts` was not followed, so the chain resolved to a different population or threw");
    // THE COMPLEMENT: a runner that is not a pnpm passthrough is not followed, so the pattern is not satisfied by matching any `run`.
    assert.throws(() => suiteTestFiles("test:chain-other"), /names no `\*\.test\.ts` glob/);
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
  // POSITIVE CONTROL for that emptiness: the org half is real and non-empty, so the intersection above
  // is empty because the populations are disjoint rather than because one of them is missing.
  assert.ok(org.length > 0 && narrow.length > 0, "both halves must be non-empty for the disjointness to mean anything");
  assert.deepEqual([...narrow, ...org].sort(), [...wide].sort(),
    "`test:ts` and `test:org` partition `test:all` -- if they do not, one of these three globs has moved "
    + "and the charge is about a population no command runs");
});
