// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the operations are handed a stub `run`, and the budget cases run the plugin's runner over an injected `exec` (one of them over a `gh` script written into a temp directory, so a real child is cut); nothing reaches the real `gh`
/**
 * The read bounds over a real `gh` script, so the real timeout ends a real child.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readRepository } from "../../../../src/readings/dora.ts";
import { substituteCodeHost } from "../../../../src/plugins/active.ts";
import { fakePluginDependencies } from "../../../../src/plugins/fakes/dependencies.ts";
import { realExec } from "../../../../src/plugins/real-seams.ts";
import { temporaryDirectoryForFile } from "../../../../src/lib/temporary-fixture.ts";
import { createCodeHost } from "../../code-host/code-host.ts";
import type { UncheckedValue } from "./dora-rows.types.ts";
import { NOW, EMPTY_MERGED_PAGE } from "./dora-rows.test.support.ts";

const FIRST = "a11ign/first";

const HUNG = "a11ign/hung";

const TIGHT = { timeoutMs: 400, repositoryMs: 2_000 };

/**
 * The GitHub plugin in place over a `gh` script that answers every read with an empty world and never returns for `HUNG` (`exec`, so the sleep IS the child and killing it ends it). `started` counts the calls made.
 * The runner is the real one over a script in a temp directory, so the real timeout ends the child and not a stub that answers "timed out".
 */
function installHangingGh() {
  const bin = temporaryDirectoryForFile("fake-gh-");
  const script = join(bin, "gh");
  writeFileSync(script, `#!/bin/sh
case "$*" in *${HUNG}*) exec sleep 30;; esac
case "$1 $2" in
  "api repos/"*) echo '[[]]';;
  "api graphql") echo '${EMPTY_MERGED_PAGE}';;
  "repo view") echo '{"hasIssuesEnabled":false}';;
esac
`);
  chmodSync(script, 0o755);
  const started: string[] = [];
  substituteCodeHost(createCodeHost(fakePluginDependencies({ exec: (_file, commandArguments, options) => { started.push(commandArguments.join(" ")); return realExec(script, commandArguments, options); } })));
  return { started };
}

const declared = (repository: string) => ({ repo: repository, release: { kind: "tag" as const }, releasablePaths: ["src/"] });

test("THE CONTROL: a repository whose `gh` never returns ends at the bound on the child, and the reading is unknown naming the call that ran out", () => {
  installHangingGh();
  const began = Date.now();
  const reading = readRepository({ repository: declared(HUNG) as UncheckedValue, now: NOW, limits: TIGHT, clones: { clones: {} } }) as UncheckedValue;
  const wall = Date.now() - began;
  assert.ok(wall < 10_000, `the read must finish inside the bound and not wait out the 30 s sleep, took ${wall} ms`);
  assert.equal(reading.status, "unknown");
  assert.match(reading.reason, /gh api repos\/a11ign\/hung\/releases timed out after 400 ms/, "the unknown names the call that ran out");
});

test("a repository that reads fine through the same `gh` is read, not unknown (the script is healthy outside the hung repository)", () => {
  installHangingGh();
  const reading = readRepository({ repository: declared(FIRST) as UncheckedValue, now: NOW, limits: TIGHT, clones: { clones: {} } }) as UncheckedValue;
  assert.equal(reading.status, "no release yet");
});

test("a repository whose own budget is spent starts no more children and is unknown naming the call", () => {
  const { started } = installHangingGh();
  const reading = readRepository({ repository: declared(FIRST) as UncheckedValue, now: NOW, limits: { timeoutMs: 400, repositoryMs: 0 }, clones: { clones: {} } }) as UncheckedValue;
  assert.equal(reading.status, "unknown");
  assert.match(reading.reason ?? "", /gh api repos\/a11ign\/first\/releases was not started: this repository's read budget is spent/);
  assert.deepEqual(started, [], "and not one `gh` was started");
});
