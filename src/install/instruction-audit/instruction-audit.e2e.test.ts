/** HEY-639: the real command, in a folder that is no project of the tool's: it reports, and does not stop on the project it cannot read. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { runNode } from "../../lib/stand-ins/canary-run-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));

test("HEY-639: doctor --instructions audits a folder that is no project, with no host file", () => {
  const folder = temporaryDirectory("instruction-audit-outside-");
  writeFileSync(join(folder, ".git"), "gitdir: elsewhere");
  writeFileSync(join(folder, "AGENTS.md"), "- Never push.");
  writeFileSync(join(folder, "instruction-enforcement.json"), JSON.stringify({ entries: [{ id: "push", source: "AGENTS.md", quote: "Never push.", enforcer: { kind: "hook", command: "gh pr merge 1" } }] }));
  const environment = { ...process.env, ATOMAUT_HOST: "" };
  const { status, output } = runNode({ dir: folder, env: environment }, folder, [BIN, "doctor", "--instructions"]);
  assert.equal(status, 0, output);
  assert.match(output, /\[push\] {2}Never push\./v);
  writeFileSync(join(folder, "instruction-enforcement.json"), "{");
  assert.equal(runNode({ dir: folder, env: environment }, folder, [BIN, "doctor", "--instructions"]).status, 2);
});
