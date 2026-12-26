// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- lists files with `git ls-files` and reads JSON; nothing here reaches `gh` or `herdr`
/**
 * The count of `.js`/`.mjs`/`.cjs` source files can only go down: a new file is `.ts`, and a `.ts` reaches the host by the route ADR 0043 sets, so no rise rule needs editing.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BASELINE_FILE, checkMjsRatchet, findBaselineRoot, isScriptSource, type Baseline } from "@hey-proxie/toolchain/mjs-ratchet";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { TOOL_REPO_ENV } from "../../lib/test-runs/pin-ratchet.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ScratchTreeInputs } from "./mjs-ratchet.types.ts";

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

/**
 * The tree holds no script source any more, so the controls cannot borrow a real one: each makes its own. The check reads names and the baseline, never
 * content, so a one-line stand-in is a script source as far as it can tell, and a `.cjs` is there to prove the extension list is read and not only `.mjs`.
 */
const STAND_INS = ["src/lib/stand-in-one.mjs", "src/lib/stand-in-two.mjs", "src/trace/stand-in-three.cjs"];

function judgeScratch({ files, baseline }: ScratchTreeInputs) {
  const root = scratchTree({ files, baseline });
  try {
    return checkMjsRatchet({ from: root });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * A scratch tree holding `files` beside `baseline`: no `.git`, so the function WALKS it, which is the path the gate's copy takes. Every control
 * below judges one of these, so none of them can touch the committed baseline.
 */
function scratchTree({ files, baseline }: ScratchTreeInputs): string {
  const root = mkdtempSync(join(tmpdir(), "mjs-ratchet-"));
  for (const path of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), "export {};\n");
  }
  writeFileSync(join(root, BASELINE_FILE), JSON.stringify(baseline));
  return root;
}

const listing = (files: string[]): Baseline => ({ files: files.map((path) => basename(path)).toSorted(compareCodeUnits), exceptions: [] });

test("the tool's real tree passes against the committed baseline", (testContext) => {
  const result = checkMjsRatchet({ from: JUDGED });
  testContext.diagnostic(result.message);
  assert.ok(result.ok, result.message);
});

test("THE END STATE: no script source is left anywhere in the tree, and the baseline is empty", () => {
  const root = findBaselineRoot(JUDGED);
  if (!NAMED_CHECKOUT) assert.equal(root, findBaselineRoot(dirname(HERE)), "walking up from this file and from its directory find one root");
  assert.deepEqual(baselineAt(root), listing([]));
  assert.deepEqual(scriptFilesIn(root).filter((path) => path.startsWith("src/")), []);
  if (!NAMED_CHECKOUT) assert.deepEqual(scriptFilesIn(root), []);
});

test("POSITIVE CONTROL for that emptiness of `src/`: the check SEES a script source and refuses it against the empty baseline, naming it", () => {
  const result = judgeScratch({ files: STAND_INS, baseline: { files: [], exceptions: [] } });
  assert.equal(result.ok, false);
  assert.equal(result.count, STAND_INS.length, "the walk did not count every stand-in, so a zero above could be a walk that reads nothing");
  for (const path of STAND_INS) assert.ok(result.message.includes(basename(path)), `the failure does not name ${path}`);
});

test("a baseline with one name removed FAILS and names the file", () => {
  const baseline = listing(STAND_INS);
  assert.equal(judgeScratch({ files: STAND_INS, baseline }).ok, true, "CONTROL: the full listing passes");
  const result = judgeScratch({ files: STAND_INS, baseline: { ...baseline, files: baseline.files.filter((name) => name !== "stand-in-one.mjs") } });
  assert.equal(result.ok, false);
  assert.match(result.message, /stand-in-one\.mjs/);
});

test("a tree that holds FEWER files than the baseline passes and says the baseline can be lowered", () => {
  const result = judgeScratch({ files: STAND_INS.slice(1), baseline: listing(STAND_INS) });
  assert.equal(result.ok, true, result.message);
  assert.match(result.message, /lower/i);
  assert.ok(result.count < result.baselineCount, "the check did not see a tree smaller than its baseline");
});

test("an exception with no `why` FAILS", () => {
  const baseline = listing(STAND_INS);
  const withWhy = judgeScratch({ files: STAND_INS, baseline: { ...baseline, exceptions: [{ path: STAND_INS[0]!, why: "a tool that reads only this name" }] } });
  assert.doesNotMatch(withWhy.message, /has no `why`/, "an exception with a reason is not refused for lacking one");
  const withoutWhy = judgeScratch({ files: STAND_INS, baseline: { ...baseline, exceptions: [{ path: STAND_INS[0]!, why: "" }] } });
  assert.equal(withoutWhy.ok, false);
  assert.match(withoutWhy.message, /has no `why`/);
});
