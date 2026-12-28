/**
 * The closure walk over an import nobody installed, run in a node of its own under a time limit: what is pinned is that it ends.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { spell } from "./acceptance-commands-fixture.ts";

function assertUninstalledToolImportTerminates(directory: string): void {
  mkdirSync(join(directory, "sub"));
  writeFileSync(join(directory, "sub", "x.test.mjs"), `import { q } from "${spell("atomaut", "/src/nobody-installed.mjs")}";\nexport const x = q;\n`);
  const script = `import { deriveClosureRequirements } from ${JSON.stringify(new URL("../../acceptance-commands/command-classes-and-declarations.ts", import.meta.url).href)};`
    + ` console.log(JSON.stringify(deriveClosureRequirements("sub/x.test.mjs")));`;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { cwd: directory, timeout: 30_000, encoding: "utf8" });
  assert.deepEqual(JSON.parse(out), []);
}

test("#3103 deriveClosureRequirements: a RELATIVE entry importing a tool module nobody installed terminates, with nothing derived", () => {
  assertUninstalledToolImportTerminates(temporaryDirectory("acceptance-tool-reach-"));
});
