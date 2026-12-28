/**
 * Which files the corpus scan charges: code and not text, and the note when no parser is available.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { closureRequirementMessage, createClosureMemo, deriveClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { present } from "../../lib/present.ts";
import { CORPUS_FN, spell, startFixtureProject, temporaryFixture } from "./acceptance-commands-fixture.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

/**
 * The second reader's name, spelled by concatenation for the same reason. `corpus-readers-are-guarded.test.ts`
 * scans every file for this name followed by `(`, so a literal would make this file a corpus-reading candidate.
 */
const DERIVED_FN = spell("dataset", "Root");

test("#967: importing a module for a CONSTANT is not charged, though the module defines a corpus reader", () => {
  const directory = temporaryFixture({
    "paths.mjs": 'export const REPO_ROOT = "/somewhere";\n'
      + `export function ${CORPUS_FN}() { return REPO_ROOT; }\n`
      + `export function ${DERIVED_FN}() { return ${CORPUS_FN}() + "/subdir"; }\n`,
    "entry.test.ts": 'import { REPO_ROOT } from "./paths.mjs";\nconst x = REPO_ROOT;\nvoid x;\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(directory, "entry.test.ts")), [],
      "the module's top level is one constant; its corpus calls are inside function bodies and an import "
      + "runs none of them");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#967 THE DEFINITION LINE: a signature is top-level text, so blanking bodies alone was not enough", () => {
  const directory = temporaryFixture({
    "defines.mjs": `export const SIZE = 1;\nexport function ${CORPUS_FN}() {}\n`,
    "entry.test.ts": 'import { SIZE } from "./defines.mjs";\nvoid SIZE;\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(directory, "entry.test.ts")), [],
      "the only occurrence is the declaration's own signature, and the importer never named it");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertImportedReaderIsCharged(directory: string): void {
  const hits = deriveClosureRequirements(join(directory, "entry.test.ts"));
  assert.equal(hits.length, 1, `expected the imported reader to be charged: ${JSON.stringify(hits)}`);
  assert.equal(hits[0].requirement, "corpus");
}

test("#967: importing the READER ITSELF is charged -- calling it is what needs the corpus", () => {
  const directory = temporaryFixture({
    "defines.mjs": `export function ${CORPUS_FN}() { return 1; }\n`,
    "entry.test.ts": `import { ${CORPUS_FN} } from "./defines.mjs";\nvoid ${CORPUS_FN};\n`,
  });
  try {
    assertImportedReaderIsCharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertTopLevelCallIsCharged(directory: string): void {
  const hits = deriveClosureRequirements(join(directory, "entry.test.ts"));
  assert.equal(hits.length, 1, `expected the top-level call to be charged: ${JSON.stringify(hits)}`);
  assert.equal(hits[0].requirement, "corpus");
  assert.ok(hits[0].file.endsWith("eager.mjs"));
}

test("#967 BOTH DIRECTIONS: a module whose TOP LEVEL calls it is still charged", () => {
  const directory = temporaryFixture({
    "eager.mjs": `export function ${CORPUS_FN}() { return 1; }\nexport const ROOT = ${CORPUS_FN}();\n`,
    "entry.test.ts": 'import { ROOT } from "./eager.mjs";\nvoid ROOT;\n',
  });
  try {
    assertTopLevelCallIsCharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertOwnTextCorpusReadIsCharged(file: string): void {
  const hits = deriveClosureRequirements(file);
  const corpus = hits.find((hit) => hit.requirement === "corpus");
  assert.ok(corpus, `${file} is no longer charged for the corpus, and it genuinely reads it`);
  const lastPathSegment = present(file.split("/").pop(), "the last path segment of the corpus file");
  assert.ok(corpus.file.endsWith(lastPathSegment),
    "and it must be charged at its OWN text, not through an import");
}

test("#967 BOTH DIRECTIONS: a test that reads the corpus in its OWN text is still refused", () => {
  for (const file of ["packages/lab/src/dataset-paths.test.ts",
    "packages/lab/src/packaging/lab-fetch-paths.test.ts"]) {
    assertOwnTextCorpusReadIsCharged(file);
  }
});

test("#967: a template literal full of braces does not confuse the scan -- why this parses rather than matches", () => {
  const directory = temporaryFixture({
    "tricky.mjs": "export const SHAPE = `a { b ${1} c`;\nexport const RE = /[{]/;\n"
      + `export function ${CORPUS_FN}() { return 1; }\n`,
    "entry.test.ts": 'import { SHAPE } from "./tricky.mjs";\nvoid SHAPE;\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(directory, "entry.test.ts")), [],
      "the braces inside the template literal and the regex are not code structure, and the parser knows it");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertStringMentionReadsNothing(directory: string): void {
  const mention = spell("runsRo", "ot()");
  const entry = join(directory, "reason-string.test.mjs");
  writeFileSync(entry, [
    `const reason = "resolves under ${mention} -- not a gate";`,
    "const note = `" + mention + " is a sentence`;",
    "export { reason, note };",
  ].join("\n"));
  assert.deepEqual(deriveClosureRequirements(entry), [],
    "a sentence that names the call inside a string reads nothing, so it derives no requirement");
}

test("#1327: a file whose ONLY `runsRoot(` is inside a quoted string or a template with no substitution is NOT charged `corpus`", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    assertStringMentionReadsNothing(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertRealCallIsCharged(directory: string): void {
  const entry = join(directory, "real-call.test.mjs");
  writeFileSync(entry, `const root = ${spell("runsRo", "ot()")};\nexport { root };\n`);
  assert.deepEqual(deriveClosureRequirements(entry).map((h) => h.requirement), ["corpus"]);
}

test("#1327 CONTROL: a real `runsRoot()` call is still charged `corpus` -- the same text as code, not as a string", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    assertRealCallIsCharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertEnvironmentOverrideIsCharged(directory: string): void {
  const entry = join(directory, "env-override.test.mjs");
  writeFileSync(entry, `const override = process.env["${spell("A11Y_RUNS_", "ROOT")}"];\nexport { override };\n`);
  assert.deepEqual(deriveClosureRequirements(entry).map((h) => h.requirement), ["corpus"],
    "an env-var read is a real read spelled as a string; blanking string content must not let it through");
}

test("#1327 CONTROL: the env-var spelling of the corpus override is still charged, even written as a string literal", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    assertEnvironmentOverrideIsCharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertTemplateSubstitutionIsCharged(directory: string): void {
  const entry = join(directory, "template-substitution.test.mjs");
  writeFileSync(entry, "export const where = `the root is ${" + spell("runsRo", "ot()") + "} and runsRoot() is prose`;\n");
  assert.deepEqual(deriveClosureRequirements(entry).map((h) => h.requirement), ["corpus"]);
}

test("#1327: a `${ runsRoot() }` substitution inside a template literal is code and stays charged, while the prose around it is not", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-strings-"));
  try {
    assertTemplateSubstitutionIsCharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/** A run with no parser, where the scan falls back to the whole text and so charges the sentences #1327 exempts. */
const NO_PARSER = { typescript: null, rejected: "no `typescript` with the JS compiler API was usable: add it with `pnpm add -D typescript` (5 or 6). Rejected: the project (`/scratch`): Cannot find module 'typescript'" };

function assertNoParserFallbackIsNoted(directory: string): void {
  const entry = join(directory, "reason-string.test.mjs");
  writeFileSync(entry, `const reason = "resolves under ${spell("runsRo", "ot()")} -- not a gate";\nexport { reason };\n`);
  const hits = deriveClosureRequirements(entry, createClosureMemo({ parser: NO_PARSER }));
  assert.deepEqual(hits.map((h) => h.requirement), ["corpus"], "the fallback over-charges: that is the documented safe direction");
  assert.equal(hits[0].noParser, NO_PARSER.rejected);
  const message = closureRequirementMessage(hits[0]);
  assert.match(message, /FALLBACK full-text scan/);
  assert.match(message, /may not be a finding about this file/);
  assert.ok(message.includes(NO_PARSER.rejected), message);
  assert.deepEqual(deriveClosureRequirements(entry), [], "CONTROL: the same file with a parser is not charged (#1327)");
}

test("#1340: a `runsRoot()` sentence in a string, scanned with no parser, is charged `corpus` AND the message names the fallback and why", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-noparser-"));
  try {
    assertNoParserFallbackIsNoted(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertParserHitHasNoNote(directory: string): void {
  const entry = join(directory, "real-call.test.mjs");
  writeFileSync(entry, `const root = ${spell("runsRo", "ot()")};\nexport { root };\n`);
  const [hit] = deriveClosureRequirements(entry);
  assert.equal(hit.requirement, "corpus");
  assert.equal(hit.noParser, undefined);
  assert.doesNotMatch(closureRequirementMessage(hit), /FALLBACK/);
  const tokenEntry = join(directory, "spawns-gh.test.mjs");
  writeFileSync(tokenEntry, `import { execFileSync } from "node:child_process";\n${spell('execFileSyn', 'c("gh"')}, ["api", "user"]);\n`);
  const tokenHits = deriveClosureRequirements(tokenEntry, createClosureMemo({ parser: NO_PARSER }));
  assert.deepEqual(tokenHits.map((h) => h.requirement), ["token"]);
  assert.equal(tokenHits[0].noParser, undefined, "token reads the text whole with or without a parser, so the note would be false there");
}

test("#1340 CONTROL: a hit found WITH a parser carries no fallback note, and neither does a `token` hit found without one", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-noparser-"));
  try {
    assertParserHitHasNoNote(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertScopeTextsAreShared(directory: string): void {
  const memo = createClosureMemo();
  deriveClosureRequirements(join(directory, "first.test.ts"), memo);
  deriveClosureRequirements(join(directory, "second.test.ts"), memo);
  const moduleReadings = memo.scopes.keys().filter((key) => key.includes(join(directory, "constants.mjs"))).toArray();
  assert.equal(moduleReadings.length, 2, "CONTROL: the module is read once for each set of names");
  for (const { scope, codeScope } of memo.scopes.values()) assert.ok(memo.texts.has(scope) && memo.texts.has(codeScope), "a text held outside the shared table is a copy per reading");
}

test("HEY-459: each text of a scope the memo keeps goes through its shared table", () => {
  const directory = temporaryFixture({
    "constants.mjs": 'export const FIRST = "first";\nexport const SECOND = 2;\n',
    "first.test.ts": 'import { FIRST } from "./constants.mjs";\nvoid FIRST;\n',
    "second.test.ts": 'import { SECOND } from "./constants.mjs";\nvoid SECOND;\n',
  });
  try {
    assertScopeTextsAreShared(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
