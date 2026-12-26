// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- lists files with `git ls-files` and reads JSON; nothing here reaches `gh` or `herdr`
/**
 * The real tree holds no script source: the count of `.js`/`.mjs`/`.cjs` files can only go down (ADR 0043). The controls of the check are in `mjs-ratchet.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BASELINE_FILE, checkMjsRatchet, findBaselineRoot, isScriptSource, type Baseline } from "@hey-proxie/toolchain/mjs-ratchet";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { TOOL_REPO_ENV } from "../../lib/test-runs/pin-ratchet.ts";

const HERE = fileURLToPath(import.meta.url);
/**
 * The tree judged: the checkout the gate's copy came from where it names one, else the one this file sits in.
 * The gate's copy has no `.git` or baseline and holds the project's helpers, which must never be counted, so the named checkout is judged.
 * Only when no checkout is named does the walk from this file find the baseline.
 */
const NAMED_CHECKOUT = process.env[TOOL_REPO_ENV];
const JUDGED = NAMED_CHECKOUT || HERE;

const baselineAt = (root: string): Baseline => JSON.parse(readFileSync(join(root, BASELINE_FILE), "utf8"));
/**
 * `--cached` still lists a tracked file deleted from the working tree and not yet staged, which the function's own listing skips, so this one does too.
 *
 * @param root the checkout whose script sources are listed
 */
const scriptFilesIn = (root: string): string[] => execFileSync("git", ["-C", root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"], { env: sandboxGitEnvironment(), encoding: "utf8" })
  .split("\0").filter((path) => path !== "" && isScriptSource(path) && existsSync(join(root, path)));

test("the tool's real tree passes against the committed baseline", (testContext) => {
  const result = checkMjsRatchet({ from: JUDGED });
  testContext.diagnostic(result.message);
  assert.ok(result.ok, result.message);
});

test("THE END STATE: no script source is left anywhere in the tree, and the baseline is empty", () => {
  const root = findBaselineRoot(JUDGED);
  if (!NAMED_CHECKOUT) assert.equal(root, findBaselineRoot(dirname(HERE)), "walking up from this file and from its directory find one root");
  assert.deepEqual(baselineAt(root), { files: [], exceptions: [] });
  assert.deepEqual(scriptFilesIn(root).filter((path) => path.startsWith("src/")), []);
  if (!NAMED_CHECKOUT) assert.deepEqual(scriptFilesIn(root), []);
});
