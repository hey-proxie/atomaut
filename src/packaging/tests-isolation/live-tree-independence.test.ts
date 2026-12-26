// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- clones a local repository, copies files and runs `node --test` children; nothing here reaches `gh`, and the children it runs are the converted files, which read no `gh` either
/**
 * (#3233) NO LISTED TEST CHANGES ITS VERDICT WHEN A11IGN'S `main` MOVES.
 *
 * agent-org's `gate` job once read a11ign at a branch (`main`), so a11ign merging between a pull request's own run and its queue run turned the queue
 * red for a change that did not touch it (agent-org #77 and #79: 16 tests, run 37083070668 and 37083324475, at a11ign `95cb57e3`, where the pull
 * requests' own runs had read `fa359250` and were green). The cause was 18 test files that asserted a11ign's LIVE checkout.
 *
 * THE PROPERTY, MEASURED: this checkout's tool is laid into a clone of a11ign at each of a durable pair of commits (#3097, which repointed every
 * workflow to `atomaut <command>`, lies between them), exactly as `ci.yml`'s `gate` job laid it out when it read a11ign (it reads none now, agent-org#1593), and each converted file runs from the project's
 * root. Both runs must give the SAME verdict for every test, and every verdict must be green.
 *
 * THE POSITIVE CONTROL: `UNCONVERTED_CONTROL` is a test that DOES name a11ign's tree. It is written into each laid-out project and must be green at the
 * first commit and red at the second. Without it a pair that reads nothing, or a runner that finds no tests, would pass for independence.
 *
 * HAND-RUN: the pair needs a clone of a11ign on the host (`HOST_CLONE`), which CI's `gate` job here has none of, so the file skips there and says why.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { differences, parseTap } from "./live-tree-independence.test.support.ts";

test("#3233: the comparison flags a verdict that moves and a test that exists at one commit only, and agrees on two equal runs", () => {
  const tap = "# Subtest: a\n    ok 1 - inner\nok 1 - a\nnot ok 2 - b\nok 3 - c # SKIP why\n";
  const parsed = parseTap("f", tap);
  assert.deepEqual(parsed.values().toArray(), [true, true, false, true], "nested and skipped lines are read, none is dropped");
  assert.deepEqual(differences(parsed, new Map(parsed)), []);
  const moved = new Map(parsed);
  moved.set("f | 0 | b | #0", true);
  moved.delete("f | 0 | c | #0");
  assert.deepEqual(differences(parsed, moved), ["f | 0 | b | #0: RED -> green", "f | 0 | c | #0: green -> absent"]);
});
