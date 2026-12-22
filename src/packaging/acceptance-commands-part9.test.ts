/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 9) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acceptanceReport } from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  deriveClosureRequirements, closureRequirementMessage,
} from "../acceptance-commands/command-classes-and-declarations.ts";
import { testEach } from "../lib/test-each.ts";

import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, fixtureProjectFiles, spell, trackInGit,
  writeNoTokenConsumer, writeProject, writeSyntheticCacheWriter, writeSyntheticMixedModule,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

// A declaration that does not hold is named as WRONG, never silently trusted or overridden, and the refusal points at
// the bad declaration rather than a generic one. The two cases differ only in what the entry's own code does.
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
    assert.equal(hits.length, 1);
    assert.equal(hits[0].requirement, scenario.requirement);
    assert.equal(hits[0].wrongDeclaration, true);
    assert.match(closureRequirementMessage(hits[0]), scenario.message);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#731 MUTATION: point a write-only corpus-root user's declared write path at somewhere it does not "
  + "actually write, and its closure hit must return -- proving the exemption is EARNED by the file's own "
  + "code, not granted by the header alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-writes-"));
  try {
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
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#827 REGRESSION: an entry importing ONLY the safe export of a mixed module is STILL charged token, "
  + "with no declaration -- the exact live shape (board-markdown.test.ts before this row) proving the "
  + "fix below is earned, not merely a walk that stopped looking", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    writeSyntheticMixedModule(dir, "checkRelease");
    const entry = join(dir, "consumer.test.mjs");
    writeFileSync(entry, [
      "import { safeRender } from \"./mixed-module.mjs\";",
      "safeRender(1);",
    ].join("\n"));
    const hits = deriveClosureRequirements(entry);
    assert.deepEqual(hits.map((h) => h.requirement), ["token"],
      `expected a token hit with no declaration; got: ${hits.map(closureRequirementMessage).join("; ")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#827: an entry that declares `// no-token: <fn>` and genuinely never calls that function derives NO "
  + "requirement at all, even though the module it imports contains a real `gh` spawn elsewhere", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    writeSyntheticMixedModule(dir, "checkRelease");
    const entry = writeNoTokenConsumer(dir, "import { safeRender } from \"./mixed-module.mjs\";", "safeRender(1);");
    const hits = deriveClosureRequirements(entry);
    assert.deepEqual(hits, [], `expected no hits; got: ${hits.map(closureRequirementMessage).join("; ")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#827: `// no-token:` is checked ONCE against the entry, not per-file -- an entry TWO HOPS from the "
  + "risky module, through a pure re-export, is exempted the same way", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    writeSyntheticMixedModule(dir, "checkRelease");
    const helper = join(dir, "helper.mjs");
    writeFileSync(helper, [
      "export { safeRender } from \"./mixed-module.mjs\";",
    ].join("\n"));
    const entry = writeNoTokenConsumer(dir, "import { safeRender } from \"./helper.mjs\";", "safeRender(1);");
    const hits = deriveClosureRequirements(entry);
    assert.deepEqual(hits, [], `expected no hits two hops deep; got: ${hits.map(closureRequirementMessage).join("; ")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#827 MUTATION: an entry that genuinely earns its exemption, then edited to also call the risky "
  + "function, must lose it -- proving the exemption is EARNED by the entry's own code, not granted by "
  + "the header alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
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
