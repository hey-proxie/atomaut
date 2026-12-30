/**
 * The corpus a module reads through its imports, and the login a module's `gh` spawn is found by.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { acceptanceReport } from "../../acceptance-commands/acceptance-report-and-closure/body-sections-report.ts";
import { closureRequirementMessage, deriveClosureRequirements } from "../../acceptance-commands/command-classes-and-declarations.ts";
import { startFixtureProject, writeSyntheticMixedModule } from "./acceptance-commands-fixture.ts";

const fixtureProject = startFixtureProject();
after(fixtureProject.restore);

test("#731: a file that reaches the corpus root through an import derives `corpus`", () => {
  const hits = deriveClosureRequirements("packages/lab/src/training/corpus-settled.mjs");
  assert.deepEqual(hits.map((h) => h.requirement), ["corpus"],
    "a real corpus-reading chain must still be caught");
});

function assertSafeExportOfMixedModuleIsCharged(directory: string): void {
  writeSyntheticMixedModule(directory, "checkRelease");
  const entry = join(directory, "consumer.test.mjs");
  writeFileSync(entry, [
    "import { safeRender } from \"./mixed-module.mjs\";",
    "safeRender(1);",
  ].join("\n"));
  const hits = deriveClosureRequirements(entry);
  assert.deepEqual(hits.map((h) => h.requirement), ["token"],
    `expected a token hit; got: ${hits.map(closureRequirementMessage).join("; ")}`);
}

test("#827: the walk still FINDS a `gh` spawn behind an import whose safe export alone is used -- a program is judged by it, a test is not", () => {
  const directory = mkdtempSync(join(tmpdir(), "acceptance-token-"));
  try {
    assertSafeExportOfMixedModuleIsCharged(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("#827: removing every runnable command from a body must still not report success -- #826's own rule, "
  + "unaffected by this row's declaration mechanism (a REFUSED-only report is its own state, never `ok`)", () => {
  const body = "Closes #1\nAcceptance: npm test\n";
  const report = acceptanceReport(body, () => 0);
  assert.equal(report.ok, false, "a whole-suite command naming no file must still fail the job");
});
