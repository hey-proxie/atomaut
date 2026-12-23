// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * Nothing reaches GitHub, and nothing reads this repository's own object database except the two derivation tests, which only READ the checkout's source files.
 * A two-dot diff would include the author's own commits, so the refusal compares by three-dot range and names only what origin/main moved: a message that accuses the reader of their own change gets argued with.
 * The rule directory stays in the pathspec because the closure walker can miss a rule module, and its error runs toward not refusing.
 * A constant directory cannot go stale with the tree, so it still refuses when the walker is blind.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { staleRuleReason, ruleFiles, rulePathspec, ruleDirOf, workTreeOf }
  from "../row-claim/stale-rule-guard.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { testEach } from "../lib/test-each.ts";
import { at, importFresh, REPO, removingAfter, setRef, syntheticRepo, TOOL_ROOT } from "./row-claim-stale-rule-fixture.ts";

/**
 * A release the host can run: the tag `update-tool` selects by, cut at `sha`. A pre-release tag or a moving name such as `latest` is never a release.
 * @param root the repository the tag is cut in
 * @param sha the commit the tag points at
 * @param name the tag's name, `v1.0.0` unless given
 */
const release = (root: string, sha: string, name = "v1.0.0") =>
  execFileSync("git", ["tag", name, sha], { cwd: root, env: sandboxGitEnv(), stdio: "pipe" });
const detach = (root: string, sha: string) =>
  execFileSync("git", ["checkout", "--quiet", "--detach", sha], { cwd: root, env: sandboxGitEnv(), stdio: "pipe" });
/**
 * Commits `base`, then `moved`, each a [path, text] pair, with origin/main at each in turn: the checkout's own history is left as it was.
 * @param repo the synthetic repository and its commit function
 * @param repo.root the repository's work tree
 * @param repo.commit the function that commits one file and returns its SHA
 * @param base the [path, text] pair of the first commit
 * @param base.0 the file the first commit writes
 * @param base.1 the text the first commit writes
 * @param moved the [path, text] pair of the second commit
 * @param moved.0 the file the second commit writes
 * @param moved.1 the text the second commit writes
 */
function movedOnOrigin(repo: { root: string, commit: (path: string, text: string) => string }, [basePath, baseText]: [string, string], [movedPath, movedText]: [string, string]) {
  const base = repo.commit(basePath, baseText);
  setRef(repo.root, "refs/remotes/origin/main", base);
  const moved = repo.commit(movedPath, movedText);
  setRef(repo.root, "refs/remotes/origin/main", moved);
  return { base, moved };
}

/**
 * Commits `text` to `rule`, points origin/main at it and cuts a release there: a move the checkout is behind on. Returns the SHA.
 * @param repo the synthetic repository and its commit function
 * @param repo.root the repository's work tree
 * @param repo.commit the function that commits one file and returns its SHA
 * @param rule the rule file the move changes
 * @param text the new contents of that file
 */
function releaseMove(repo: { root: string, commit: (path: string, text: string) => string }, rule: string, text: string): string {
  const moved = repo.commit(rule, text);
  setRef(repo.root, "refs/remotes/origin/main", moved);
  release(repo.root, moved);
  return moved;
}

/** The pathspec the real guard uses, spelled for the fixture rather than derived from it. */
const SPEC = ["packages/agent-org/src/row-claim.ts", "packages/agent-org/src/row-claim/"];

type Repo = ReturnType<typeof syntheticRepo>;

testEach("#1014: a checkout BEHIND origin/main is REFUSED", [
  {
    name: "a checkout BEHIND on a rule file refuses, naming the count and the file that moved",
    okMessage: "a checkout holding a superseded rule must not produce a verdict at all",
    arrange: ({ root, commit }: Repo) => {
      const base = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => null;\n");
      setRef(root, "refs/remotes/origin/main", base);
      detach(root, base);
      const moved = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => 'B2';\n");
      setRef(root, "refs/remotes/origin/main", moved);
      release(root, moved);
      detach(root, base);
    },
    check: (reason: string) => {
      assert.match(reason, /1 COMMIT\(S\) BEHIND THE RELEASE THE HOST RUNS \(v1\.0\.0\)/, "the COUNT, so the reader knows how far behind they are, and the release it is behind");
      assert.match(reason, /packages\/agent-org\/src\/row-claim\/own-pr-health-rule\.ts/,
        "and the FILE, because a refusal naming only a number is not followable -- the reader cannot tell "
        + "whether the rule they are being refused by is the one that moved");
    },
  },
  {
    name: "the refusal names what ORIGIN/MAIN moved, never the author's own edit to a rule file",
    okMessage: "still behind on the release's change, so it still refuses",
    arrange: ({ root, commit }: Repo) => {
      const { base, moved } = movedOnOrigin({ root, commit },
        ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => null;\n"],
        ["packages/agent-org/src/row-claim/blocked-by-rule.ts", "export const resolveBlockedByOverride = () => null;\n"]);
      release(root, moved);
      detach(root, base);
      commit("packages/agent-org/src/row-claim/template-fields-rule.ts", "export const templateFieldsReason = () => 'mine';\n");
    },
    check: (reason: string) => {
      assert.match(reason, /blocked-by-rule\.ts/, "and names what the release moved");
      assert.doesNotMatch(reason, /template-fields-rule\.ts/,
        "and NOT the author's own commit -- three-dot diffs from the merge base, so the message is about "
        + "the tree they are behind, not about them");
    },
  },
], (scenario) => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    scenario.arrange({ root, commit });
    const reason = staleRuleReason({ repoRoot: root, files: SPEC });
    assert.ok(reason, scenario.okMessage);
    scenario.check(reason);
  });
});

test("#1014: a checkout behind on UNRELATED files answers normally -- this is not a staleness refusal", () => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
    setRef(root, "refs/remotes/origin/main", base);
    const ahead = commit("docs/operational-lessons.md", "a paragraph nobody's verdict is computed from\n");
    setRef(root, "refs/remotes/origin/main", ahead);
    detach(root, base);

    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC }), null,
      "a worktree cut before the last docs commit still holds the CURRENT rule, and refusing there would "
      + "make the tool unusable in every checkout that is not seconds old");
  });
});

test("#1014: a checkout LEVEL with origin/main answers normally", () => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
    setRef(root, "refs/remotes/origin/main", base);
    detach(root, base);
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC }), null);
  });
});

test("#1014: NO origin/main is CANNOT ASK, never 'up to date' -- the answer this repo most often conflates",
  () => {
    const { root, commit } = syntheticRepo();
    removingAfter(root, () => {
      const base = commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
      detach(root, base);

      const reason = staleRuleReason({ repoRoot: root, files: SPEC });
      assert.ok(reason, "a checkout that cannot compare must say so rather than assume the happy answer");
      assert.match(reason, /CANNOT ASK/);
      assert.doesNotMatch(reason, /COMMIT\(S\) BEHIND/,
        "and it must not invent a count -- 'could not ask' and 'behind by N' are different reports");
    });
  });

test("#1014: MUTATION TARGET -- comparing the checkout against ITSELF must stop refusing the stale case",
  () => {
    const { root, commit } = syntheticRepo();
    removingAfter(root, () => {
      const { base, moved } = movedOnOrigin({ root, commit }, ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => null;\n"],
        ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => 'no';\n"]);
      release(root, moved);
      detach(root, base);

      const blind = (args: string[]) => execFileSync("git",
        args.map((a) => (a === "HEAD..refs/tags/v1.0.0" ? "HEAD..HEAD" : a === "refs/tags/v1.0.0" ? "HEAD" : a)),
        { cwd: root, encoding: "utf8", env: sandboxGitEnv(), stdio: ["ignore", "pipe", "pipe"] });
      assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, run: blind }), null,
        "a comparison that cannot see a difference reports none -- which is why the real range is the "
        + "subject of this row and not an implementation detail");
      assert.ok(staleRuleReason({ repoRoot: root, files: SPEC }),
        "and the SAME fixture through the real range refuses, so the two are telling different stories "
        + "about the same tree rather than agreeing for the wrong reason");
    });
  });

test("#889: a rule file on main that NO release holds yet does not refuse -- and is logged by name", () => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => null;\n");
    release(root, base);
    const unreleased = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => 'merged, not released';\n");
    setRef(root, "refs/remotes/origin/main", unreleased);
    detach(root, base);

    const logged: string[] = [];
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, log: (line: string) => logged.push(line) }), null,
      "main moved a rule file the host cannot run yet, and refusing every claim for that is the 163-refusal outage");
    assert.equal(logged.length, 1, "and the claim is let through ALOUD, once");
    assert.match(logged[0], /own-pr-health-rule\.ts/, "naming the unreleased file");
    assert.match(logged[0], /v1\.0\.0/, "and the release it is not in");

    release(root, unreleased, "v1.0.1");
    assert.match(staleRuleReason({ repoRoot: root, files: SPEC, log: () => {} }) as string, /1 COMMIT\(S\) BEHIND THE RELEASE THE HOST RUNS \(v1\.0\.1\)/);
  });
});

test("#889: with nothing unreleased on the rule files the claim is let through SILENTLY -- the log line is for a fact, not for every claim", () => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
    release(root, base);
    setRef(root, "refs/remotes/origin/main", commit("docs/operational-lessons.md", "main moved on documentation only\n"));
    detach(root, base);
    const logged: string[] = [];
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, log: (line: string) => logged.push(line) }), null);
    assert.deepEqual(logged, []);
  });
});

test("#889: the release is the NEWEST tag by number, and a checkout behind it is refused naming only what the RELEASE moved", () => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    const rule = "packages/agent-org/src/row-claim/runner-rule.ts";
    const base = commit(rule, "export const runnerReason = () => null;\n");
    release(root, base, "v0.9.0");
    const inRelease = commit("packages/agent-org/src/row-claim/blocked-by-rule.ts", "export const resolveBlockedByOverride = () => null;\n");
    release(root, inRelease, "v0.10.0");
    const unreleased = commit("packages/agent-org/src/row-claim/template-fields-rule.ts", "export const templateFieldsReason = () => null;\n");
    setRef(root, "refs/remotes/origin/main", unreleased);
    detach(root, base);

    const reason = staleRuleReason({ repoRoot: root, files: SPEC, log: () => {} }) as string;
    assert.match(reason, /BEHIND THE RELEASE THE HOST RUNS \(v0\.10\.0\)/);
    assert.match(reason, /blocked-by-rule\.ts/, "what the release moved");
    assert.doesNotMatch(reason, /template-fields-rule\.ts/, "and NOT what only main holds, which no checkout the host can start has");
  });
});

test("#889: NO release tag cannot tell the release from main: let through and LOGGED, never refused and never silent", () => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    const { base, moved } = movedOnOrigin({ root, commit }, ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => null;\n"],
      ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => 'no';\n"]);
    detach(root, base);
    release(root, moved, "v1.0.0-rc1");
    release(root, moved, "latest");

    const logged: string[] = [];
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, log: (line: string) => logged.push(line) }), null);
    assert.equal(logged.length, 1, "the fail-open says so");
    assert.match(logged[0], /no release tag/);
    assert.match(logged[0], /runner-rule\.ts/, "naming the files it saw");
  });
});

test("#1014: the rule-file list is DERIVED from row-claim's own import closure, not typed", () => {
  const derived = ruleFiles(resolve(TOOL_ROOT, "src/row-claim.ts"), REPO);
  assert.ok(derived.includes(at("src/row-claim.ts")), "the entry itself");
  assert.ok(derived.includes(at("src/row-claim/own-pr-health-rule.ts")),
    "and the module whose replacement by #989/#1012 produced half the refusal this row was filed for");
  assert.ok(derived.length >= 5,
    `expected the rule modules beside row-claim.ts, got ${derived.length}: ${derived.join(", ")}`);
  assert.ok(derived.every((f) => f === at("src/row-claim.ts") || f.startsWith(at("src/row-claim/"))),
    "and NOTHING else -- the closure reaches merge-guard.ts and board-snapshot.ts, real dependencies of "
    + "the TOOL whose movement says nothing about whether the RULE changed. Folding those in would make "
    + "this the blanket staleness refusal the row rules out");
});

test("#1014: a BLINDED closure walker still refuses -- the one tree this guard is for is the one whose "
  + "walker cannot be trusted", () => {
  const blinded = rulePathspec(resolve(TOOL_ROOT, "src/row-claim.ts"), REPO, { imports: () => [] });
  assert.deepEqual(blinded, [at("src/row-claim.ts"), at("src/row-claim/")],
    "the derivation collapses to the entry, and the RULE DIRECTORY is what is left holding it");

  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
    const { base, moved } = movedOnOrigin({ root, commit }, ["packages/agent-org/src/row-claim/template-fields-rule.ts", "export const templateFieldsReason = () => null;\n"],
      ["packages/agent-org/src/row-claim/template-fields-rule.ts", "export const templateFieldsReason = () => 'x';\n"]);
    release(root, moved);
    detach(root, base);

    assert.ok(staleRuleReason({ repoRoot: root, files: blinded }),
      "a rule module the walker could not see still has to stop the verdict");
    assert.equal(staleRuleReason({ repoRoot: root, files: ["packages/agent-org/src/row-claim.ts"] }), null,
      "and WITHOUT the directory in the pathspec it does not -- which is what makes the union "
      + "load-bearing rather than decoration");
  });
});

/**
 * THE GUARD, AS IT LIVES IN A TOOL CHECKOUT: this repository's own `stale-rule-guard.ts` (and the four leaf modules it reaches) committed into a
 * throwaway repository at `<prefix>src/row-claim/`, then IMPORTED FROM THERE, so `import.meta.url` is the fixture's and `staleRuleReason()` is
 * called with no options -- exactly how `row-claim.ts` calls it. A test that passes `repoRoot` or `files` never reaches the layout decision, which
 * is the one #3041 got wrong (the claim of a spawned engineer died on `ENOENT ... /home/agent/packages/agent-org/src/row-claim.ts`).
 * @param prefix the directory the guard is committed under: empty for the standalone layout, `packages/agent-org/` in the monorepo
 */
async function guardInTool(prefix: string) {
  const { root, commit } = syntheticRepo();
  const source = (rel: string) => readFileSync(join(TOOL_ROOT, rel), "utf8");
  for (const rel of ["src/row-claim/stale-rule-guard.ts", "src/lib/local-import-closure.ts", "src/lib/blank-comments.ts", "src/lib/git-env.ts", "src/lib/release-tag.ts"]) commit(`${prefix}${rel}`, source(rel));
  commit(`${prefix}src/row-claim/own-pr-health-rule.ts`, "export const inBuildReason = () => null;\n");
  const base = commit(`${prefix}src/row-claim.ts`, 'import { inBuildReason } from "./row-claim/own-pr-health-rule.ts";\nexport { inBuildReason };\n');
  setRef(root, "refs/remotes/origin/main", base);
  const guard = await importFresh(join(root, prefix, "src/row-claim/stale-rule-guard.ts"), `fixture=${encodeURIComponent(root)}`);
  return { root, commit, base, guard, rule: `${prefix}src/row-claim/own-pr-health-rule.ts` };
}

test("#3041: a guard in the STANDALONE layout (`<root>/src/row-claim/`) derives its own root and refuses BEHIND, never an ENOENT", async () => {
  const { root, commit, base, guard, rule } = await guardInTool("");
  removingAfter(root, () => {
    assert.equal(guard.staleRuleReason(), null, "POSITIVE CONTROL: origin/main equal to HEAD is the PASS, and it is reachable");
    releaseMove({ root, commit }, rule, "export const inBuildReason = () => 'B2';\n");
    detach(root, base);

    const reason = guard.staleRuleReason();
    assert.ok(reason, "the checkout is one commit behind on a rule module and must say so");
    assert.match(reason, /1 COMMIT\(S\) BEHIND/);
    assert.match(reason, /src\/row-claim\/own-pr-health-rule\.ts/, "naming what moved");
    assert.doesNotMatch(reason, /ENOENT|packages\/agent-org/, "and nothing of the monorepo's layout");
  });
});

test("#3041: a guard in the MONOREPO layout (`<root>/packages/agent-org/src/row-claim/`) still resolves to the same root and refuses BEHIND", async () => {
  const { root, commit, base, guard, rule } = await guardInTool("packages/agent-org/");
  removingAfter(root, () => {
    assert.equal(guard.staleRuleReason(), null, "the PASS is reachable here too");
    releaseMove({ root, commit }, rule, "export const inBuildReason = () => 'B2';\n");
    detach(root, base);
    assert.match(guard.staleRuleReason(), /packages\/agent-org\/src\/row-claim\/own-pr-health-rule\.ts/);
  });
});

test("#3041: the rule directory is the one BESIDE the entry, whatever the layout", () => {
  assert.equal(ruleDirOf("/r/src/row-claim.ts", "/r"), "src/row-claim/");
  assert.equal(ruleDirOf("/r/packages/agent-org/src/row-claim.ts", "/r"), "packages/agent-org/src/row-claim/");
});

test("#3041: a pathspec that matches NO tracked file is CANNOT ASK by name, never 'up to date' -- an empty list and a list of untracked paths alike", () => {
  const { root, commit } = syntheticRepo();
  removingAfter(root, () => {
    const base = commit("src/elsewhere.mjs", "export {};\n");
    setRef(root, "refs/remotes/origin/main", base);
    for (const files of [[], ["packages/agent-org/src/row-claim.ts", "packages/agent-org/src/row-claim/"]]) assertCannotAsk(root, files);
    assert.equal(staleRuleReason({ repoRoot: root, files: ["src/elsewhere.mjs"] }), null,
      "POSITIVE CONTROL: the same repository with a pathspec that DOES match is up to date, so the refusals above are the pathspec's and not the repository's");
  });
});

function assertCannotAsk(root: string, files: string[]) {
  const reason = staleRuleReason({ repoRoot: root, files });
  assert.ok(reason, `files ${JSON.stringify(files)} must not read as up to date`);
  assert.match(reason, /CANNOT ASK/);
  assert.match(reason, /matches no tracked file/);
}

test("#3041: a directory that is not a git work tree is CANNOT ASK by name, not a Node error", () => {
  const dir = mkdtempSync(join(tmpdir(), "a11y-not-a-tree-"));
  try {
    assert.equal(workTreeOf(dir), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

