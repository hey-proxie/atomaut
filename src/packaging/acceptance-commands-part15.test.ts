/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 15) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { classifyCommand } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  deriveClosureRequirements,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  FIXTURE_PROJECT, HAND_RUN_GH, LAUNCH_DIRECTORY, NO_CAPABILITIES, TOOL_SRC, WITH_TOKEN,
  calibrate, corpusHits, deriveWithHeaders, fixtureProjectFiles, reader, spell, tempFixture,
  trackInGit, writeProject,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("HEY-193 ACCEPTANCE: a declaration in a block-comment header is READ, and exempts", () => {
  for (const headers of [
    ["/**", " * no-token: checkRelease -- every input here is injected", " */"],
    ["/** no-token: checkRelease -- every input here is injected */"],
    ["/** no-token: checkRelease */"],
    ["/* no-token: checkRelease */"],
  ]) {
    const { hits, messages } = deriveWithHeaders(headers);
    assert.deepEqual(hits, [], `${JSON.stringify(headers)} must exempt; got ${messages.join("; ")}`);
  }
});

test("HEY-193: a block-comment declaration is VERIFIED, not trusted -- naming a function the entry calls is wrong at its line", () => {
  const { hits } = deriveWithHeaders(["/**", " * no-token: checkRelease", " */"],
    ["import { checkRelease } from \"./mixed-module.mjs\";", `${spell("chec", "kRelease")}();`]);
  assert.equal(hits.length, 1, `got ${JSON.stringify(hits)}`);
  assert.equal(hits[0].requirement, "token");
  assert.equal(hits[0].wrongDeclaration, true);
  assert.equal(hits[0].line, 2);
});

test("HEY-193: a block line that starts like a declaration and cannot be read is REFUSED, never ignored", () => {
  const malformed = [
    " * no-token: checkRelease because the inputs are injected",
    " * No-Token: checkRelease",
    "   * no-token: checkRelease",
    "/** no-token: */",
    "/** no-token: checkRelease -- injected */ call();",
  ];
  const refused = malformed.map((line) => deriveWithHeaders(["/**", line, " */"]));
  assert.deepEqual(refused.map(({ hits }) => hits.map((h) => [h.requirement, h.line, h.malformedDeclaration])), malformed.map(() => [["token", 2, true]]));
  assert.deepEqual(refused.map(({ messages }) => /consumer\.test\.mjs:2 .*not a `\/\/ no-token:` declaration/.test(messages[0])), malformed.map(() => true));
});

test("HEY-193 CONTROL: a JSDoc line that only mentions the word is the ordinary charge, neither read nor refused", () => {
  const hits = deriveWithHeaders(["/**", " * the no-token: header is read below", " */"]).hits;
  assert.deepEqual(hits.map((h) => [h.requirement, h.malformedDeclaration, h.wrongDeclaration]), [["token", undefined, undefined]]);
});

test("HEY-193: the real block-comment headers of ticket-text.test.ts and hook-repo-file-route.test.ts derive no token requirement", () => {
  for (const file of [join(TOOL_SRC, "mcp", "ticket-text.test.ts"), join(TOOL_SRC, "ticket-mode", "hook-repo-file-route.test.ts")]) {
    assert.match(readFileSync(file, "utf8"), /^(?:\/\*\*|[ \t]*\*)[ \t]*no-token\b/im, `the premise: ${file} declares in a block comment`);
    assert.deepEqual(deriveClosureRequirements(file).filter((hit) => hit.requirement === "token"), []);
  }
});

test("#1636 ACCEPTANCE: a test importing only a pure function is NOT charged, though its module imports a corpus "
  + "reader that only an entry-guarded main() uses", () => {
  const dir = tempFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": calibrate(),
    "entry.test.ts": 'import { pure } from "./calibrate.mjs";\nvoid pure([]);\n',
  });
  try {
    assert.deepEqual(deriveClosureRequirements(join(dir, "entry.test.ts")), [],
      "nothing the test runs reaches readCorpus: the import binds it, and only main() -- which an import never runs -- calls it");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1636 CONTROL: importing a function whose body calls the reader IS charged, through one more import", () => {
  const dir = tempFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": calibrate("export function usesReader() { return readCorpus(); }\n"),
    "entry.test.ts": 'import { usesReader } from "./calibrate.mjs";\nvoid usesReader;\n',
  });
  try {
    const hits = corpusHits(join(dir, "entry.test.ts"));
    assert.equal(hits.length, 1, `expected the reached reader to be charged: ${JSON.stringify(hits)}`);
    assert.ok(hits[0].file.endsWith("reader.mjs"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1636 CONTROL: a local helper that a reached body calls is followed too -- reachability never under-charges "
  + "a read two calls down", () => {
  const dir = tempFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": calibrate("function helper() { return readCorpus(); }\nexport function viaHelper() { return helper(); }\n"),
    "entry.test.ts": 'import { viaHelper } from "./calibrate.mjs";\nvoid viaHelper;\n',
  });
  try {
    assert.equal(corpusHits(join(dir, "entry.test.ts")).length, 1, "viaHelper -> helper -> readCorpus reads the corpus");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1636 CONTROL: a module whose TOP LEVEL reaches the reader -- through a local function -- is charged on any "
  + "import, because an import runs the top level", () => {
  const dir = tempFixture({
    "reader.mjs": reader(),
    "calibrate.mjs": 'import { readCorpus } from "./reader.mjs";\nexport function pure(rows) { return rows; }\n'
      + "function warm() { return readCorpus(); }\nexport const WARM = warm();\n",
    "entry.test.ts": 'import { pure } from "./calibrate.mjs";\nvoid pure;\n',
  });
  try {
    assert.equal(corpusHits(join(dir, "entry.test.ts")).length, 1, "WARM = warm() runs at import and reaches readCorpus");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1636: a module reached by two imports keeps the UNION of what each reaches -- the order they are met in "
  + "cannot hide a read", () => {
  for (const order of [["a", "b"], ["b", "a"]]) {
    const imports = { a: 'import { pure } from "./a.mjs";\n', b: 'import { usesReader } from "./b.mjs";\n' };
    const dir = tempFixture({
      "reader.mjs": reader(),
      "a.mjs": calibrate(),
      "b.mjs": 'import { readCorpus } from "./reader.mjs";\nexport function usesReader() { return readCorpus(); }\n',
      "entry.test.ts": order.map((key) => imports[key as "a" | "b"]).join("") + "void pure;\nvoid usesReader;\n",
    });
    try {
      assert.equal(corpusHits(join(dir, "entry.test.ts")).length, 1, `imports met in order ${order.join(", ")}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});

test("#2099: a bare `gh` command is REFUSED for `token`, not classified runnable -- the job knows it has no "
  + "credential and the classifier now asks", () => {
  const verdict = classifyCommand(HAND_RUN_GH, { capabilities: NO_CAPABILITIES });
  assert.equal(verdict.verdict, "refused");
  assert.match(String(verdict.reason), /needs `token`/);
  // FOLLOWABLE: the refusal names the way out, per #1116. A message that states the fault without the
  // remedy is the shape that made an author learn `// no-token:` existed only by misusing it.
  assert.match(String(verdict.reason), /Hand-run:/);
});

test("#2099 CONTROL: the SAME command against a job that HAS a token is runnable -- the refusal is about this "
  + "job's credential, never about `gh` being unwelcome", () => {
  assert.deepEqual(classifyCommand(HAND_RUN_GH, { capabilities: WITH_TOKEN }), { verdict: "runnable" });
  // And the default (`FULL_CAPABILITIES`, #510's back-compatibility rule) is unchanged for every caller
  // that never mentions capabilities.
  assert.deepEqual(classifyCommand(HAND_RUN_GH), { verdict: "runnable" });
});

test("#2099 CONTROL: a command that merely CONTAINS `gh` is not a `gh` command -- the check reads the first "
  + "real token, never a substring (#1860's own lesson)", () => {
  for (const command of [
    "node packages/agent-org/src/high-water.mjs",
    "npx tsx --test packages/lab/src/packaging/gh-something.test.ts",
    "npm run lint -- --rule gh",
  ]) {
    // `runnable` rather than merely "not refused for token": a weaker assertion would pass if the
    // command were refused for some OTHER reason, which is the same green for the opposite fact.
    assert.deepEqual(classifyCommand(command, { capabilities: NO_CAPABILITIES }), { verdict: "runnable" },
      `${command} is not a gh invocation`);
  }
});
