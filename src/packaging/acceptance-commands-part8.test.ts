/**
 * Split out of `src/packaging/acceptance-commands.test.ts` (part 8) so each test file stays within 500 lines (max-lines burndown).
 * Hooks and setup from the original file are repeated here so this part keeps its isolation.
 */
// @ts-check

import { after, test } from "node:test";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  classifyCommand, acceptanceReport,
} from "../acceptance-commands/acceptance-report-and-closure.ts";
import {
  deriveClosureRequirements, closureRequirementMessage,
} from "../acceptance-commands/command-classes-and-declarations.ts";

import {
  FIXTURE_PROJECT, LAUNCH_DIRECTORY, REAL_JOB_CAPABILITIES, fixtureProjectFiles, spell,
  toolReachFixture, trackInGit, writeProject, writeSyntheticCacheWriter,
} from "./acceptance-commands.test.support-1.ts";

writeProject(FIXTURE_PROJECT, fixtureProjectFiles());

trackInGit(FIXTURE_PROJECT);

process.chdir(FIXTURE_PROJECT);

after(() => {
  process.chdir(LAUNCH_DIRECTORY);
  rmSync(FIXTURE_PROJECT, { recursive: true, force: true });
});

test("#621 anyCommandUsesHistory (via acceptanceReport): a closure-derived history need is recognised as "
  + "\"used\" even with no `// requires:` header -- a test that asks the shallow-checkout question (the idiom "
  + "pre-push-resolve-toward-main.test.ts uses) but declares no header; `History: full` naming it must not warn "
  + "as unused", () => {
  // BUILT BY THE TEST, not borrowed from the tree (#3070): this named `pre-push-stale-base.test.ts`, which #3046
  // rewrote to stop asking the shallow question, so the fixture stayed on disk and the test went red the day the
  // project moved. A tree file is a reader that happens to ask today; the classifier's behaviour is the subject.
  const dir = mkdtempSync(join(tmpdir(), "acceptance-history-"));
  try {
    const entry = join(dir, "asks-history.test.mjs");
    writeFileSync(entry, `export const q = ["rev-parse", "${spell("--is-shallow-repo", "sitory")}"];\n`);
    const report = acceptanceReport(`Closes #1\nAcceptance: npx tsx --test ${entry}\nHistory: full\n`, () => 0);
    assert.ok(!report.lines.some((line) => /WARNING/.test(line)),
      `expected no unused-History warning; got: ${report.lines.join(" | ")}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3103 deriveClosureRequirements: a reader reached ONLY through `atomaut/src/...` derives the requirement the relative path derives", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-tool-reach-"));
  try {
    const { viaTool, viaRelative } = toolReachFixture(dir, (rel) => `import { q } from "${rel}";\nexport const x = q;\n`);
    // THE CONTROL: the relative form derives `history`, so the tool form's answer is a comparison and not an absence.
    assert.deepEqual(deriveClosureRequirements(viaRelative).map((h) => h.requirement), ["history"]);
    const hits = deriveClosureRequirements(viaTool);
    assert.deepEqual(hits.map((h) => h.requirement), ["history"]);
    const installed = join(dir, "node_modules", "atomaut", "src", "reader.mjs");
    assert.equal(hits[0].file, installed);
    assert.deepEqual(hits[0].chain, [viaTool, installed], "the chain names the hop, as a relative one does");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3103 deriveClosureRequirements: a RELATIVE entry importing a tool module nobody installed terminates, with nothing derived", () => {
  // The first version looped forever here: `dirname("sub/x.test.mjs")` reaches `.` and stays, and only a specifier NOT FOUND walks all the way up -- which is every
  // project test whose tool is not installed beside it, and hung the tool's whole suite in CI. Every test above passed an absolute path or a specifier that
  // resolved on the first step. Run in a child process with a timeout so a regression is a failure and not a hang.
  const dir = mkdtempSync(join(tmpdir(), "acceptance-tool-reach-"));
  try {
    mkdirSync(join(dir, "sub"));
    writeFileSync(join(dir, "sub", "x.test.mjs"), `import { q } from "${"atomaut" + "/src/nobody-installed.mjs"}";\nexport const x = q;\n`);
    const script = `import { deriveClosureRequirements } from ${JSON.stringify(new URL("../acceptance-commands/command-classes-and-declarations.ts", import.meta.url).href)};`
      + ` console.log(JSON.stringify(deriveClosureRequirements("sub/x.test.mjs")));`;
    const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: dir, timeout: 30_000, encoding: "utf8" });
    assert.deepEqual(JSON.parse(out), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#3103 deriveClosureRequirements: the tool is followed through a dynamic import and a namespace import, and a package that is not the tool is not", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-tool-reach-"));
  try {
    const { viaTool } = toolReachFixture(dir, (rel) => `const m = await import("${rel}");\nexport const x = m;\n`);
    assert.deepEqual(deriveClosureRequirements(viaTool).map((h) => h.requirement), ["history"]);
    const namespaced = join(dir, "namespaced.test.mjs");
    writeFileSync(namespaced, `import * as reader from "${"atomaut" + "/src/reader.mjs"}";\nexport const x = reader;\n`);
    assert.deepEqual(deriveClosureRequirements(namespaced).map((h) => h.requirement), ["history"]);
    // Out of scope by design (`installed-tool-imports.ts`'s header): another package's code is not charged to the project.
    mkdirSync(join(dir, "node_modules", "other-pkg"), { recursive: true });
    writeFileSync(join(dir, "node_modules", "other-pkg", "reader.mjs"), `export const q = ["${spell("--is-shallow-repo", "sitory")}"];\n`);
    const other = join(dir, "other.test.mjs");
    writeFileSync(other, 'import { q } from "other-pkg/reader.mjs";\nexport const x = q;\n');
    assert.deepEqual(deriveClosureRequirements(other), []);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#731 REGRESSION: an entry that imports a write-only corpus-root user, TWO HOPS deep, classifies "
  + "runnable -- the shape #718's real chain had (a test → a helper → the resolver)", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-writes-"));
  try {
    writeSyntheticCacheWriter(dir);
    const entry = join(dir, "consumer.test.mjs");
    writeFileSync(entry, [
      "import { useCache } from \"./cache-writer.mjs\";",
      "useCache();",
    ].join("\n"));
    const result = classifyCommand(`npx tsx --test ${entry}`, { capabilities: REAL_JOB_CAPABILITIES });
    assert.equal(result.verdict, "runnable",
      `expected runnable; got: ${JSON.stringify(result)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#731: a write-only corpus-root user derives NO requirement at all from its own call, now that its "
  + "`// writes:` declaration is verified against a real mkdirSync at the declared path", () => {
  const dir = mkdtempSync(join(tmpdir(), "acceptance-writes-"));
  try {
    const writer = writeSyntheticCacheWriter(dir);
    const hits = deriveClosureRequirements(writer);
    assert.deepEqual(hits, [], `expected no hits; got: ${hits.map(closureRequirementMessage).join("; ")}`);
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
