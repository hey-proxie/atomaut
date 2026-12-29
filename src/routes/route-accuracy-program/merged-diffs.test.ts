/** The tests reach no repository: git's answers are fixtures. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { mergesOf, rowOfMergeSubject } from "./merged-diffs.ts";

test("a merge is joined to a row by its branch's tail, and a tail naming another tracker is not a11ign's row", () => {
  assert.equal(rowOfMergeSubject("Merge pull request #595 from a11ign/agent/a-daily-confidence-reading-4748"), 4748);
  assert.equal(rowOfMergeSubject("Merge pull request #688 from a11ign/agent/the-routing-provider-s-agent-org-688"), undefined);
  assert.equal(rowOfMergeSubject("Merge pull request #1 from a11ign/agent/no-row-number"), undefined);
  assert.equal(rowOfMergeSubject("provider-confidence: a window (agent-org#595)"), undefined);
});

test("mergesOf reads `git diff --numstat <merge>^1 <merge>` less .acceptance/ and .changeset/, unions a row's files and sums its lines across merges", () => {
  const calls: string[][] = [];
  const log = [
    "aaa\tMerge pull request #2 from a11ign/agent/follow-up-4785",
    "bbb\tMerge pull request #1 from a11ign/agent/the-first-4785",
    "ccc\tMerge pull request #3 from a11ign/agent/other-4999",
    "ddd\tMerge pull request #4 from a11ign/agent/for-agent-org-4785",
  ].join("\n");
  const stats: Record<string, string> = {
    "bbb^1": "10\t2\tsrc/a.ts\n30\t0\tsrc/a.test.ts\n5\t0\t.acceptance/agent~x.md\n3\t0\t.changeset/x.md\n",
    "aaa^1": "1\t1\tsrc/a.ts\n-\t-\tdocs/logo.png\n",
  };
  const run = (repository: string, commandArguments: string[]): string => {
    calls.push([repository, ...commandArguments]);
    if (commandArguments[0] === "log") return log;
    return stats[commandArguments[2]] ?? "";
  };
  const wanted = mergesOf(new Set([4785]), ["/r/one"], { run });
  assert.deepEqual(wanted.get(4785), { files: 3, lines: 44, merges: 2 });
  assert.equal(wanted.has(4999), false);
  assert.deepEqual(calls.filter((call) => call[1] === "diff").map((call) => call[3]), ["aaa^1", "bbb^1"]);
  assert.equal(mergesOf(new Set([4785]), ["/r/one", "/r/two"], { run }).get(4785)?.files, 6);
});
