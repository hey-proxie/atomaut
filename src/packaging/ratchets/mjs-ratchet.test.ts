// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- writes scratch trees in a temporary folder and reads them; nothing here reaches `gh` or `herdr`
/**
 * The count of `.js`/`.mjs`/`.cjs` source files can only go down: a new file is `.ts`, and a `.ts` reaches the host by the route ADR 0043 sets, so no rise rule needs editing.
 * These are the controls of the check, over scratch trees. The real tree is judged in `mjs-ratchet.e2e.test.ts`, which lists it with git.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { BASELINE_FILE, checkMjsRatchet, type Baseline } from "@hey-proxie/toolchain/mjs-ratchet";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { ScratchTreeInputs } from "./mjs-ratchet.types.ts";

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

/** The baseline that lists every stand-in. */
const FULL_LISTING: Baseline = { files: STAND_INS.map((path) => basename(path)).toSorted(compareCodeUnits), exceptions: [] };

test("POSITIVE CONTROL for that emptiness of `src/`: the check SEES a script source and refuses it against the empty baseline, naming it", () => {
  const result = judgeScratch({ files: STAND_INS, baseline: { files: [], exceptions: [] } });
  assert.equal(result.ok, false);
  assert.equal(result.count, STAND_INS.length, "the walk did not count every stand-in, so a zero above could be a walk that reads nothing");
  for (const path of STAND_INS) assert.ok(result.message.includes(basename(path)), `the failure does not name ${path}`);
});

test("a baseline with one name removed FAILS and names the file", () => {
  const baseline = FULL_LISTING;
  assert.equal(judgeScratch({ files: STAND_INS, baseline }).ok, true, "CONTROL: the full listing passes");
  const result = judgeScratch({ files: STAND_INS, baseline: { ...baseline, files: baseline.files.filter((name) => name !== "stand-in-one.mjs") } });
  assert.equal(result.ok, false);
  assert.match(result.message, /stand-in-one\.mjs/);
});

test("a tree that holds FEWER files than the baseline passes and says the baseline can be lowered", () => {
  const result = judgeScratch({ files: STAND_INS.slice(1), baseline: FULL_LISTING });
  assert.equal(result.ok, true, result.message);
  assert.match(result.message, /lower/i);
  assert.ok(result.count < result.baselineCount, "the check did not see a tree smaller than its baseline");
});

test("an exception with no `why` FAILS", () => {
  const baseline = FULL_LISTING;
  const withWhy = judgeScratch({ files: STAND_INS, baseline: { ...baseline, exceptions: [{ path: STAND_INS[0]!, why: "a tool that reads only this name" }] } });
  assert.doesNotMatch(withWhy.message, /has no `why`/, "an exception with a reason is not refused for lacking one");
  const withoutWhy = judgeScratch({ files: STAND_INS, baseline: { ...baseline, exceptions: [{ path: STAND_INS[0]!, why: "" }] } });
  assert.equal(withoutWhy.ok, false);
  assert.match(withoutWhy.message, /has no `why`/);
});
