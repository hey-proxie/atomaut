/**
 * The `no-token` and corpus declarations of an entry, checked against what the entry actually reaches.
 */

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { classifyCommand, acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure.ts";
import { jobCapabilities, deriveClosureRequirements, closureRequirementMessage, type ClosureHit } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { testEach } from "../../lib/test-each.ts";
import { startFixtureProject, spell, writeSyntheticMixedModule } from "./acceptance-commands-fixture.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

const REAL_JOB_CAPABILITIES = jobCapabilities("History: full");

function assertWriteOnlyUserIsRunnable(dir: string): void {
  writeSyntheticCacheWriter(dir);
  const entry = join(dir, "consumer.test.mjs");
  writeFileSync(entry, [
    "import { useCache } from \"./cache-writer.mjs\";",
    "useCache();",
  ].join("\n"));
  const result = classifyCommand(`npx tsx --test ${entry}`, { capabilities: REAL_JOB_CAPABILITIES });
  assert.equal(result.verdict, "runnable",
    `expected runnable; got: ${JSON.stringify(result)}`);
}

/**
 * A SYNTHETIC writer shaped like git-fixture-cache.mjs: a module that calls the corpus-root resolver only to choose a location it creates itself (a real
 * `mkdirSync`, at the declared subdirectory), declares that honestly, and never reads pre-existing evidence there.
 * The resolver means two things, reading evidence and choosing a writable location, and the closure walk could only ask one question of a call to it, so a writer is exempt only when its own code writes there.
 * @param dir the directory the writer file is written into
 * @param subdir the subdirectory under runs/ that the writer creates and declares
 */
function writeSyntheticCacheWriter(dir: string, subdir = "synthetic-cache"): string {
  const fixture = join(dir, "cache-writer.mjs");
  writeFileSync(fixture, [
    `// writes: runs/${subdir}`,
    "import { mkdirSync } from \"node:fs\";",
    "import { join } from \"node:path\";",
    `export function useCache() { mkdirSync(join(${spell("runsRo", "ot()")}, "${subdir}"), { recursive: true }); }`,
  ].join("\n"));
  return fixture;
}

test("#731 REGRESSION: an entry that imports a write-only corpus-root user, TWO HOPS deep, classifies "
  + "runnable -- the shape #718's real chain had (a test → a helper → the resolver)", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-writes-"));
  try {
    assertWriteOnlyUserIsRunnable(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertWriteOnlyUserDerivesNothing(dir: string): void {
  const writer = writeSyntheticCacheWriter(dir);
  const hits = deriveClosureRequirements(writer);
  assert.deepEqual(hits, [], `expected no hits; got: ${hits.map(closureRequirementMessage).join("; ")}`);
}

test("#731: a write-only corpus-root user derives NO requirement at all from its own call, now that its "
  + "`// writes:` declaration is verified against a real mkdirSync at the declared path", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-writes-"));
  try {
    assertWriteOnlyUserDerivesNothing(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#731: a file that genuinely reads the corpus is UNAFFECTED -- the fix must not become "
  + "\"never refuse\"; dataset-paths.mjs's own corpus-root definition, reached with no `// writes:` "
  + "declaration at all, still derives `corpus`. A REAL file, deliberately: this is the boundary that "
  + "stops the fix over-reaching, and `rules:gate`/`check-signals`/`corpus:starvation`/`scorer:shortcuts` "
  + "all depend on it staying true", () => {
  const hits = deriveClosureRequirements("packages/lab/src/training/corpus-settled.mjs");
  assert.deepEqual(hits.map((h) => h.requirement), ["corpus"],
    "a real corpus-reading chain must still be caught");
  assert.equal(hits[0].wrongDeclaration, undefined, "no declaration was made here, so none can be wrong");
});

function assertWrongDeclarationNamed(hits: ClosureHit[], requirement: string, message: RegExp): void {
  assert.equal(hits.length, 1);
  assert.equal(hits[0].requirement, requirement);
  assert.equal(hits[0].wrongDeclaration, true);
  assert.match(closureRequirementMessage(hits[0]), message);
}

testEach("#731/#827: a declaration that does not hold is named as WRONG, never silently trusted", [
  {
    name: "#731 `// writes:` claims a write location the file never touches, so it still refuses as corpus",
    prefix: "acceptance-writes-",
    requirement: "corpus",
    message: /declares `\/\/ writes:`.*does not bear out/,
    arrange: (dir: string) => {
      const fixture = join(dir, "wrong-declaration-fixture.mjs");
      writeFileSync(fixture, [
        "// writes: runs/somewhere-this-file-never-touches",
        "export function readsCorpusButClaimsToWrite() {",
        `  const dir = ${spell("runsRo", "ot()")};`,
        "  return dir;",
        "}",
      ].join("\n"));
      return fixture;
    },
  },
  {
    name: "#827 `// no-token:` names a function the entry's OWN code DOES call, so it still refuses as token",
    prefix: "acceptance-token-",
    requirement: "token",
    message: /declares `\/\/ no-token:`.*DOES call/,
    arrange: (dir: string) => {
      writeSyntheticMixedModule(dir, "checkRelease");
      return writeNoTokenConsumer(dir, "import { checkRelease } from \"./mixed-module.mjs\";", "checkRelease();");
    },
  },
], (scenario) => {
  const dir = mkdtempSync(join(tmpdir(), scenario.prefix));
  try {
    const hits = deriveClosureRequirements(scenario.arrange(dir));
    assertWrongDeclarationNamed(hits, scenario.requirement, scenario.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertWriteDeclarationMutationReturnsHit(dir: string): void {
  const writer = writeSyntheticCacheWriter(dir);
  const clean = readFileSync(writer, "utf8");
  assert.match(clean, /^\/\/ writes: runs\/synthetic-cache$/m,
    "sanity: the fixture must actually carry the declaration this test mutates");
  const mutated = clean.replace("// writes: runs/synthetic-cache", "// writes: runs/somewhere-else");
  assert.notEqual(mutated, clean, "the replacement must actually land, or this proves nothing");
  writeFileSync(writer, mutated);
  const hits = deriveClosureRequirements(writer);
  assert.equal(hits.length, 1, `expected the corpus hit to return once the declaration no longer holds; `
    + `got: ${JSON.stringify(hits)}`);
  assert.equal(hits[0].wrongDeclaration, true,
    "the declared path no longer matches what the file's own mkdirSync call actually writes to");
}

test("#731 MUTATION: point a write-only corpus-root user's declared write path at somewhere it does not "
  + "actually write, and its closure hit must return -- proving the exemption is EARNED by the file's own "
  + "code, not granted by the header alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-writes-"));
  try {
    assertWriteDeclarationMutationReturnsHit(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertSafeExportOfMixedModuleIsCharged(dir: string): void {
  writeSyntheticMixedModule(dir, "checkRelease");
  const entry = join(dir, "consumer.test.mjs");
  writeFileSync(entry, [
    "import { safeRender } from \"./mixed-module.mjs\";",
    "safeRender(1);",
  ].join("\n"));
  const hits = deriveClosureRequirements(entry);
  assert.deepEqual(hits.map((h) => h.requirement), ["token"],
    `expected a token hit with no declaration; got: ${hits.map(closureRequirementMessage).join("; ")}`);
}

test("#827 REGRESSION: an entry importing ONLY the safe export of a mixed module is STILL charged token, "
  + "with no declaration -- the exact live shape (board-markdown.test.ts before this row) proving the "
  + "fix below is earned, not merely a walk that stopped looking", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    assertSafeExportOfMixedModuleIsCharged(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertNoTokenEntryDerivesNothing(dir: string): void {
  writeSyntheticMixedModule(dir, "checkRelease");
  const entry = writeNoTokenConsumer(dir, "import { safeRender } from \"./mixed-module.mjs\";", "safeRender(1);");
  const hits = deriveClosureRequirements(entry);
  assert.deepEqual(hits, [], `expected no hits; got: ${hits.map(closureRequirementMessage).join("; ")}`);
}

/**
 * Writes the consumer entry the no-token cases derive from: a `// no-token: checkRelease` header, then the given import and call.
 * @param dir the directory the consumer entry is written into
 * @param importLine the import line the entry carries after its header
 * @param callLine the call line the entry carries after its import
 */
function writeNoTokenConsumer(dir: string, importLine: string, callLine: string): string {
  const entry = join(dir, "consumer.test.mjs");
  writeFileSync(entry, ["// no-token: checkRelease", importLine, callLine].join("\n"));
  return entry;
}

test("#827: an entry that declares `// no-token: <fn>` and genuinely never calls that function derives NO "
  + "requirement at all, even though the module it imports contains a real `gh` spawn elsewhere", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    assertNoTokenEntryDerivesNothing(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertNoTokenReExportTwoHopsIsExempt(dir: string): void {
  writeSyntheticMixedModule(dir, "checkRelease");
  const helper = join(dir, "helper.mjs");
  writeFileSync(helper, [
    "export { safeRender } from \"./mixed-module.mjs\";",
  ].join("\n"));
  const entry = writeNoTokenConsumer(dir, "import { safeRender } from \"./helper.mjs\";", "safeRender(1);");
  const hits = deriveClosureRequirements(entry);
  assert.deepEqual(hits, [], `expected no hits two hops deep; got: ${hits.map(closureRequirementMessage).join("; ")}`);
}

test("#827: `// no-token:` is checked ONCE against the entry, not per-file -- an entry TWO HOPS from the "
  + "risky module, through a pure re-export, is exempted the same way", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    assertNoTokenReExportTwoHopsIsExempt(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertEarnedExemptionIsLostOnCall(dir: string): void {
  writeSyntheticMixedModule(dir, "checkRelease");
  const entry = join(dir, "consumer.test.mjs");
  const clean = [
    "// no-token: checkRelease",
    "import { safeRender, checkRelease } from \"./mixed-module.mjs\";",
    "safeRender(1);",
  ].join("\n");
  writeFileSync(entry, clean);
  assert.deepEqual(deriveClosureRequirements(entry), [], "sanity: the clean fixture must be exempt first");
  const mutated = `${clean}\ncheckRelease();\n`;
  assert.notEqual(mutated, clean, "the mutation must actually land, or this proves nothing");
  writeFileSync(entry, mutated);
  const hits = deriveClosureRequirements(entry);
  assert.equal(hits.length, 1, `expected the token hit to return; got: ${JSON.stringify(hits)}`);
  assert.equal(hits[0].wrongDeclaration, true);
}

test("#827 MUTATION: an entry that genuinely earns its exemption, then edited to also call the risky "
  + "function, must lose it -- proving the exemption is EARNED by the entry's own code, not granted by "
  + "the header alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    assertEarnedExemptionIsLostOnCall(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#827: removing every runnable command from a body must still not report success -- #826's own rule, "
  + "unaffected by this row's declaration mechanism (a REFUSED-only report is its own state, never `ok`)", () => {
  const body = "Closes #1\nAcceptance: npm test\n";
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, false, "a whole-suite command naming no file must still fail the job");
});
