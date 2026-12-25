/**
 * Test files named on a command line, each checked for the capability it needs.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCommand, unmetCommandClosureRequirements } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { unmetCommandRequirements } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import { startFixtureProject, REAL_FILE, writeSyntheticMixedModule, NO_CAPABILITIES } from "./acceptance-commands-fixture.ts";
import type { FileNamingSpelling, MaybeReasonedVerdict } from "./named-test-files.types.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

/** The fixture project's file that reaches the corpus and declares nothing; it exists, so the existence check passes. */
const CORPUS_FILE = "packages/alpha/src/reads-corpus.test.ts";

/** Its `--config` file is not a test, and charging a command for it would refuse every named row. */
const RSTEST = "npx rstest run --config scripts/rstest/rstest.config.ts";

/**
 * The command that runs one test file with rstest.
 * @param file the path of the test file
 */
const rstestIncludeCommand = (file: string) => `npx rstest run --include ${file}`;

/** Every spelling of "run this one file" that this repo's rows, scripts and CI use. The capability gate reads the files each spelling names, not the runner's name, so every spelling is refused alike. */
const NAMING_SPELLINGS: Record<string, FileNamingSpelling> = {
  "rstest --include": (file) => `${RSTEST} --include ${file}`,
  "rstest --include=": (file) => `npx rstest run --include=${file}`,
  "assert-glob-not-empty --runner=rstest": (file) =>
    `node packages/guards/src/assert-glob-not-empty.mjs "${file}" --min=1 --run --runner=rstest`,
  "tsx --test (the regression control)": (file) => `npx tsx --test ${file}`,
};

function assertCorpusRefusedInSpelling(spelling: string, commandLine: string): void {
  const unmet = unmetCommandClosureRequirements(commandLine, NO_CAPABILITIES);
  assert.equal(unmet.length, 1, `${spelling}: expected one refusal, got ${JSON.stringify(unmet)}`);
  assert.equal(unmet[0].requirement, "corpus", spelling);
  assert.match(unmet[0].message, /^reads-corpus\.test\.ts requires corpus via /, spelling);
  const verdict = classifyCommand(commandLine, { capabilities: NO_CAPABILITIES });
  assert.equal(verdict.verdict, "refused", spelling);
  assert.match(String((verdict as MaybeReasonedVerdict).reason),
    /needs `corpus`, which this job does not have -- reads-corpus\.test\.ts requires corpus/,
    spelling);
}

test("#2221 THE CONTROL THIS ROW EXISTS FOR: a corpus-requiring file is REFUSED in every spelling that "
  + "names it, with a message naming the FILE and the REQUIREMENT -- not merely a non-empty list", () => {
  assert.equal(unmetCommandClosureRequirements("npm test", NO_CAPABILITIES).length, 1,
    "positive control: the suite spelling already refuses on `corpus` -- the population is not empty");
  for (const [spelling, command] of Object.entries(NAMING_SPELLINGS)) {
    assertCorpusRefusedInSpelling(spelling, command(CORPUS_FILE));
  }
});

test("#2221 THE SAME FILE, THE SAME COMMAND, once the job HAS the capability: nothing unmet -- the refusal "
  + "tracked the capability, not the spelling", () => {
  const withCorpus = { ...NO_CAPABILITIES, corpus: true };
  for (const [spelling, command] of Object.entries(NAMING_SPELLINGS)) {
    assert.deepEqual(unmetCommandClosureRequirements(command(CORPUS_FILE), withCorpus), [], spelling);
  }
});

test("#2221: `--config <file>` names a file that exists and is no test -- it is NOT read as one", () => {
  assert.deepEqual(unmetCommandClosureRequirements(`${RSTEST} --include ${REAL_FILE}`, NO_CAPABILITIES), []);
  assert.deepEqual(unmetCommandRequirements(`${RSTEST} --include ${REAL_FILE}`, NO_CAPABILITIES), []);
});

function assertEveryNamedFileReported(directory: string): void {
  writeSyntheticMixedModule(directory, "checkRelease");
  const needy = ["a.test.mjs", "b.test.mjs"].map((name) => {
    const entry = join(directory, name);
    writeFileSync(entry, "import { safeRender } from \"./mixed-module.mjs\";\nsafeRender(1);\n");
    return entry;
  });
  const unmet = unmetCommandClosureRequirements(`npx rstest run --include ${needy.join(" ")}`,
    NO_CAPABILITIES);
  assert.deepEqual(unmet.map((u) => u.message.split(" ", 1)[0]), ["a.test.mjs", "b.test.mjs"]);
  assert.equal(unmetCommandClosureRequirements("npm test", NO_CAPABILITIES).length, 1,
    "the whole-suite command still reports ONE refusal");
}

test("#2221: a NAMED command reports EVERY file it names; the suite short-circuits on the first -- exactly "
  + "the split the comment in the loop states", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-2221-"));
  try {
    assertEveryNamedFileReported(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertDeclarationSuppressesOnlyDeclared(directory: string): void {
  writeSyntheticMixedModule(directory, "checkRelease");
  const body = "import { safeRender } from \"./mixed-module.mjs\";\nsafeRender(1);\n";
  const undeclared = join(directory, "undeclared.test.mjs");
  const declared = join(directory, "declared.test.mjs");
  writeFileSync(undeclared, body);
  writeFileSync(declared, `// no-token: checkRelease\n${body}`);
  assert.deepEqual(
    unmetCommandClosureRequirements(rstestIncludeCommand(undeclared), NO_CAPABILITIES).map((u) => u.requirement),
    ["token"], "the undeclared file needs a token and says so");
  assert.deepEqual(unmetCommandClosureRequirements(rstestIncludeCommand(declared), NO_CAPABILITIES), []);
}

test("#2221: a `// no-token:` declaration STILL suppresses it for a named file, and the same file with no "
  + "declaration is refused -- #827's mechanism is the author's answer and this row does not touch it", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-2221-"));
  try {
    assertDeclarationSuppressesOnlyDeclared(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertRequiresHeaderChargedForRstest(directory: string): void {
  const file = join(directory, "needs-history.test.mjs");
  writeFileSync(file, "// requires: history\nexport {};\n");
  assert.deepEqual(unmetCommandRequirements(`npx rstest run --include ${file}`, NO_CAPABILITIES),
    [{ requirement: "history", files: [file] }]);
  assert.deepEqual(
    unmetCommandRequirements(`npx rstest run --include ${file}`, { ...NO_CAPABILITIES, history: true }), []);
}

test("#2221: a header-declared `// requires:` is charged for a named rstest file too", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-2221-"));
  try {
    assertRequiresHeaderChargedForRstest(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#2221: a command that names no test file is still never inspected, and one that names a file which "
  + "does not exist is skipped rather than throwing -- `testFileArgumentsResolve` owns that question", () => {
  assert.deepEqual(unmetCommandClosureRequirements("npm run lint", NO_CAPABILITIES), []);
  const elsewhere = CORPUS_FILE.replace("/src/", "/src/training/");
  assert.equal(existsSync(elsewhere), false, "the control's path must not exist, or it proves nothing");
  assert.deepEqual(unmetCommandClosureRequirements(`npx rstest run --include ${elsewhere}`, NO_CAPABILITIES), [],
    "a path that does not exist reads 0 for a reason that is NOT the hole -- the row's own first probe");
});
