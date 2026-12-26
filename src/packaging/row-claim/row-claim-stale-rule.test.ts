// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * Nothing reaches GitHub and nothing starts a program: the repository is the in-memory one of `row-claim-stale-rule-memory.ts`, which
 * `row-claim-stale-rule-git.e2e.test.ts` holds to real git. The two derivation tests only READ this checkout's source files.
 * A two-dot diff would include the author's own commits, so the refusal compares by three-dot range and names only what origin/main moved: a message that accuses the reader of their own change gets argued with.
 * The rule directory stays in the pathspec because the closure walker can miss a rule module, and its error runs toward not refusing.
 * A constant directory cannot go stale with the tree, so it still refuses when the walker is blind.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { staleRuleReason as guardReason, rulePathspec, ruleDirectoryOf, ruleFiles }
  from "../../row-claim/stale-rule-guard.ts";
import { testEach } from "../../lib/test-each.ts";
import { memoryRuleRepository } from "./row-claim-stale-rule-memory.ts";
import type { RuleRepository } from "./row-claim-stale-rule-memory.types.ts";
import type { StaleRuleQuery } from "./row-claim-stale-rule.types.ts";
import type { SyntheticRepository, TestSteps } from "./row-claim-stale-rule-fixture.types.ts";

const TOOL_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
/** This checkout's work tree, found by its `.git` so that no `git` is started: the tool's own root, or two above it in a `packages/agent-org` layout. */
const REPO = [TOOL_ROOT, resolve(TOOL_ROOT, "../..")].find((directory) => existsSync(join(directory, ".git"))) as string;
const at = (path: string) => [...relative(REPO, TOOL_ROOT).split(sep), path].filter(Boolean).join("/");

const repositories = new Map<string, RuleRepository>();

function syntheticRepository(): RuleRepository {
  const repository = memoryRuleRepository();
  repositories.set(repository.root, repository);
  return repository;
}

const repositoryAt = (root: string) => repositories.get(root)!;
/** Points origin/main at `sha` in the repository at `root`. */
const setOriginMain = (root: string, sha: string) => repositoryAt(root).setRef("refs/remotes/origin/main", sha);
/**
 * A release the host can run: the tag `update-tool` selects by, cut at `sha`. A pre-release tag or a moving name such as `latest` is never a release.
 * @param root the repository the tag is cut in
 * @param sha the commit the tag points at
 * @param name the tag's name, `v1.0.0` unless given
 */
const release = (root: string, sha: string, name = "v1.0.0") => repositoryAt(root).tag(sha, name);
const detach = (root: string, sha: string) => repositoryAt(root).detach(sha);
const removingAfter = (root: string, body: TestSteps) => body();
/**
 * The guard asked about an in-memory repository: its `run` is that repository's unless the case gives its own.
 * @param given what the case asks
 */
const staleRuleReason = (given: StaleRuleQuery) => guardReason({ run: repositoryAt(given.repoRoot).run, ...given });

/**
 * Commits `base`, then `moved`, each a [path, text] pair, with origin/main at each in turn: the checkout's own history is left as it was.
 * @param repository the synthetic repository and its commit function
 * @param repository.root the repository's work tree
 * @param repository.commit the function that commits one file and returns its SHA
 * @param base the [path, text] pair of the first commit
 * @param base.0 the file the first commit writes
 * @param base.1 the text the first commit writes
 * @param moved the [path, text] pair of the second commit
 * @param moved.0 the file the second commit writes
 * @param moved.1 the text the second commit writes
 */
function movedOnOrigin(repository: SyntheticRepository, [basePath, baseText]: [string, string], [movedPath, movedText]: [string, string]) {
  const base = repository.commit(basePath, baseText);
  setOriginMain(repository.root, base);
  const moved = repository.commit(movedPath, movedText);
  setOriginMain(repository.root, moved);
  return { base, moved };
}

/** The pathspec the real guard uses, spelled for the fixture rather than derived from it. */
const SPEC = ["packages/agent-org/src/row-claim.ts", "packages/agent-org/src/row-claim/"];

testEach("#1014: a checkout BEHIND origin/main is REFUSED", [
  {
    name: "a checkout BEHIND on a rule file refuses, naming the count and the file that moved",
    okMessage: "a checkout holding a superseded rule must not produce a verdict at all",
    arrange: ({ root, commit }: SyntheticRepository) => {
      const base = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => null;\n");
      setOriginMain(root, base);
      detach(root, base);
      const moved = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => 'B2';\n");
      setOriginMain(root, moved);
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
    arrange: ({ root, commit }: SyntheticRepository) => {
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
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    scenario.arrange({ root, commit });
    const reason = staleRuleReason({ repoRoot: root, files: SPEC });
    assert.ok(reason, scenario.okMessage);
    scenario.check(reason);
  });
});

test("#1014: a checkout behind on UNRELATED files answers normally -- this is not a staleness refusal", () => {
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
    setOriginMain(root, base);
    const ahead = commit("docs/operational-lessons.md", "a paragraph nobody's verdict is computed from\n");
    setOriginMain(root, ahead);
    detach(root, base);

    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC }), null,
      "a worktree cut before the last docs commit still holds the CURRENT rule, and refusing there would "
      + "make the tool unusable in every checkout that is not seconds old");
  });
});

test("#1014: a checkout LEVEL with origin/main answers normally", () => {
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
    setOriginMain(root, base);
    detach(root, base);
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC }), null);
  });
});

test("#1014: NO origin/main is CANNOT ASK, never 'up to date' -- the answer this repo most often conflates",
  () => {
    const { root, commit } = syntheticRepository();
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
    const { root, commit } = syntheticRepository();
    removingAfter(root, () => {
      const { base, moved } = movedOnOrigin({ root, commit }, ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => null;\n"],
        ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => 'no';\n"]);
      release(root, moved);
      detach(root, base);

      const blind = (arguments_: string[]) => repositoryAt(root).run(
        arguments_.map((a) => (a === "HEAD..refs/tags/v1.0.0" ? "HEAD..HEAD" : (a === "refs/tags/v1.0.0" ? "HEAD" : a))));
      assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, run: blind }), null,
        "a comparison that cannot see a difference reports none -- which is why the real range is the "
        + "subject of this row and not an implementation detail");
      assert.ok(staleRuleReason({ repoRoot: root, files: SPEC }),
        "and the SAME fixture through the real range refuses, so the two are telling different stories "
        + "about the same tree rather than agreeing for the wrong reason");
    });
  });

test("#889: a rule file on main that NO release holds yet does not refuse -- and is logged by name", () => {
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => null;\n");
    release(root, base);
    const unreleased = commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export const inBuildReason = () => 'merged, not released';\n");
    setOriginMain(root, unreleased);
    detach(root, base);

    const logged: string[] = [];
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, log: (line: string) => { logged.push(line); } }), null,
      "main moved a rule file the host cannot run yet, and refusing every claim for that is the 163-refusal outage");
    assert.equal(logged.length, 1, "and the claim is let through ALOUD, once");
    assert.match(logged[0], /own-pr-health-rule\.ts/, "naming the unreleased file");
    assert.match(logged[0], /v1\.0\.0/, "and the release it is not in");

    release(root, unreleased, "v1.0.1");
    assert.match(staleRuleReason({ repoRoot: root, files: SPEC, log: () => {} }) as string, /1 COMMIT\(S\) BEHIND THE RELEASE THE HOST RUNS \(v1\.0\.1\)/);
  });
});

test("#889: with nothing unreleased on the rule files the claim is let through SILENTLY -- the log line is for a fact, not for every claim", () => {
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    const base = commit("packages/agent-org/src/row-claim.ts", "export const claim = () => null;\n");
    release(root, base);
    setOriginMain(root, commit("docs/operational-lessons.md", "main moved on documentation only\n"));
    detach(root, base);
    const logged: string[] = [];
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, log: (line: string) => { logged.push(line); } }), null);
    assert.deepEqual(logged, []);
  });
});

test("#889: the release is the NEWEST tag by number, and a checkout behind it is refused naming only what the RELEASE moved", () => {
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    const rule = "packages/agent-org/src/row-claim/runner-rule.ts";
    const base = commit(rule, "export const runnerReason = () => null;\n");
    release(root, base, "v0.9.0");
    const inRelease = commit("packages/agent-org/src/row-claim/blocked-by-rule.ts", "export const resolveBlockedByOverride = () => null;\n");
    release(root, inRelease, "v0.10.0");
    const unreleased = commit("packages/agent-org/src/row-claim/template-fields-rule.ts", "export const templateFieldsReason = () => null;\n");
    setOriginMain(root, unreleased);
    detach(root, base);

    const reason = staleRuleReason({ repoRoot: root, files: SPEC, log: () => {} }) as string;
    assert.match(reason, /BEHIND THE RELEASE THE HOST RUNS \(v0\.10\.0\)/);
    assert.match(reason, /blocked-by-rule\.ts/, "what the release moved");
    assert.doesNotMatch(reason, /template-fields-rule\.ts/, "and NOT what only main holds, which no checkout the host can start has");
  });
});

test("#889: NO release tag cannot tell the release from main: let through and LOGGED, never refused and never silent", () => {
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    const { base, moved } = movedOnOrigin({ root, commit }, ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => null;\n"],
      ["packages/agent-org/src/row-claim/runner-rule.ts", "export const runnerReason = () => 'no';\n"]);
    detach(root, base);
    release(root, moved, "v1.0.0-rc1");
    release(root, moved, "latest");

    const logged: string[] = [];
    assert.equal(staleRuleReason({ repoRoot: root, files: SPEC, log: (line: string) => { logged.push(line); } }), null);
    assert.equal(logged.length, 1, "the fail-open says so");
    assert.match(logged[0], /no release tag/);
    assert.match(logged[0], /runner-rule\.ts/, "naming the files it saw");
  });
});

test("#1014: the rule-file list is DERIVED from row-claim's own import closure, not typed", () => {
  const derived = ruleFiles(resolve(TOOL_ROOT, "src/row-claim.ts"), REPO);
  assert.ok(derived.includes(at("src/row-claim-program.ts")), "the module the entry starts holds the claim, so a stale copy of it is a stale rule");
  assert.ok(derived.includes(at("src/row-claim.ts")), "the entry itself");
  assert.ok(derived.includes(at("src/row-claim/own-pr-health-rule.ts")),
    "and the module whose replacement by #989/#1012 produced half the refusal this row was filed for");
  assert.ok(derived.length >= 5,
    `expected the rule modules beside row-claim.ts, got ${derived.length}: ${derived.join(", ")}`);
  assert.ok(derived.every((f) => [at("src/row-claim.ts"), at("src/row-claim-program.ts")].includes(f) || f.startsWith(at("src/row-claim/"))),
    "and NOTHING else -- the closure reaches merge-guard.ts and board-snapshot.ts, real dependencies of "
    + "the TOOL whose movement says nothing about whether the RULE changed. Folding those in would make "
    + "this the blanket staleness refusal the row rules out");
});

test("#1014: a BLINDED closure walker still refuses -- the one tree this guard is for is the one whose "
  + "walker cannot be trusted", () => {
  const blinded = rulePathspec(resolve(TOOL_ROOT, "src/row-claim.ts"), REPO, { imports: () => [] });
  assert.deepEqual(blinded, [at("src/row-claim.ts"), at("src/row-claim/")],
    "the derivation collapses to the entry, and the RULE DIRECTORY is what is left holding it");

  const { root, commit } = syntheticRepository();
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

test("#3041: the rule directory is the one BESIDE the entry, whatever the layout", () => {
  assert.equal(ruleDirectoryOf("/r/src/row-claim.ts", "/r"), "src/row-claim/");
  assert.equal(ruleDirectoryOf("/r/packages/agent-org/src/row-claim.ts", "/r"), "packages/agent-org/src/row-claim/");
});

test("#3041: a pathspec that matches NO tracked file is CANNOT ASK by name, never 'up to date' -- an empty list and a list of untracked paths alike", () => {
  const { root, commit } = syntheticRepository();
  removingAfter(root, () => {
    const base = commit("src/elsewhere.mjs", "export {};\n");
    setOriginMain(root, base);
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

test("a release this checkout cannot resolve is CANNOT ASK, by the release's name, never up to date", () => {
  const { root, commit } = syntheticRepository();
  setOriginMain(root, commit("packages/agent-org/src/row-claim/own-pr-health-rule.ts", "export {};\n"));
  release(root, "f".repeat(40), "v9.0.0");
  const reason = staleRuleReason({ repoRoot: root, files: SPEC });
  assert.match(reason ?? "", /CANNOT ASK .*newest release \(v9\.0\.0\) is not\s+resolvable here/);
});
