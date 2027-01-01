/**
 * HEY-675: the second reader is asked only where its sandbox reads the run's folder and nothing outside, on a stand-in for `codex`
 */
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterEach, test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { confinedReader } from "./second-reader.ts";

/** What the stand-in's `sandbox ... -- cat <path>` does with the path, by how far it keeps in. */
const SANDBOXES = { kept: 'case "$path" in /*) exit 1;; esac; cat "$path"', open: 'cat "$path"', shut: "exit 1" };

const PATH_BEFORE = process.env.PATH;
afterEach(() => { process.env.PATH = PATH_BEFORE; });

/** A run's folder, with a `codex` first on the PATH whose sandbox behaves as `sandbox`. */
function standIn(sandbox: string): string {
  const root = temporaryDirectory("triage-codex-");
  mkdirSync(join(root, "bin"));
  const codex = join(root, "bin", "codex");
  writeFileSync(codex, `#!/bin/bash
if [ "$1" = sandbox ]; then path="\${@: -1}"; ${sandbox}; exit; fi
while [ "$1" != --output-last-message ]; do shift; done
echo '{"answer":"agrees","reason":"ok"}' > "$2"
`);
  chmodSync(codex, 0o755);
  writeFileSync(join(root, "titles.json"), "[]");
  process.env.PATH = `${join(root, "bin")}${delimiter}${PATH_BEFORE}`;
  return root;
}

test("HEY-675: a reader whose sandbox keeps in answers", async () => {
  const folder = standIn(SANDBOXES.kept);
  const reply = await confinedReader()("look", folder);
  assert.match(reply.text, /"agrees"/);
});

for (const [how, sandbox] of [["reads outside its folder", SANDBOXES.open], ["cannot read its folder", SANDBOXES.shut]]) {
  test(`HEY-675: a reader whose sandbox ${how} is not asked`, async () => {
    const folder = standIn(sandbox);
    await assert.rejects(confinedReader()("look", folder), /not kept inside its folder/);
  });
}
