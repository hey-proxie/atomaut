/** module: which ref of a clone the generated-files declaration is read from (A11-558). The git is the stand-in, so no program is started. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { gitStandIn } from "../pool/fixtures/git-stand-in.test.support.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { GENERATED_DECLARATION } from "./declared.ts";
import { generatedOf, readGenerated } from "./read.ts";

const REPO = "agent-org";
const DECLARED = { path: "eslint-suppressions.json", regenerate: "npx eslint --prune-suppressions src" };

test("A11-558: a clone that does not know its default branch as origin/HEAD is read from origin/main", async () => {
  const git = gitStandIn(() => ({ head: "a".repeat(40), branch: "main", refs: { "origin/main": "b".repeat(40) }, files: { [GENERATED_DECLARATION]: JSON.stringify({ generated: [DECLARED] }) } }));
  const context = { settings: { clones: { [REPO]: "/repos/agent-org" } }, git, readMs: 10_000, now: () => 1_000_000, recordSaid: new Set<string>() } as unknown as PoolContext;
  await readGenerated(context, [REPO]);
  assert.deepEqual(generatedOf(context, REPO), [DECLARED]);
});
