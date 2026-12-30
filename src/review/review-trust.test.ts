/**
 * agent-org#1311: A PULL REQUEST FROM OUTSIDE THE ORG IS READ, NEVER RUN.
 *
 * WHAT IS PINNED, through the paths the order really takes: `reviewTrustOf` decides the trust, `deliver` prepares the checkout and
 * starts the reviewer, and the recorders say what reached herdr, git and the door. A fork pull request and a same-repository pull request by
 * an account the host did not name are each read-only: no dependency link, no `gh` identity in the pane, the codex sandbox set to read-only,
 * and a prompt that forbids running anything. A pull request by a declared author in the org's own repository is started EXACTLY as before.
 *
 * The explicit identities below are the host's declaration as a test writes it: `declaredIdentities()` reads the machine's own `hosts.yml`,
 * and a test does not read that.
 *
 * The door test reads `host-units/` as text, because that module reads git history and this test does not import it (the history ratchet
 * in `src/packaging/work-gate-orders/work-gate.test.ts`).
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import type { HostConfig } from "../host/host-config.types.ts";
import { moduleSource } from "../lib/source-reading/source-text-reads.ts";
import { DEPENDENCY_BOT_LOGIN } from "../pulls/pr-state/dependency-bot-login.ts";
import { reviewerDoorPath } from "../reviewer/reviewer-door-path.ts";
import { spawnInvocation } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";
import type { ReviewTrust } from "./review-trust.ts";
import { AUTOMATION_WRITER_LOGIN, declaredIdentities, INSIDE, isDeclaredLogin, OUTSIDE, outsideReviewArguments, outsideReviewerEnvironment, reviewTrustOf, workersAppLogin } from "./review-trust.ts";
import type { DeclaredIdentities, TrustedPullRequest } from "./review-trust.types.ts";
const DECLARED: DeclaredIdentities = { exact: ["worker-1"], pattern: [DEPENDENCY_BOT_LOGIN, AUTOMATION_WRITER_LOGIN] };

test("#1311: INSIDE only when the pull request is not from a fork AND its author is declared; everything else is OUTSIDE", () => {
  const cases: [string, unknown, TrustedPullRequest, ReviewTrust][] = [
    ["a same-repository pull request by a declared author", "a", { isCrossRepository: false, author: { login: "worker-1" } }, INSIDE],
    ["the same, with the login in another case", "a", { isCrossRepository: false, author: { login: "WORKER-1" } }, INSIDE],
    ["a same-repository pull request by a declared App", "a", { isCrossRepository: false, author: { login: "app/octo-sts" } }, INSIDE],
    ["a same-repository pull request by dependabot", "a", { isCrossRepository: false, author: { login: "dependabot[bot]" } }, INSIDE],
    ["a FORK by a declared author: the author is not enough", "a", { isCrossRepository: true, author: { login: "worker-1" } }, OUTSIDE],
    ["a same-repository pull request by an account the host did not name", "a", { isCrossRepository: false, author: { login: "mallory-human" } }, OUTSIDE],
    ["a pull request whose fork flag GitHub did not return", "a", { author: { login: "worker-1" } }, OUTSIDE],
    ["a fork flag that is not the boolean false", "a", { isCrossRepository: "false", author: { login: "worker-1" } }, OUTSIDE],
    ["a same-repository pull request with no author", "a", { isCrossRepository: false }, OUTSIDE],
    ["a same-repository pull request whose author was deleted", "a", { isCrossRepository: false, author: JSON.parse("null") }, OUTSIDE],
    ["no pull request at all", "a", null as never, OUTSIDE],
  ];
  for (const [name, , pr, want] of cases) {
    assert.equal(reviewTrustOf(pr as never, DECLARED), want, name);
  }
});

test("#1311: a declared login is matched exactly or by the bot patterns, case-insensitively, and never by a prefix", () => {
  assert.equal(isDeclaredLogin("", DECLARED), false);
  assert.equal(isDeclaredLogin("worker-10", DECLARED), false, "`worker-1` does not declare `worker-10`");
  assert.equal(isDeclaredLogin("app/octo-sts-evil", DECLARED), false, "an App named as a prefix of a declared one is not it");
  assert.equal(isDeclaredLogin("octo-sts[bot]", DECLARED), true);
  assert.equal(isDeclaredLogin("DanBeckDev", { exact: ["danbeckdev"], pattern: [] }), true);
});

test("agent-org#2023: the Copilot coding agent's pull requests are the org's own, in both spellings, and never by a look-alike App", () => {
  const declared = declaredIdentities({ host: { unreadable: "the host declaration" } });
  assert.equal(isDeclaredLogin("app/copilot-swe-agent", declared), true);
  assert.equal(isDeclaredLogin("copilot-swe-agent[bot]", declared), true);
  assert.equal(isDeclaredLogin("app/copilot-swe-agent-evil", declared), false, "an App named as a prefix of it is not it");
  assert.equal(reviewTrustOf({ isCrossRepository: false, author: { login: "app/copilot-swe-agent" } }, declared), INSIDE);
  assert.equal(reviewTrustOf({ isCrossRepository: true, author: { login: "app/copilot-swe-agent" } }, declared), OUTSIDE, "a fork is still a stranger's");
});

test("#1311: an outside reviewer's codex runs read-only: every sandbox pair is replaced by one read-only pair, last", () => {
  assert.deepEqual(outsideReviewArguments(["exec", "-c", 'sandbox_mode="workspace-write"', "-m", "gpt-5.6-luna"]),
    ["exec", "-m", "gpt-5.6-luna", "-c", 'sandbox_mode="read-only"']);
  assert.deepEqual(outsideReviewArguments(["-c", 'sandbox_mode="danger-full-access"', "-c", "approval_policy=\"never\""]),
    ["-c", "approval_policy=\"never\"", "-c", 'sandbox_mode="read-only"'], "a second pair is dropped too; the read-only one is the one codex gets");
});

test("#1311: an outside reviewer's pane carries no account: no GH_CONFIG_DIR, no token, no reviewer role, no npm cache", () => {
  const environment = outsideReviewerEnvironment("reviewer-7000", null);
  assert.deepEqual(environment, { A11Y_REVIEWER_SESSION: "reviewer-7000" });
  assert.deepEqual(outsideReviewerEnvironment("reviewer-7000", "a11ign/agent-org"), { A11Y_REVIEWER_SESSION: "reviewer-7000", GH_REPO: "a11ign/agent-org" });
});

test("#1311: the door the gate posts through is the door the host installs -- one reviewerDoorPath, which both import", () => {
  const hostUnits = moduleSource("host-units.ts");
  assert.match(hostUnits, /import \{ reviewerDoorPath \} from "(?:\.\.\/)+reviewer\/reviewer-door-path\.ts";/, "what the host installs");
  assert.match(moduleSource("ticket-mode/reviewer-port/gate-modules.ts"), /reviewer\/reviewer-door-path\.ts"/, "what the gate posts through");
  assert.doesNotMatch(hostUnits, /export (?:function|const) reviewerDoorPath/);
  assert.equal(reviewerDoorPath({ reviewerBin: "/x/bin" }), "/x/bin/pr-review-verdict");
});

test("a codex spawn with a claimed tree is the ENGINEER: danger-full-access, the measured posture that commits and pushes; a spawn with no claim -- the reviewer -- keeps its workspace-write bytes (PR review, 2026-12-06)", () => {
  const reviewer = spawnInvocation({ cause: "draft-awaiting-verdict" }, "reviewer-7102", { pane: "wB:p1", override: {} });
  const engineer = spawnInvocation({ cause: "draft-awaiting-verdict" }, "reviewer-7102", { pane: "wB:p1", override: {}, claimedWorktree: "/clone/wt" });
  assert.ok(!("refusal" in reviewer) && !("refusal" in engineer));
  assert.ok(reviewer.args.join(" ").includes('sandbox_mode="workspace-write"'), "no claimed tree: today's bytes, byte for byte -- the reviewer reads and never commits");
  assert.ok(engineer.args.join(" ").includes('sandbox_mode="danger-full-access"'), "the claimed tree marks the engineer: workspace-write cannot git add ANYWHERE on codex-cli 0.163.0, writable_roots included (measured 2026-12-06, see agentArgs's codex branch)");
  assert.ok(!engineer.args.join(" ").includes('sandbox_mode="workspace-write"'), "the two postures are exclusive, not stacked");
});

/**
 * Writes a `hosts.yml` under each of the workers' and leads' `gh` directories of `root`, and declares the identities those files name.
 * @param root The folder the two directories are made in.
 */
function declaredFromGhDirectories(root: string): DeclaredIdentities {
  for (const [directory, login] of [["workers", "org-workers"], ["leads", "org-leads"]]) {
    mkdirSync(join(root, directory, "gh"), { recursive: true });
    writeFileSync(join(root, directory, "gh", "hosts.yml"), `github.com:\n    user: ${login}\n    git_protocol: https\n`);
  }
  const host = { gh: { workers: join(root, "workers"), leads: join(root, "leads"), leadsHeader: [], leadsWorkspaces: [] } } as unknown as HostConfig;
  return declaredIdentities({ host });
}

/**
 * The declared logins of the workers' and leads' accounts are the org's own, and a stranger's is not.
 * @param declared The identities declared from the `gh` directories.
 */
function assertDeclaredWorkersAndLeads(declared: DeclaredIdentities) {
  assert.equal(isDeclaredLogin("org-workers", declared), true, JSON.stringify(declared.exact));
  assert.equal(isDeclaredLogin("org-leads", declared), true, JSON.stringify(declared.exact));
  assert.equal(reviewTrustOf({ isCrossRepository: false, author: { login: "org-workers" } }, declared), INSIDE);
  assert.equal(reviewTrustOf({ isCrossRepository: false, author: { login: "a-stranger" } }, declared), OUTSIDE);
}

test("the workers' and leads' accounts are declared from their `gh` config directories (`<dir>/gh`), so a worker's pull request is the org's own", () => {
  const root = mkdtempSync(join(tmpdir(), "declared-identities-"));
  try {
    assertDeclaredWorkersAndLeads(declaredFromGhDirectories(root));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const hostOf = (workers: unknown): HostConfig => ({ github: { identity: { workers } } }) as unknown as HostConfig;

test("HEY-245: the workers' App login is `<slug>[bot]`, and null for user accounts, an App with no slug and no host", () => {
  assert.equal(workersAppLogin({ host: hostOf({ mode: "github-apps", appId: "1", keyPath: "/k", slug: "x-workers" }) }), "x-workers[bot]");
  assert.equal(workersAppLogin({ host: hostOf({ mode: "user-accounts" }) }), null);
  assert.equal(workersAppLogin({ host: hostOf({ mode: "github-apps", appId: "1", keyPath: "/k" }) }), null);
  assert.equal(workersAppLogin({ host: { unreadable: "the host declaration" } }), null);
});
