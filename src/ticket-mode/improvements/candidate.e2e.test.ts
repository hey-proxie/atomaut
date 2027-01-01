/** HEY-642: a candidate is the brief's text changed and nothing else: no rename, link, mode or other file. */
import assert from "node:assert/strict";
import { mkdirSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { BRIEF_PATH, CRITERION_PASS, repository } from "./candidate.test.support.ts";
import { makeCandidate, writesAnotherBrief } from "./candidate.ts";

const OTHER = "src/ticket-mode/worker-files/other.ts";

const REFUSED: Readonly<Record<string, string>> = {
  rename: [`diff --git a/${BRIEF_PATH} b/${OTHER}`, "similarity index 100%", `rename from ${BRIEF_PATH}`, `rename to ${OTHER}`, ""].join("\n"),
  mode: [`diff --git a/${BRIEF_PATH} b/${BRIEF_PATH}`, "old mode 100644", "new mode 100755", ""].join("\n"),
  link: ["diff --git a/src/link b/src/link", "new file mode 120000", "--- /dev/null", "+++ b/src/link", "@@ -0,0 +1 @@", "+/etc/hosts", String.raw`\ No newline at end of file`, ""].join("\n"),
};

test("a rename, a mode change and a link are each refused, and a patch that does not apply is named", () => {
  const { source } = repository();
  const directory = temporaryDirectory("improve-candidate-");
  const tried = (name: string, text: string) => {
    const patch = join(directory, `${name}.patch`);
    writeFileSync(patch, text);
    return () => makeCandidate({ source, patch, work: join(directory, name) });
  };
  for (const [name, text] of Object.entries(REFUSED)) assert.throws(tried(name, text), /nothing else: no other file, rename, link or mode/, name);
  assert.throws(tried("stale", CRITERION_PASS.replace("3. Check", "3. Read")), /the patch does not apply/);
  const patch = join(directory, "stale.patch");
  assert.throws(() => makeCandidate({ source: directory, patch, work: join(directory, "bare") }), /is not a git checkout with a commit: name an atomaut checkout with --repo/);
});

test("the versions that write the briefs read the installed tool's dependencies", async () => {
  const { source } = repository();
  const directory = temporaryDirectory("improve-candidate-");
  const patch = join(directory, "example.patch");
  writeFileSync(patch, CRITERION_PASS);
  const modules = join(directory, "modules");
  mkdirSync(modules);
  const made = makeCandidate({ source, patch, work: join(directory, "work") });
  assert.ok(await writesAnotherBrief({ made, work: join(directory, "work"), modules }));
  assert.equal(readlinkSync(join(made.clone, "node_modules")), modules);
  assert.equal(makeCandidate({ source, patch, work: join(directory, "again") }).candidate, made.candidate);
});
