// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` and `herdr` here is a stub on PATH or an injected seam; nothing imported reaches the real one
/**
 * `packages/agent-org/src/wake.ts`, #2401: ONE CODEX REVIEWER PER PULL REQUEST, addressed by herdr name.
 *
 * Its own file, and not a block in `wake.test.ts`, for #2280's reason: that file reaches `gh`, so the token-less
 * acceptance job refused it and verified nothing. Every fact read here -- herdr, GitHub, git -- is an injected seam
 * or a stub on PATH.
 *
 * WHAT IS PINNED, in the row's own order: the instance for PR n is the workspace `reviewer-<n>` started with
 * `A11Y_REVIEWER_SESSION=reviewer-<n>` and the reviewer's own account, IN a checkout of PR n's head that exists before
 * the order is typed; the SAME instance answers the next head, re-pointed; there is NO count limit (12 live and one
 * more is placed); `reviewer-<n>` receives PR n's orders and nobody else's; the checkout goes when the instance does;
 * and the engineer path -- `spawnableRole`, `SPAWN_CAUSES`, `registerSpawn`, the `spare-cycles` ledger -- reads
 * exactly as it did.
 *
 * No test here may write the host's real removal record: `removeReviewCheckout` writes it.
 * A pane that herdr restores after a restart keeps none of the `--env` given to `workspace create`, so a new site that opens or starts a reviewer pane must carry `reviewerEnvironment` and be pinned in (2a).
 * This file has no path that resumes a process, so a pane with no `A11Y_REVIEWER_SESSION` is one this file did not start.
 * `work-tick` must call the teardown on a quiet gate, where a merge produces no order and `wake` never runs, and `wake` must register what it starts: neither is reachable by a test that injects the seam.
 * A reviewer order's own `fallback` is never consulted, since it would name another instance.
 */
import { moduleSource } from "../../lib/source-reading/source-text-reads.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, readFileSync, writeFileSync, chmodSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { deliver } from "../../wake/fyi-queue.ts";
import { route, SPAWN_CAUSES } from "../../wake/exit-and-limits.ts";
import { spawnableRole, REVIEWER_CAUSES, reviewerEnvironment, spawnEnvironment, MAX_SPAWNS_PER_TICK, reviewCheckoutPath } from "../../wake/pull-request-spawn-orders.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../../review/review-trust.ts";
import { spawnableReviewer, isReviewerOrder, liveReviewers, registerReviewer, reviewerPathsFrom, orderPullRequest, reviewerMismatch, prepareReviewCheckout, removeReviewCheckout, withReviewCheckout } from "../../wake/reviewer-tokens-and-checkouts.ts";
import { sparePathsFrom } from "../../wake/session-endings.ts";
import { readReviewerRegistry } from "../../work-gate/causes/org-health-reviewer-auth.ts";
import { REVIEWER_REGISTRY_FILE } from "../../work-gate/vocabulary.ts";
import { parityOwner } from "../../review/review-attribution.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { STUB_STARTED_PANE } from "../started-programs/started-pane.ts";
import { hostFileWithoutStateDirectory } from "../../lib/stand-ins/undeclared-host-fixture.ts";
import { DOOR_SPELLING, escapedForRegex, agents, ROSTER, STUB_MODE, TICK_ENTRY, reviewOrder, NO_ENGINEERS, ROW_ORDER, world, writeGitStub } from "../../wake-reviewer-instance/reviewer-instance-fixture.ts";
import type { RefusalReading } from "./wake-reviewer-instance.types.ts";

test("#2401 (1): with no `reviewer-<n>` live, the order STARTS one -- a codex in a workspace of that name, "
  + "as the reviewer's account, with its own session name in the environment", () => {
  const scene = world();
  const told: string[] = [];
  const out = deliver([reviewOrder(2398)], { agents: agents({ ceo: "working" }), roster: ROSTER }, { ...scene.deps, registerReviewer: (s) => { told.push(s); } });

  assert.match(out.sent[0], /^reviewer-2398 <- reviewer-2398\/draft-awaiting-verdict\/pr-2398\/abc12345 \(STARTED gpt-5\.6-luna\/medium\)$/);
  const [create] = scene.herdr.said("workspace create");
  assert.match(create, /--label reviewer-2398/);
  assert.ok(create.includes(`--env GH_CONFIG_DIR=${REVIEWER_GH_CONFIG_DIR}`), create);
  assert.ok(create.includes("--env A11Y_REVIEWER_SESSION=reviewer-2398"), create);
  assert.ok(create.includes("--env npm_config_cache=/reviews-root/reviewer-2398/node_modules/.cache/npm"),
    `a cache under the instance's own tree, the one place its sandbox can write (#2498); got ${create}`);
  const [start] = scene.herdr.said("agent start");
  assert.match(start, /agent start reviewer-2398 --kind codex --pane wB:p1/, "a codex, named for the pull request");
  assert.deepEqual(told, ["reviewer-2398"], "the start is registered, for the detector and the teardown");
  assert.equal(scene.herdr.said("/clear").length, 0, "a process that has existed for two seconds has nothing to clear");
  assert.match(scene.herdr.said("agent prompt reviewer-2398")[0], /Draft #2398/, "and the order is delivered to it");
});

test("#2401 (1b): the reviewer's own account is `/home/agent/reviewer/gh`, never the workers' -- and an "
  + "override wins key by key", () => {
  assert.equal(REVIEWER_GH_CONFIG_DIR, "/home/agent/reviewer/gh");
  assert.notEqual(REVIEWER_GH_CONFIG_DIR, spawnEnvironment().GH_CONFIG_DIR);
  assert.deepEqual(reviewerEnvironment("reviewer-7", {}, "/r/reviewer-7"), { GH_CONFIG_DIR: "/home/agent/reviewer/gh", ATOMAUT_GH_ROLE: "reviewer",
    A11Y_REVIEWER_SESSION: "reviewer-7", npm_config_cache: "/r/reviewer-7/node_modules/.cache/npm",
    A11Y_APP_TOKEN_DIR: "/r/reviewer-7/node_modules/.cache/app-tokens" });
  assert.equal(reviewerEnvironment("reviewer-7").npm_config_cache, `${reviewCheckoutPath("reviewer-7")}/node_modules/.cache/npm`,
    "the default tree is the instance's own checkout");
  assert.equal(reviewerEnvironment("reviewer-7", { GH_CONFIG_DIR: "/x" }).GH_CONFIG_DIR, "/x");
});

test("#2401 (2): a LIVE idle `reviewer-<n>` answers the next head -- the same instance, NOT cleared (#2483), no second one", () => {
  const scene = world();
  const told: string[] = [];
  const out = deliver([reviewOrder(2398, "verdict-comment-unreviewed")], { agents: agents({ "reviewer-2398": "idle" }), roster: ROSTER }, { ...scene.deps, registerReviewer: (s) => { told.push(s); } });
  assert.deepEqual(out.sent, ["reviewer-2398 <- reviewer-2398/verdict-comment-unreviewed/pr-2398/abc12345 (no clear)"]);
  assert.equal(scene.herdr.said("workspace create").length, 0, "no second workspace under a label that exists");
  assert.equal(scene.herdr.said("agent start").length, 0);
  assert.equal(scene.herdr.said("/clear").length, 0, "an instance's context is its one pull request: never cleared (#2483)");
  assert.deepEqual(told, [], "and a reused instance is not re-registered");
});

test("#2401: a `reviewer-<n>` that is WORKING waits for the next tick -- it is not started a second time", () => {
  const scene = world();
  const out = deliver([reviewOrder(2398)], { agents: agents({ "reviewer-2398": "working" }), roster: ROSTER }, scene.deps);
  assert.deepEqual(out.sent, []);
  assert.match(out.refused[0], /"reviewer-2398" is working/);
  assert.equal(scene.herdr.said("workspace create").length, 0);
  assert.equal(scene.co.trees.size, 0, "and no tree was prepared for an order that was not going to be sent");
});

test("#2401: `route` finds the instance by its herdr LABEL, so an order addressed to it needs no roster entry", () => {
  assert.deepEqual(route("reviewer-2398", agents({ "reviewer-2398": "idle" }), { roster: ROSTER }), { label: "reviewer-2398" });
  const unlabelled = route("reviewer-2398", agents({}), { roster: ROSTER }) as RefusalReading;
  assert.match(String(unlabelled.refusal), /no workspace labelled/);
});

test("#2401 (1c): the owner of PR n is `reviewer-<n>` for every n, and no two pull requests share one", () => {
  const spread = [1, 2, 3, 4, 9, 10, 2398, 2410];
  assert.deepEqual(spread.map(parityOwner), spread.map((n) => `reviewer-${n}`));
  assert.equal(new Set(spread.map(parityOwner)).size, spread.length, "a name is never reused for another pull request");
});

test("#2401 (2c) NO COUNT LIMIT: with TWELVE instances already live, an order for one more is PLACED and started", () => {
  const twelve = agents(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`reviewer-${101 + i}`, i % 2 ? "working" : "idle"])));
  const scene = world();
  const out = deliver([reviewOrder(2398)], { agents: twelve, roster: ROSTER }, scene.deps);
  assert.equal(out.sent.length, 1, `placed, not refused; got ${JSON.stringify(out.refused)}`);
  assert.deepEqual(out.refused, []);
  assert.equal(scene.herdr.said("workspace create").length, 1);
  assert.match(scene.herdr.said("agent start")[0], /agent start reviewer-2398 /);
});

test("#2401 (2d): TWO waiting pull requests are BOTH started in one tick, and no refusal anywhere names a count", () => {
  const scene = world();
  const out = deliver([reviewOrder(201), reviewOrder(202), reviewOrder(203)], { agents: agents({}), roster: ROSTER }, scene.deps);
  assert.equal(out.sent.length, 3, JSON.stringify(out.refused));
  assert.equal(scene.herdr.said("workspace create").length, 3);
  assert.deepEqual(scene.herdr.said("workspace create").map((c) => /--label (\S+)/.exec(c)?.[1]), ["reviewer-201", "reviewer-202", "reviewer-203"]);
  const refusals = [
    deliver([reviewOrder(9)], { agents: agents({ "reviewer-9": "working" }), roster: ROSTER }, scene.deps).refused[0],
    deliver([reviewOrder(9)], { agents: agents({}), roster: ROSTER }, world({ failFetch: true }).deps).refused[0],
  ];
  for (const line of refusals) assert.doesNotMatch(line, /ceiling|live reviewer instance|MAX_|already started \d+/i, line);
});

test("#2401 (2e): an instance the tick STARTED and herdr does not list now is REFUSED, not started a second time -- "
  + "the partial-list case the old per-tick limit stood for, with a named cause", () => {
  const scene = world();
  const registry = { "reviewer-2398": { spawnedAt: Date.UTC(2026, 8, 24, 12, 0, 0) } };
  const out = deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, { ...scene.deps, registry: () => registry });
  assert.deepEqual(out.sent, []);
  assert.match(out.refused[0], /"reviewer-2398" was started at 2026-09-24T12:00:00\.000Z and herdr does not list it now/);
  assert.match(out.refused[0], /delete its key from reviewer-instances\.json/);
  assert.equal(scene.herdr.said("workspace create").length, 0, "no second process under a label that may already be live");
  assert.deepEqual(scene.co.trees.size, 0, "and no tree was prepared for it");
});

test("#2401: the retired standing pair are NOT instances -- they are not counted and not started into", () => {
  const standing = agents({ reviewer: "idle", "reviewer-2": "idle", "reviewer-101": "working", "reviewer-102": "working" });
  assert.deepEqual(liveReviewers(standing), ["reviewer-101", "reviewer-102"]);
  assert.ok("session" in spawnableReviewer(reviewOrder(105), standing));
  assert.equal(isReviewerOrder({ session: "reviewer-2", cause: "draft-awaiting-verdict" }), false,
    "`reviewer-2` is the retired pane, so no instance is ever started under its name");
  assert.equal(isReviewerOrder({ session: "reviewer", cause: "draft-awaiting-verdict" }), false);
});

test("#2401: only the two reviewer causes start an instance -- a `pr-checks-failing` order to `reviewer-<n>` does not", () => {
  assert.deepEqual([...REVIEWER_CAUSES], ["draft-awaiting-verdict", "verdict-comment-unreviewed"]);
  assert.equal(isReviewerOrder({ session: "reviewer-9", cause: "pr-checks-failing" }), false);
  assert.equal(isReviewerOrder({ session: "worker-4", cause: "draft-awaiting-verdict" }), false);
  const scene = world();
  const out = deliver([reviewOrder(9, "pr-checks-failing")], { agents: agents({}), roster: ROSTER }, scene.deps);
  assert.equal(scene.herdr.said("workspace create").length, 0);
  assert.equal(out.refused.length, 1);
});

test("#2401 (7e): the checkout is REAL git, not only a fake -- fetched from `refs/pull/<n>/head`, re-pointed on a push, "
  + "removed with its ref", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-rv-real-git-"));
  try {
    assertRealGitCheckout(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertRealGitCheckout(directory: string) {
  const git = (cwd: string, ...arguments_: string[]) => {
    const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...arguments_],
      { cwd, encoding: "utf8", env: sandboxGitEnvironment() });
    assert.equal(result.status, 0, `git ${arguments_.join(" ")}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const origin = join(directory, "origin");
  mkdirSync(origin);
  git(origin, "init", "-q", "-b", "main");
  writeFileSync(join(origin, "a.txt"), "one\n");
  mkdirSync(join(origin, "packages", "a"), { recursive: true });
  writeFileSync(join(origin, "packages", "a", "index.js"), "// package a\n");
  writeFileSync(join(origin, "packages", "a", "package.json"), JSON.stringify({ name: "@a11ign/a" }));
  git(origin, "add", "."); git(origin, "commit", "-q", "-m", "one");
  const first = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/7/head", first);
  const primary = join(directory, "primary");
  git(directory, "clone", "-q", origin, primary);
  mkdirSync(join(primary, "node_modules", "left-pad"), { recursive: true });
  const root = join(directory, "reviews");

  const one = prepareReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary });
  assert.deepEqual(one, { path: join(root, "reviewer-7"), head: first }, JSON.stringify(one));
  assert.equal(readFileSync(join(root, "reviewer-7", "a.txt"), "utf8"), "one\n");
  const modules = join(root, "reviewer-7", "node_modules");
  assert.equal(realpathSync(join(modules, "left-pad")), realpathSync(join(primary, "node_modules", "left-pad")),
    "a third-party package resolves to the tick's checkout, with no install");
  assert.equal(realpathSync(join(modules, "@a11ign", "a")), realpathSync(join(root, "reviewer-7", "packages", "a")),
    "and an `@a11ign/*` one to THIS tree, never to the primary's source");

  writeFileSync(join(origin, "a.txt"), "two\n");
  git(origin, "commit", "-aq", "-m", "two");
  const second = git(origin, "rev-parse", "HEAD");
  git(origin, "update-ref", "refs/pull/7/head", second);
  const two = prepareReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary });
  assert.deepEqual(two, { path: join(root, "reviewer-7"), head: second }, "the SAME path, at the new head");
  assert.equal(readFileSync(join(root, "reviewer-7", "a.txt"), "utf8"), "two\n");

  git(primary, "update-ref", "refs/review/pr-7-base", second);
  assert.equal(removeReviewCheckout({ pr: 7, session: "reviewer-7", root, repoRoot: primary }), null);
  assert.equal(existsSync(join(root, "reviewer-7")), false, "the tree is gone");
  assert.equal(git(primary, "worktree", "list", "--porcelain").includes("reviewer-7"), false, "and so is its metadata");
  assert.equal(spawnSync("git", ["-C", primary, "rev-parse", "--verify", "-q", "refs/review/pr-7"], { env: sandboxGitEnvironment() }).status, 1, "and its ref");
  assert.equal(spawnSync("git", ["-C", primary, "rev-parse", "--verify", "-q", "refs/review/pr-7-base"], { env: sandboxGitEnvironment() }).status, 1, "and its base's ref (A11-375)");
  const gone = prepareReviewCheckout({ pr: 404, session: "reviewer-404", root, repoRoot: primary });
  assert.match(String((gone as RefusalReading).refusal), /no review checkout for PR #404/, "a pull request with no head is refused");
}

test("#2498 (2a): `A11Y_REVIEWER_SESSION` reaches the pane by EVERY path the tick has -- a start whose caller named other "
  + "variables, and an order to a live instance it did not start", () => {
  const started = world();
  deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, { ...started.deps, reviewerEnv: { A_OTHER: "1", GH_CONFIG_DIR: "/x" } });
  const [create] = started.herdr.said("workspace create");
  assert.ok(create.includes("--env A11Y_REVIEWER_SESSION=reviewer-2398"), `a caller's variables are laid OVER the reviewer's, not instead of them: ${create}`);
  assert.ok(create.includes("--env A_OTHER=1") && create.includes("--env GH_CONFIG_DIR=/x"), "and win key by key");

  const live = world();
  deliver([reviewOrder(2398)], { agents: agents({ "reviewer-2398": "idle" }), roster: ROSTER }, live.deps);
  const [typed] = live.herdr.said("agent prompt reviewer-2398");
  assert.ok(typed.includes(`A11Y_REVIEWER_SESSION=reviewer-2398 ${DOOR_SPELLING} `),
    "a pane the tick did not start (herdr's restore of a live agent after a restart) holds no variable, so the ORDER carries the name: it is the one thing every path delivers");
  assert.match(typed, /node_modules\/\.cache\/npm/, "and the cache path, for the same pane");
});

test("#2498 (2b): the tick has exactly ONE way to open a reviewer's pane and ONE to start its agent -- and neither is a resume", () => {
  const wake = moduleSource("wake.ts");
  const source = readFileSync(fileURLToPath(new URL("../../agents/herdr-agents.ts", import.meta.url)), "utf8");
  assert.doesNotMatch(wake, /"workspace",\s*"create"|"agent",\s*"start"/, "the tick opens a pane and starts an agent only through herdr-agents.ts");
  assert.equal((source.match(/"workspace",\s*"create"/g) ?? []).length, 1, "the one `workspace create`, in openPane");
  assert.equal((source.match(/"agent",\s*"start"/g) ?? []).length, 1, "the one `agent start`, in agentStartArgs");
  assert.doesNotMatch(wake + source, /["'`]codex["'`]\s*,\s*["'`]resume["'`]|--resume/, "and no codex/claude process is resumed from here");
});

test("#2498 (2c): the order names the dependencies, the cache and the session for ANY pane, on the first head and on every later one", () => {
  const order = withReviewCheckout({ prompt: "P", session: "reviewer-7" }, { path: "/r/reviewer-7", head: "a".repeat(40) }, 7).prompt;
  assert.match(order, /already linked in \(`node_modules`/);
  assert.match(order, /`\/r\/reviewer-7\/node_modules\/\.cache\/npm`, the one place npm can write: set `npm_config_cache` to it/);
  assert.match(order, new RegExp("SIGN AS `reviewer-7`.*`A11Y_REVIEWER_SESSION=reviewer-7 " + escapedForRegex(DOOR_SPELLING) + " <n> <convinced\\|not-convinced> <file>`"));
});


/**
 * One `## ` section of a file: from its heading to the next `## `, so a phrase elsewhere in the file cannot satisfy a pin on it.
 * @param text the whole file
 * @param heading the heading that opens the section
 */
function section(text: string, heading: RegExp): string {
  const start = text.search(heading);
  assert.notEqual(start, -1, `no section matching ${heading}`);
  const rest = text.slice(start + 1);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

/** #1604: this subtest reads a11ign's own `reviewer.md` brief (docs/project-tree-dependency.md, row 1604). The fixture project's copy is a stub, so it skips there and runs wherever the tracked `packages/` tree is present. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture's reviewer.md is a stub: this asserts a11ign's own reviewer brief text, which only the a11ign checkout carries";

test("#2498 (3): `reviewer.md` pins the rule for a verdict whose Acceptance did not execute -- environmental is never "
  + "`not runnable`, a `convinced` names the CI run it relies on, and an environment that still fails posts NO review (#3049)", { skip: SKIP_FIXTURE }, () => {
  const document = readFileSync(join(HOME_CHECKOUT, ".agent-org/roles/reviewer.md"), "utf8");
  const rule = section(document, /^## A verdict whose Acceptance did not execute/m).replaceAll(/\s+/g, " ");
  assert.match(rule, /never says the Acceptance is "not runnable" for an ENVIRONMENTAL reason/);
  assert.match(rule, /A `convinced` verdict whose Acceptance did not execute for you may rely on a named CI run\*\* \(run id or job URL\) in the verdict line/);
  assert.match(rule, /If it still does not execute, post NO review/);
  assert.doesNotMatch(rule, /not convinced \(environment\) —/);
});

test("#2401 (8a): an order for PR m is NEVER routed to `reviewer-<n>`, even when it is idle and the only reviewer alive", () => {
  const scene = world();
  const onlyOne = agents({ "reviewer-5": "idle" });
  const out = deliver([reviewOrder(6)], { agents: onlyOne, roster: ROSTER }, scene.deps);
  assert.equal(out.sent.length, 1, "PR 6's order was placed -- on a NEW instance");
  assert.deepEqual(scene.herdr.said("agent prompt").map((c) => c.split(" ", 5)[4]), ["reviewer-6"]);
  assert.equal(scene.herdr.said("agent prompt reviewer-5").length, 0, "`reviewer-5` was not prompted");
  assert.equal(scene.herdr.said("/clear").length, 0, "nor cleared");
});

test("#2401 (8b): an order MIS-ADDRESSED to `reviewer-<n>` for another pull request is REFUSED with the reason -- "
  + "by cause key, whatever the cause, and one that names no pull request at all", () => {
  const scene = world();
  const wrong = { ...reviewOrder(5), causeKey: "reviewer-5/draft-awaiting-verdict/pr-6/abc12345" };
  const out = deliver([wrong], { agents: agents({ "reviewer-5": "idle" }), roster: ROSTER }, scene.deps);
  assert.deepEqual([out.sent, scene.herdr.said("agent prompt")], [[], []]);
  assert.match(out.refused[0], /"reviewer-5" reviews PR #5 and nothing else, and this order is about PR #6/);

  const other = { session: "reviewer-5", cause: "pr-checks-failing", causeKey: "reviewer-5/pr-checks-failing/pr-6/x",
    prompt: "checks" };
  assert.match(deliver([other], { agents: agents({ "reviewer-5": "idle" }), roster: ROSTER }, scene.deps).refused[0], /about PR #6/);

  const nameless = { ...reviewOrder(5), causeKey: "reviewer-5/draft-awaiting-verdict" };
  assert.match(deliver([nameless], { agents: agents({ "reviewer-5": "idle" }), roster: ROSTER }, scene.deps).refused[0], /about no pull request/);
  assert.equal(scene.herdr.said("agent prompt").length, 0, "FAIL CLOSED: not one prompt in all three");
});

test("#2401 (8c): a FALLBACK cannot carry another pull request's order into an instance", () => {
  const scene = world();
  const viaFallback = { session: "worker-9", fallback: "reviewer-5", cause: "trunk-red", causeKey: "trunk-red/pr-6/abc", prompt: "red" };
  const out = deliver([viaFallback], { agents: agents({ "reviewer-5": "idle" }), roster: ROSTER }, scene.deps);
  assert.deepEqual([out.sent, scene.herdr.said("agent prompt")], [[], []]);
  assert.match(out.refused[0], /"reviewer-5" reviews PR #5 and nothing else/);
  const reviewerFallback = { ...reviewOrder(6), fallback: "reviewer-5" };
  const placed = deliver([reviewerFallback], { agents: agents({ "reviewer-5": "idle" }), roster: ROSTER }, scene.deps);
  assert.equal(placed.sent.length, 1);
  assert.equal(scene.herdr.said("agent prompt reviewer-5").length, 0);
});

test("#2401 (8d): `orderPullRequest` and `reviewerMismatch` read the cause key, and judge only an INSTANCE's label", () => {
  assert.equal(orderPullRequest({ causeKey: "reviewer-7/draft-awaiting-verdict/pr-7/abc" }), 7);
  assert.equal(orderPullRequest({ causeKey: "engineers/ready-row-unclaimed/2131" }), null);
  assert.equal(orderPullRequest({ causeKey: "x/pr-07/y" }), null, "a leading zero is not a pull request number");
  assert.equal(reviewerMismatch({ causeKey: "a/pr-7/b" }, "reviewer-7"), null);
  assert.notEqual(reviewerMismatch({ causeKey: "a/pr-8/b" }, "reviewer-7"), null);
  for (const label of ["worker-4", "reviewer", "reviewer-2", "engineers", "ceo"]) {
    assert.equal(reviewerMismatch({ causeKey: "a/pr-8/b" }, label), null, `${label} is not an instance`);
  }
});

test("#2401 (3b): `spawnableRole`, `SPAWN_CAUSES` and `MAX_SPAWNS_PER_TICK` read exactly as before -- a reviewer "
  + "cause is still not a pilot cause", () => {
  assert.deepEqual([...SPAWN_CAUSES], ["ready-row-unclaimed"]);
  assert.equal(MAX_SPAWNS_PER_TICK, 1);
  const refused = spawnableRole(reviewOrder(5), NO_ENGINEERS, { roster: ROSTER }) as RefusalReading;
  assert.match(refused.refusal, /no spawn: the pilot covers the engineer pool, and this order is addressed to "reviewer-5"/);
  assert.deepEqual(spawnableRole(ROW_ORDER, NO_ENGINEERS, { roster: ROSTER }), { role: "worker-2131" });
});

test("#2401 (3c): an engineer order still starts an engineer and REGISTERS it as a spare -- a reviewer start in the "
  + "same tick neither spends its allowance nor touches the spare registry", () => {
  const scene = world();
  const spares: string[] = [];
  const reviewers: string[] = [];
  const out = deliver([reviewOrder(2398), ROW_ORDER], { agents: NO_ENGINEERS, roster: ROSTER }, { ...scene.deps, registerSpawn: (r) => { spares.push(r); }, registerReviewer: (s) => { reviewers.push(s); } });
  assert.equal(out.sent.length, 2, "both were started in one tick: each has its own allowance");
  assert.deepEqual(spares, ["worker-2131"], "only the ENGINEER start reaches `registerSpawn`, which feeds `spare-cycles`");
  assert.deepEqual(reviewers, ["reviewer-2398"]);
  assert.match(out.sent.join("\n"), /worker-2131 <- engineers\/ready-row-unclaimed\/2131 \(STARTED sonnet\/high\)/);
});

test("#2401 (3d): the reviewer registry is its OWN file -- it is never the spare registry or the `spare-cycles` ledger", () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-rv-paths-"));
  try {
    assertReviewerRegistryIsOwnFile(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertReviewerRegistryIsOwnFile(directory: string) {
  const ledger = join(directory, "wake-ledger");
  const rv = reviewerPathsFrom(ledger);
  const sp = sparePathsFrom(ledger);
  assert.equal(rv.registry, join(directory, REVIEWER_REGISTRY_FILE));
  assert.ok(![sp.registry, sp.cycles].includes(rv.registry) && ![sp.registry, sp.cycles].includes(rv.endings));
  registerReviewer(rv, "reviewer-77", { now: 1234 });
  assert.deepEqual(readReviewerRegistry(rv.registry), { "reviewer-77": { spawnedAt: 1234 } },
    "what `wake` writes is what the gate's detector reads");
  assert.equal(existsSync(sp.cycles), false, "a reviewer start writes no `spare-cycles` line");
  assert.equal(existsSync(sp.registry), false);
}

/** The real tick links the review tree's dependencies from ITS checkout's `node_modules`, so this subtest needs a checkout that has them installed. The acceptance fixture is a project tree with none, and its checkout is what the spawned tick reads, so it skips there. */
const SKIP_NO_INSTALLED_DEPENDENCIES = existsSync(join(HOME_CHECKOUT, "node_modules")) ? false
  : "the tick's checkout (the fixture project in the acceptance run) has no node_modules, so the review tree has no dependencies to link from it";

test("#2401 THE WAKE ENTRY: a started reviewer instance is REGISTERED with its start time, in a file of its own", { skip: SKIP_NO_INSTALLED_DEPENDENCIES }, () => {
  const directory = mkdtempSync(join(tmpdir(), "wake-rv-reg-"));
  try {
    assertStartRegistersInOwnFile(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertStartRegistersInOwnFile(directory: string) {
  const ledger = join(directory, "wake-ledger");
  writeFileSync(join(directory, "herdr"), "#!/bin/sh\necho \"$*\" >> " + join(directory, "herdr-calls")
    + "\ncase \"$*\" in\n  *'workspace list') printf '%s' '{\"result\":{\"workspaces\":[]}}' ;;\n"
    + "  *'workspace create'*) printf '%s' '{\"result\":{\"root_pane\":{\"pane_id\":\"wB:p1\"},\"workspace\":{\"workspace_id\":\"wB\"}}}' ;;\n"
    + STUB_STARTED_PANE
    + "  *) : ;;\nesac\n");
  chmodSync(join(directory, "herdr"), STUB_MODE);
  writeFileSync(join(directory, "gh"), "#!/bin/sh\nprintf '%s' '[]'\n");
  chmodSync(join(directory, "gh"), STUB_MODE);
  writeGitStub(directory);
  const before = Date.now();
  const ran = spawnSync(process.execPath, [TICK_ENTRY.replace("work-tick.ts", "commands/wake-cli.ts"), `--ledger=${ledger}`,
    "--roster=worker-4"], { input: `${JSON.stringify(reviewOrder(2398))}\n`, encoding: "utf8",
    env: { ...process.env, HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), PATH: `${directory}:${process.env.PATH ?? ""}`, A11Y_MEMINFO_PATH: idleMeminfo(directory) } });
  assert.match(ran.stdout, /WOKE reviewer-2398 <- reviewer-2398\/draft-awaiting-verdict\/pr-2398\/abc12345 \(STARTED gpt-5\.6-luna\/medium\)/, ran.stderr);
  const registry = JSON.parse(readFileSync(reviewerPathsFrom(ledger).registry, "utf8"));
  assert.deepEqual(Object.keys(registry), ["reviewer-2398"]);
  assert.ok(registry["reviewer-2398"].spawnedAt >= before, "stamped at the start, which the detector compares to `last_refresh`");
  assert.equal(existsSync(sparePathsFrom(ledger).registry), false, "the engineer registry is untouched");
  const tree = join(directory, "reviews", "reviewer-2398");
  assert.equal(existsSync(tree), true, "the checkout the order names exists");
  assert.match(readFileSync(join(directory, "herdr-calls"), "utf8"), new RegExp(`workspace create .*--cwd ${tree}`),
    "and the workspace was opened in it");
  assert.match(readFileSync(join(directory, "herdr-calls"), "utf8"), new RegExp(String.raw`--env A11Y_REVIEWER_SESSION=reviewer-2398 --env npm_config_cache=${tree}/node_modules/\.cache/npm`),
    "with its own name and a cache it can write, from the real entry");
  assert.equal(realpathSync(join(tree, "node_modules", "@a11ign", "a")), realpathSync(join(tree, "packages", "a")),
    "and the tree's dependencies were linked in BEFORE the pane opened, by the real entry");
  assert.match(readFileSync(join(directory, "git-calls"), "utf8"), /fetch --quiet origin \+refs\/pull\/2398\/head:refs\/review\/pr-2398/);
}

/**
 * A `/proc/meminfo` for an idle host, for a test that drives the wake ENTRY and is not about memory.
 * The memory gate reads the host unless it is told a file, so a test that is not about memory is handed this one.
 * @param directory the directory the file is written into
 */
function idleMeminfo(directory: string) {
  const path = join(directory, "meminfo");
  writeFileSync(path, "MemTotal:       31594708 kB\nMemAvailable:   23830268 kB\n");
  return path;
}
