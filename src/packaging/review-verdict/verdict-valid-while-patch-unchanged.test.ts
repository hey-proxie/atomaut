/**
 * The gate decides whether two heads are the same work by their patch alone, never by the commit headline or by ancestry.
 * An unread patch is never an equal one.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { GH_READS } from "../../work-gate/reads/read-memo-and-exit.ts";
import { patchIdOfDiff } from "../../review/review-verdict.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

/**
 * A one-file diff. `hunk` and `context` are what a merge from `main` changes without touching the PR's own lines.
 * @param added the PR's own line, the one the diff adds
 * @param hunk the hunk header's line numbers, `-3,3 +3,3` by default
 * @param context the unchanged line the hunk shows around the change
 */
const diffOf = (added: string, hunk = "-3,3 +3,3", context = "unchanged line") =>
  `diff --git a/src/f.txt b/src/f.txt\nindex 1111111..2222222 100644\n--- a/src/f.txt\n+++ b/src/f.txt\n@@ ${hunk} @@\n ${context}\n-old line\n+${added}\n`;
const PATCH_A = (hunk?: string, context?: string) => diffOf("the PR's own line", hunk, context);
const PATCH_B = diffOf("the PR's own line, edited while resolving a conflict");

/** The compares the fake holds: abbreviations resolve, as GitHub's do, and a head it holds none of is refused like a 404. */
class ResolvingDiffs extends Map<string, string | Error> {
  private readonly diffs: Record<string, string>;

  constructor(diffs: Record<string, string>) {
    super();
    this.diffs = diffs;
  }
  override get(key: string) {
    const wanted = key.split("...", 2)[1];
    const found = Object.keys(this.diffs).find((h) => h.startsWith(wanted) || wanted.startsWith(h));
    return found === undefined ? new Error(`HTTP 404: no ${wanted}`) : this.diffs[found];
  }
}

test("#3045 the patch read is declared in GH_READS", () => {
  assert.match(GH_READS.conditionalOnUnreviewedGreenPr, /compare\/\{base\}\.\.\.\{head\}/);
});

test("#3045 the patch id ignores where the change sits and reads what it changes", () => {
  const base = patchIdOfDiff(PATCH_A());
  assert.match(String(base), /^[0-9a-f]{64}$/);
  assert.equal(patchIdOfDiff(PATCH_A("-90,3 +95,3", "a neighbour's edit moved the context")), base,
    "hunk line numbers and context are what a merge from main changes");
  assert.equal(patchIdOfDiff(PATCH_A().replace("1111111..2222222", "3333333..4444444")), base, "blob ids are not the change");
  assert.notEqual(patchIdOfDiff(PATCH_B), base, "THE CONTROL: a line of the PR's own that changed is a different patch");
  assert.notEqual(patchIdOfDiff(PATCH_A().replaceAll("src/f.txt", "src/g.txt")), base, "the file touched is part of the change");
  assert.equal(patchIdOfDiff(undefined), null, "not text is `could not read`, never the empty patch");
  assert.equal(typeof patchIdOfDiff(""), "string", "an empty diff is a real patch (head equal to base)");
});

test("#3199 the check-run read is declared in GH_READS", () => {
  assert.match(GH_READS.conditionalOnEqualPatchRefusal, /commits\/\{sha\}\/check-runs/);
});
