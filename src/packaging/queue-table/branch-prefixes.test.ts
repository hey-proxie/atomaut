import { test } from "node:test";
import assert from "node:assert/strict";
import { branchPrefixCensus, fetchRemoteBranchesChecked, renderBranchPrefixes, render, EXIT } from "../../queue/queue-table.ts";
import { HOST_OK, NOW } from "./queue-table-fixture.ts";
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git

test("branchPrefixCensus: every branch carries a prefix -- none named", () => {
  const census = branchPrefixCensus(["agent/foo-1", "lead/bar-2", "dispatcher/baz-3", "main"]);
  assert.equal(census.total, 4);
  assert.deepEqual(census.noPrefix, []);
});

test("#790 ACCEPTANCE, MUTATION TARGET: a branch with no prefix at all is NAMED, exactly #790's own "
  + "measured anomaly (a branch literally called `origin`)", () => {
  const census = branchPrefixCensus(["agent/foo-1", "origin", "main"]);
  assert.deepEqual(census.noPrefix, ["origin"]);
});

test("branchPrefixCensus: `main` is the one accepted no-prefix name, never reported as a stray", () => {
  const census = branchPrefixCensus(["main"]);
  assert.deepEqual(census.noPrefix, []);
});

const mirrorAndRemoteRun = (commandArguments: string[]) => (commandArguments[0] === "for-each-ref"
  ? "origin/agent/foo-1\t\norigin/main\t\n"
  : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");

const mirrorWithSymrefRun = (commandArguments: string[]) => (commandArguments[0] === "for-each-ref"
  ? "origin/agent/foo-1\t\norigin/main\t\norigin\trefs/remotes/origin/main\n"
  : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");

const shortMirrorRun = (commandArguments: string[]) => (commandArguments[0] === "for-each-ref"
  ? "origin/main\n"
  : "abc\trefs/heads/agent/foo-1\ndef\trefs/heads/main\n");

const failingRun = () => { throw new Error("git: not a repository"); };

test("fetchRemoteBranchesChecked: local mirror count matches the remote's own count -- returns both", () => {
  const result = fetchRemoteBranchesChecked({ run: mirrorAndRemoteRun });
  assert.deepEqual(result.branches, ["agent/foo-1", "main"]);
  assert.equal(result.remoteCount, 2);
});

test("#790 CORRECTION (tracker-auditor, 2026-09-09): `origin/HEAD` is a SYMBOLIC REF, not a branch -- "
  + "its own short name collapses to the bare string `origin`, which reads exactly like the anomaly this "
  + "census exists to catch. Excluded by `%(symref)` being non-empty, never by name, and does not count "
  + "against the remote's own head total either", () => {
  const result = fetchRemoteBranchesChecked({ run: mirrorWithSymrefRun });
  assert.deepEqual(result.branches, ["agent/foo-1", "main"], "origin/HEAD must not appear as a branch");
  assert.equal(result.remoteCount, 2, "and it must not inflate the count the remote is compared against");
  const census = branchPrefixCensus(result.branches);
  assert.deepEqual(census.noPrefix, [], "so it is never named as a prefix-less stray");
});

test("#790 ACCEPTANCE, MUTATION TARGET: the local mirror reading FEWER branches than the remote reports "
  + "REFUSES -- the exact shape a stale `fetch` would produce", () => {
  assert.throws(() => fetchRemoteBranchesChecked({ run: shortMirrorRun }),
    /examined 1 branch\(es\) from the local mirror but the remote reports 2/);
});

test("fetchRemoteBranchesChecked throws, never returns an empty census, when git fails", () => {
  assert.throws(() => fetchRemoteBranchesChecked({ run: failingRun }), /could not list remote-tracking branches/);
});

test("renderBranchPrefixes: OK line states examined against the remote's own count", () => {
  const out = renderBranchPrefixes({ branches: ["agent/foo-1", "main"], remoteCount: 2 });
  assert.match(out.lines[0], /OK\s+2 of 2 remote branch\(es\) checked/);
  assert.equal(out.incomplete, false);
});

test("renderBranchPrefixes: a no-prefix stray is named, not folded into the OK line", () => {
  const out = renderBranchPrefixes({ branches: ["agent/foo-1", "origin", "main"], remoteCount: 3 });
  assert.match(out.lines[0], /NO PREFIX\s+origin/);
});

test("renderBranchPrefixes: a failed census is shown, not treated as INCOMPLETE -- no owner to page over "
  + "a branch read the way a stale trunk fetch would be", () => {
  const out = renderBranchPrefixes(null);
  assert.match(out.lines[0], /could not census remote branches/);
  assert.equal(out.incomplete, false);
});

test("section 6 (branch prefixes) is always printed, and a missing census does not fail the table's exit "
  + "code", () => {
  const { text, code } = render({branchCensus: null, budget: null,  trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK });
  assert.match(text, /6\. BRANCH PREFIXES/);
  assert.match(text, /could not census remote branches/);
  assert.equal(code, EXIT.EXAMINED);
});

test("section 6 reports a real branch census when collect() supplies one", () => {
  const { text } = render({budget: null,  trunk: { sha: "a", runId: "1", status: "completed", conclusion: "success" },
    prs: [], merged: [], now: NOW, required: [], host: HOST_OK,
    branchCensus: { branches: ["agent/foo-1", "origin", "main"], remoteCount: 3 } });
  assert.match(text, /NO PREFIX\s+origin/);
});
