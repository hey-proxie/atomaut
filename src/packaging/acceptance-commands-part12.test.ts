/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 12) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { acceptanceReport } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { extractAcceptanceSection } from "../acceptance-commands/suite-and-checkout-commands.ts";
import {
  hasFullHistoryDeclaration, jobCapabilities, deriveClosureRequirements,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  CORPUS_FN, DERIVED_FN, FIXTURE_PROJECT, HISTORY_CMD, LAUNCH_DIRECTORY, fixtureProjectFiles,
  refusedFixture, tempFixture, trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

/**
 * THE BOUNDARY, and it is #516's rather than a convenience. I wrote this test asserting the opposite
 * first -- "the rule is about a section examining nothing, not about the word Acceptance" -- and the
 * suite refused it, correctly.
 *
 * `Refutation:` is OPTIONAL, and this repo's own rule tells authors to declare `npm run mutate` there,
 * which the classifier refuses BY DESIGN: mutate's exit 0 means the guard BITES, while `Refutation:`
 * reads success as a non-zero exit, so running it would invert the verdict. A rule that failed a section
 * for executing nothing would refuse the body the tree itself asks the author to write.
 *
 * An Acceptance section has no such case: every refusal there is a capability this job lacks.
 */
test("THE BOUNDARY: a REFUTATION section that executed nothing does NOT fail -- the tree tells authors "
  + "to declare a command it refuses by design there, and refusing their body for obeying it is worse", () => {
  const caps = { history: false, token: false, fleet: false, corpus: false };
  const fixture = refusedFixture();
  try {
    const report = acceptanceReport(
      'Acceptance:\nnode -e "process.exit(0)"\n'
      + `Refutation:\nnpx tsx --test ${fixture.path}\n`, () => 0,
      { capabilities: caps });
    assert.ok(report.lines.some((line) => /REFUSED/.test(line)), "the positive control: the Refutation line really was refused");
    assert.equal(report.ok, true);
    assert.ok(!report.lines.some((line) => /EXECUTED NOTHING/.test(line)));
  } finally {
    fixture.cleanup();
  }
});

test("#967: importing a module for a CONSTANT is not charged, though the module defines a corpus reader", () => {
  const dir = tempFixture({
    "paths.mjs": 'export const REPO_ROOT = "/somewhere";\n'
      + `export function ${CORPUS_FN}() { return REPO_ROOT; }\n`
      + `export function ${DERIVED_FN}() { return ${CORPUS_FN}() + "/subdir"; }\n`,
    "entry.test.ts": 'import { REPO_ROOT } from "./paths.mjs";\nconst x = REPO_ROOT;\nvoid x;\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(dir, "entry.test.ts")), [],
      "the module's top level is one constant; its corpus calls are inside function bodies and an import "
      + "runs none of them");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#967 THE DEFINITION LINE: a signature is top-level text, so blanking bodies alone was not enough", () => {
  // `export function <fn>() {` sits at the module top level and matches a call-shaped pattern exactly as a
  // real call does. Measured: with bodies blanked but signatures kept, a constant-only import was still
  // charged at `dataset-paths.mjs:93`, the definition. Nothing in a function declaration executes at import
  // beyond binding a name, so a declaration the importer did not ask for is blanked WHOLE.
  //
  // The body here is EMPTY, so the signature is the only occurrence left to match — if this passes with a
  // body-only rule it would be proving nothing.
  const dir = tempFixture({
    "defines.mjs": `export const SIZE = 1;\nexport function ${CORPUS_FN}() {}\n`,
    "entry.test.ts": 'import { SIZE } from "./defines.mjs";\nvoid SIZE;\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(dir, "entry.test.ts")), [],
      "the only occurrence is the declaration's own signature, and the importer never named it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#967: importing the READER ITSELF is charged -- calling it is what needs the corpus", () => {
  // The other side of the same rule, and the one that keeps it honest: an import that names the function
  // is asking to call it, so its body counts. `corpus-settled.mjs` is the real instance — it imports
  // `datasetRoot` from `dataset-paths.mjs` and calls it, while its own text names the reader only in a
  // comment. A rule of "the module's top level, full stop" reported it as needing nothing, and this file's
  // own #731 boundary test caught that.
  const dir = tempFixture({
    "defines.mjs": `export function ${CORPUS_FN}() { return 1; }\n`,
    "entry.test.ts": `import { ${CORPUS_FN} } from "./defines.mjs";\nvoid ${CORPUS_FN};\n`,
  });
  try {
    const hits = deriveClosureRequirements(join(dir, "entry.test.ts"));
    assert.equal(hits.length, 1, `expected the imported reader to be charged: ${JSON.stringify(hits)}`);
    assert.equal(hits[0].requirement, "corpus");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#967 BOTH DIRECTIONS: a module whose TOP LEVEL calls it is still charged", () => {
  const dir = tempFixture({
    "eager.mjs": `export function ${CORPUS_FN}() { return 1; }\nexport const ROOT = ${CORPUS_FN}();\n`,
    "entry.test.ts": 'import { ROOT } from "./eager.mjs";\nvoid ROOT;\n',
  });
  try {
    const hits = deriveClosureRequirements(join(dir, "entry.test.ts"));
    assert.equal(hits.length, 1, `expected the top-level call to be charged: ${JSON.stringify(hits)}`);
    assert.equal(hits[0].requirement, "corpus");
    assert.ok(hits[0].file.endsWith("eager.mjs"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#967 BOTH DIRECTIONS: a test that reads the corpus in its OWN text is still refused", () => {
  // The real files, not a fixture: these two are charged at their own line, never via an import, so the
  // change cannot have quietly exempted them. This is the row's second acceptance bullet.
  for (const file of ["packages/lab/src/dataset-paths.test.ts",
    "packages/lab/src/packaging/lab-fetch-paths.test.ts"]) {
    // Repo-relative, exactly as BOARD_STYLE_FIXTURE above is: the walk resolves against the cwd the
    // suite runs in, which is the repository root.
    const hits = deriveClosureRequirements(file);
    const corpus = hits.find((hit) => hit.requirement === "corpus");
    assert.ok(corpus, `${file} is no longer charged for the corpus, and it genuinely reads it`);
    assert.ok(corpus!.file.endsWith(file.split("/").pop()!),
      "and it must be charged at its OWN text, not through an import");
  }
});

test("#967: a template literal full of braces does not confuse the scan -- why this parses rather than matches", () => {
  // The failure a hand-rolled brace matcher fails WITH, and the reason `ts.createSourceFile` earns its
  // import: unbalanced braces inside a template literal and a regex literal. A matcher that miscounts here
  // blanks the wrong span, and it fails in the direction that looks like success -- the file reads clean.
  const dir = tempFixture({
    "tricky.mjs": "export const SHAPE = `a { b ${1} c`;\nexport const RE = /[{]/;\n"
      + `export function ${CORPUS_FN}() { return 1; }\n`,
    "entry.test.ts": 'import { SHAPE } from "./tricky.mjs";\nvoid SHAPE;\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(dir, "entry.test.ts")), [],
      "the braces inside the template literal and the regex are not code structure, and the parser knows it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1035 ACCEPTANCE: a bare `History: full` INSIDE the section leaves the real command intact", () => {
  const body = `## Acceptance\n\nHistory: full\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  const section = extractAcceptanceSection(body);
  assert.equal(section.kind, "commands");
  assert.deepEqual((section as { commands: string[] }).commands, [HISTORY_CMD],
    "the fenced command must survive -- it used to be dropped entirely, because the prose line both "
    + "became the command and terminated the scan on the blank line after it");
});

test("#1035: and the declaration is still HONOURED there -- skipped, not refused, because it is "
  + "position-independent by design", () => {
  const body = `## Acceptance\n\nHistory: full\n\n\`\`\`bash\n${HISTORY_CMD}\n\`\`\`\n`;
  assert.equal(hasFullHistoryDeclaration(body), true);
  assert.equal(jobCapabilities(body).history, true,
    "honouring it wherever it lands is the behaviour the author already expects; refusing the placement "
    + "would be a second rule to remember for a line that needs none");
});
