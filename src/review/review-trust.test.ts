// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` and `herdr` here is a recorder or an injected seam; the pull requests are in memory and nothing reaches GitHub
/**
 * agent-org#1311: A PULL REQUEST FROM OUTSIDE THE ORG IS READ, NEVER RUN.
 *
 * WHAT IS PINNED, through the paths the order really takes: `perPullRequestOrders` decides the trust, `deliver` prepares the checkout and
 * starts the reviewer, and the recorders say what reached herdr, git and the door. A fork pull request and a same-repository pull request by
 * an account the host did not name are each read-only: no dependency link, no `gh` identity in the pane, the codex sandbox set to read-only,
 * and a prompt that forbids running anything. A pull request by a declared author in the org's own repository is started EXACTLY as before.
 *
 * The explicit identities below are the host's declaration as a test writes it: `declaredIdentities()` reads the machine's own `hosts.yml`,
 * and a test does not read that.
 *
 * The door test reads `host-units.ts` as text, because that module reads git history and this test does not import it (the history ratchet
 * in `src/packaging/work-gate-orders/work-gate.test.ts`).
 */
import { test } from "node:test";
import { readFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HostConfig } from "../host/host-config.types.ts";
import { perPullRequestOrders } from "../work-gate/pr-orders.ts";
import { deliver } from "../wake/fyi-queue.ts";
import { spawnInvocation, reviewerEnvironment } from "../wake/pull-request-spawn-orders.ts";
import { postOutsideVerdictsOf } from "../wake/fyi-delivery-and-limits.ts";
import { DEPENDENCY_BOT_LOGIN } from "../pulls/dependency-bot-login.ts";
import { reviewerDoorPath } from "../reviewer/reviewer-door-path.ts";
import { startedPanes } from "../packaging/started-programs/started-pane.ts";
import { testEach } from "../lib/test-each.ts";
import { AUTOMATION_WRITER_LOGIN, INSIDE, OUTSIDE, REVIEWER_GH_CONFIG_DIR, declaredIdentities, isDeclaredLogin, workersAppLogin, outsidePrompt, outsideReviewerEnvironment, outsideVerdictBlock, postOutsideVerdict, postOutsideVerdicts, reviewTrustOf, outsideReviewArguments } from "./review-trust.ts";
import type { ReviewTrust } from "./review-trust.ts";
import { moduleSource } from "../lib/source-reading/source-text-reads.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import type { DeclaredIdentities, DoorCallRecord, DoorRun, Events, ForkAndLogin, MadeOrder, PathArgument, SeenDoorCall, TrustCarrier, TrustedPullRequest } from "./review-trust.types.ts";
import type { Order } from "./review-trust.test.types.ts";
import assert from "node:assert/strict";

const HEAD = "7311face".repeat(5);
const HEAD_SHORT = HEAD.slice(0, 8);
const OTHER_HEAD = "9311beef".repeat(5);
const OTHER_HEAD_SHORT = OTHER_HEAD.slice(0, 8);
const NOW = Date.parse("2026-10-13T10:20:00Z");
const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-10-13T10:00:00Z" }];
const ROLE_FILE = ".agent-org/roles/reviewer.md";
const ROSTER: string[] = [];
const DECLARED: DeclaredIdentities = { exact: ["worker-1"], pattern: [DEPENDENCY_BOT_LOGIN, AUTOMATION_WRITER_LOGIN] };

/**
 * A pull request as `gh pr list --json` returns it. `crossRepository` is GitHub's own `isCrossRepository`: true for a fork.
 * @param number The pull request number.
 * @param options The fork flag and the author's login.
 * @param options.crossRepository Whether the pull request comes from a fork.
 * @param options.login The login of the pull request's author.
 */
const pullRequest = (number: number, { crossRepository, login }: ForkAndLogin) => ({
  number, headRefOid: HEAD, isDraft: false, statusCheckRollup: GREEN, updatedAt: "2026-10-13T09:50:00Z", mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN", headRefName: `agent/some-slug-${number}`, comments: [], closingIssuesReferences: [],
  author: { login }, reviewDecision: null, labels: [], reviews: [], isCrossRepository: crossRepository,
});

/** The draft order `perPullRequestOrders` makes for `pr`, with the host's identities passed in. */
function reviewOrderFor(pr: ReturnType<typeof pullRequest>): Order {
  const made = perPullRequestOrders([pr] as never, null, { baseTip: null, now: { nowMs: NOW, identities: DECLARED } }) as unknown as MadeOrder[];
  const asked = made.find((o) => o.cause === "draft-awaiting-verdict");
  assert.ok(asked, `no reviewer order for #${pr.number}`);
  return asked as unknown as Order;
}

const agents = (spec: Record<string, string>) => Object.entries(spec).map(([label, status]) => ({ label, status }));

/**
 * The variable NAMES a `workspace create` carries, in order: the environment a pane is started with.
 * @param create The arguments of the `workspace create` call.
 */
const environmentNames = (create: string[]) => create.flatMap((argument, i) => (create[i - 1] === "--env" ? [argument.split("=", 1)[0]] : []));
const environmentValue = (create: string[], name: string) => create.find((argument, i) => create[i - 1] === "--env" && argument.startsWith(`${name}=`))?.slice(name.length + 1);

/**
 * A verdict block as an outside reviewer writes it at the end of a review, with `head` as the head it names.
 * @param pr The pull request number the block is for.
 * @param head The head the block names.
 * @param verdict The verdict word.
 */
function verdictPane(pr: number, head = HEAD, verdict = "convinced") {
  return ["some review output", `BEGIN REVIEW VERDICT #${pr} at ${head}`, `verdict: ${verdict}`,
    `**Review of #${pr} at \`${head.slice(0, 8)}\``, "Acceptance: read, not run.", `END REVIEW VERDICT #${pr}`].join("\n");
}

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
    ["a same-repository pull request whose author was deleted", "a", { isCrossRepository: false, author: null }, OUTSIDE],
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
  const declared = declaredIdentities({ host: null });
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

test("#1311: an outside reviewer's prompt forbids running anything, forbids posting, and asks for the verdict block", () => {
  const prompt = outsidePrompt({ number: 7000, author: { login: "mallory-human" } }, HEAD_SHORT, ROLE_FILE);
  assert.match(prompt, /OUTSIDE the organization \(author `mallory-human`\)/);
  assert.match(prompt, /READ-ONLY sandbox with NO network/);
  assert.match(prompt, /Do not run, build, install or execute anything/);
  assert.match(prompt, /do NOT post anything/);
  assert.match(prompt, new RegExp(`BEGIN REVIEW VERDICT #7000 at <full head sha>`));
  assert.equal(outsideVerdictBlock(prompt, 7000), null, "the prompt's own template is never read as a verdict");
  assert.doesNotMatch(prompt, /pr-review-verdict|Posting your verdict/, "HEY-443: the gate posts for this reviewer, so its order names no door");
});

test("#1311: an outside reviewer's pane carries no account: no GH_CONFIG_DIR, no token, no reviewer role, no npm cache", () => {
  const environment = outsideReviewerEnvironment("reviewer-7000", null);
  assert.deepEqual(environment, { A11Y_REVIEWER_SESSION: "reviewer-7000" });
  assert.deepEqual(outsideReviewerEnvironment("reviewer-7000", "a11ign/agent-org"), { A11Y_REVIEWER_SESSION: "reviewer-7000", GH_REPO: "a11ign/agent-org" });
});

test("#1311: the door the gate posts through is the door the host installs -- one reviewerDoorPath, re-exported by host-units", () => {
  const hostUnits = moduleSource("host-units.ts");
  assert.match(hostUnits, /export \{ reviewerDoorPath \} from "\.\/reviewer\/reviewer-door-path\.ts";/);
  assert.doesNotMatch(hostUnits, /export function reviewerDoorPath/);
  assert.equal(reviewerDoorPath({ reviewerBin: "/x/bin" }), "/x/bin/pr-review-verdict");
});

test("#1311: the order path carries the trust: a fork is OUTSIDE, a same-repository undeclared author is OUTSIDE, a declared author INSIDE", () => {
  const fork = reviewOrderFor(pullRequest(7100, { crossRepository: true, login: "worker-1" }));
  const undeclared = reviewOrderFor(pullRequest(7101, { crossRepository: false, login: "mallory-human" }));
  const inside = reviewOrderFor(pullRequest(7102, { crossRepository: false, login: "worker-1" }));
  assert.equal((fork as TrustCarrier).trust, OUTSIDE);
  assert.equal((undeclared as TrustCarrier).trust, OUTSIDE);
  assert.equal((inside as TrustCarrier).trust, INSIDE);
  assert.match(fork.prompt, /READ-ONLY sandbox/, "the outside order asks for the read-only review");
  assert.doesNotMatch(inside.prompt, /READ-ONLY sandbox/, "an inside order's prompt is the one it was");
});

testEach("#1311 (fork): a fork pull request is started READ-ONLY: codex sandboxed read-only, no account in the pane, no dependency link, a read-only prompt", [
  { name: "fork pull request", number: 7100, crossRepository: true, login: "worker-1" },
  { name: "same repository, undeclared human: read-only too, the same as a fork", number: 7101, crossRepository: false, login: "mallory-human" },
], (scenario) => {
  const scene = world();
  const out = deliver([reviewOrderFor(pullRequest(scenario.number, { crossRepository: scenario.crossRepository, login: scenario.login }))], { agents: agents({}), roster: ROSTER }, scene.deps);
  assert.equal(out.sent.length, 1, `started; refused: ${JSON.stringify(out.refused)}`);
  assertOutsideStart(scene, `reviewer-${scenario.number}`, scenario.number);
});

/**
 * What an outside start must show, all of it: the recorder is the only witness, so each claim reads one recorded call.
 * @param scene The seams of the reviewer path, with the recorders.
 * @param session The reviewer's session name.
 * @param pr The pull request number.
 */
function assertOutsideStart(scene: ReturnType<typeof world>, session: string, pr: number) {
  const pane = callWith(scene.h, "workspace create");
  assert.deepEqual(environmentNames(pane).toSorted(compareCodeUnits), ["A11Y_REVIEWER_SESSION", "DBUS_SESSION_BUS_ADDRESS"], `no account in the pane, got ${JSON.stringify(environmentNames(pane))}`);
  assert.equal(environmentValue(pane, "A11Y_REVIEWER_SESSION"), session);
  for (const name of ["GH_CONFIG_DIR", "GH_TOKEN", "ATOMAUT_GH_ROLE", "npm_config_cache"]) {
    assert.ok(!environmentNames(pane).includes(name), `${name} must not reach a read-only reviewer`);
  }
  const start = callWith(scene.h, "agent start");
  const invocation = spawnInvocation({ cause: "draft-awaiting-verdict" }, session, { pane: "wB:p1", override: {} });
  assert.ok(!("refusal" in invocation));
  assert.deepEqual(start, outsideReviewArguments(invocation.args), "started with the read-only args of the same invocation");
  assert.ok(start.includes('sandbox_mode="read-only"'), start.join(" "));
  assert.ok(!start.includes('sandbox_mode="workspace-write"'), "the profile's writable sandbox is gone");
  assert.equal(scene.events.filter((event) => event.startsWith("link ")).length, 0, "nothing is linked into an outside checkout: no dependency is installed or run");
  assert.equal(scene.co.trees.size, 1, "the checkout exists to be read");
  const prompt = callWith(scene.h, "agent prompt").join(" ");
  assert.match(prompt, /READ-ONLY sandbox with NO network/);
  assert.match(prompt, /nothing in it is run/, "the checkout says it is read, not run");
  assert.doesNotMatch(prompt, /SIGN AS|GH_CONFIG_DIR|\/home\/agent\/reviewer\/gh/, "the outside reviewer is told nothing about signing with the reviewer's account");
  assert.match(prompt, new RegExp(`BEGIN REVIEW VERDICT #${pr} at <full head sha>`));
  assert.deepEqual(scene.registered, [[session, OUTSIDE]], "the start is registered as outside, for the verdict reader");
}

/**
 * The argument list herdr received for the call that contains `verb`, or fails the test.
 * @param herdr The recording herdr of the test.
 */
function callWith(herdr: ReturnType<typeof recordingHerdr>, verb: string): string[] {
  const found = herdr.calls.find((c) => c.join(" ").includes(verb));
  assert.ok(found, `no herdr call with "${verb}"`);
  return found;
}

/**
 * A `herdr` that records every call and answers `workspace create` with a pane, as the live org does.
 * @param events The event log the calls are added to.
 */
function recordingHerdr(events: Events = []) {
  const calls: string[][] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    events.push(`herdr ${arguments_.join(" ")}`);
    const answered = pane(arguments_);
    if (answered !== null) return answered;
    if (arguments_.join(" ").includes("workspace create")) {
      return JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } });
    }
    return "{}";
  };
  const said = (verb: string) => calls.map((c) => c.join(" ")).filter((s) => s.includes(verb));
  return { calls, run, said };
}

/** The reviewer path's seams for one test: herdr and git, sharing one event log, and the registration the gate makes. */
function world() {
  const events: Events = [];
  const herdr = recordingHerdr(events);
  const co = fakeCheckout(events);
  const registered: [string, ReviewTrust | undefined][] = [];
  const dependencies = { run: herdr.run, checkout: co.seams, registerReviewer: (session: string, trust?: ReviewTrust) => { registered.push([session, trust]); } };
  return { h: herdr, co, events, registered, deps: dependencies };
}

/**
 * A `git` that records what was asked and keeps the tree set in memory: a checkout is a path and the head it is at.
 * @param events The event log the calls are added to.
 */
function fakeCheckout(events: Events = []) {
  const trees = new Map<string, string>();
  const git = (_command: string, arguments_: string[]) => {
    const line = arguments_.join(" ");
    events.push(`git ${line}`);
    if (line.includes(" fetch ")) return "";
    if (line.includes("rev-parse --verify")) return `${HEAD}\n`;
    if (line.includes("worktree add")) { trees.set(arguments_.at(-2) ?? "", arguments_.at(-1) ?? ""); return ""; }
    if (line.endsWith("rev-parse HEAD")) return `${trees.get(arguments_[1])}\n`;
    throw new Error(`unexpected git ${line}`);
  };
  const link = ({ path }: PathArgument) => {
    events.push(`link ${path}`);
    return null;
  };
  return { trees, seams: { git, link, exists: (path: string) => trees.has(path), root: "/reviews-root", repoRoot: "/primary" } };
}

test("#1311 (inside): a declared author in the org's own repository is started EXACTLY as before -- the spawn args are the invocation's, byte for byte", () => {
  const scene = world();
  const out = deliver([reviewOrderFor(pullRequest(7102, { crossRepository: false, login: "worker-1" }))], { agents: agents({}), roster: ROSTER }, scene.deps);
  assert.equal(out.sent.length, 1, `started; refused: ${JSON.stringify(out.refused)}`);
  const pane = callWith(scene.h, "workspace create");
  assert.deepEqual(environmentNames(pane), ["DBUS_SESSION_BUS_ADDRESS", "GH_CONFIG_DIR", "ATOMAUT_GH_ROLE", "A11Y_REVIEWER_SESSION", "npm_config_cache", "A11Y_APP_TOKEN_DIR"],
    "the reviewer's own account and its two caches: npm's, and since agent-org#1342 the App token's");
  assert.equal(environmentValue(pane, "GH_CONFIG_DIR"), REVIEWER_GH_CONFIG_DIR);
  const expected = spawnInvocation({ cause: "draft-awaiting-verdict" }, "reviewer-7102", { pane: "wB:p1", override: {} });
  assert.ok(!("refusal" in expected));
  assert.deepEqual(callWith(scene.h, "agent start"), expected.args, "INSIDE spawn args are the invocation's own, unchanged");
  assert.ok(callWith(scene.h, "agent start").includes('sandbox_mode="workspace-write"'), "the inside profile keeps its own sandbox");
  const link = scene.events.findIndex((event) => event.startsWith("link "));
  const start = scene.events.findIndex((event) => event.includes("agent start"));
  assert.ok(link !== -1 && link < start, "the dependency link is made BEFORE the pane opens, as it always was");
  const prompt = callWith(scene.h, "agent prompt").join(" ");
  assert.match(prompt, /SIGN AS `reviewer-7102`/, "an inside reviewer is signed as before");
  assert.doesNotMatch(prompt, /READ-ONLY/);
  assert.deepEqual(scene.registered, [["reviewer-7102", INSIDE]]);
});

test("a codex spawn with a claimed tree is the ENGINEER: danger-full-access, the measured posture that commits and pushes; a spawn with no claim -- the reviewer -- keeps its workspace-write bytes (PR review, 2026-12-06)", () => {
  const reviewer = spawnInvocation({ cause: "draft-awaiting-verdict" }, "reviewer-7102", { pane: "wB:p1", override: {} });
  const engineer = spawnInvocation({ cause: "draft-awaiting-verdict" }, "reviewer-7102", { pane: "wB:p1", override: {}, claimedWorktree: "/clone/wt" });
  assert.ok(!("refusal" in reviewer) && !("refusal" in engineer));
  assert.ok(reviewer.args.join(" ").includes('sandbox_mode="workspace-write"'), "no claimed tree: today's bytes, byte for byte -- the reviewer reads and never commits");
  assert.ok(engineer.args.join(" ").includes('sandbox_mode="danger-full-access"'), "the claimed tree marks the engineer: workspace-write cannot git add ANYWHERE on codex-cli 0.163.0, writable_roots included (measured 2026-12-06, see agentArgs's codex branch)");
  assert.ok(!engineer.args.join(" ").includes('sandbox_mode="workspace-write"'), "the two postures are exclusive, not stacked");
});

test("#1311: an order that does not say its trust is refused, and no checkout or pane is made for it", () => {
  const scene = world();
  const bare = { session: "reviewer-7105", cause: "draft-awaiting-verdict", causeKey: "reviewer-7105/draft-awaiting-verdict/pr-7105/abc", prompt: "Review #7105." };
  const out = deliver([bare as Order], { agents: agents({}), roster: ROSTER }, scene.deps);
  assert.deepEqual(out.sent, []);
  assert.match(out.refused[0], /does not say whether its pull request is inside the org/);
  assert.equal(scene.h.said("workspace create").length, 0);
  assert.equal(scene.co.trees.size, 0);
});

test("#1311: a LIVE reviewer keeps the trust it was started with: an outside pull request is not sent to an inside reviewer, and the reverse", () => {
  const scene = world();
  const inside = deliver([reviewOrderFor(pullRequest(7103, { crossRepository: false, login: "mallory-human" }))], { agents: agents({ "reviewer-7103": "idle" }), roster: ROSTER }, { ...scene.deps, registry: () => ({ "reviewer-7103": { spawnedAt: 1 } }) });
  assert.deepEqual(inside.sent, []);
  assert.match(inside.refused[0], /was started inside the org, and this pull request is outside: not sent/);
  assert.equal(scene.h.said("agent prompt").length, 0, "no prompt carries an outside pull request into the inside pane");

  const reverse = deliver([reviewOrderFor(pullRequest(7104, { crossRepository: false, login: "worker-1" }))], { agents: agents({ "reviewer-7104": "idle" }), roster: ROSTER }, { ...scene.deps, registry: () => ({ "reviewer-7104": { spawnedAt: 1, trust: OUTSIDE } }) });
  assert.deepEqual(reverse.sent, []);
  assert.match(reverse.refused[0], /was started outside the org, and this pull request is inside: not sent/);
});

test("#1311: the verdict block is the LAST complete block for its pull request, at the head it names", () => {
  const pane = [verdictPane(7020, HEAD, "not-convinced"), verdictPane(7020, OTHER_HEAD, "convinced")].join("\n");
  assert.deepEqual(outsideVerdictBlock(pane, 7020), {
    head: OTHER_HEAD, verdict: "convinced", body: `**Review of #7020 at \`${OTHER_HEAD_SHORT}\`\nAcceptance: read, not run.`,
  });
});

test("#1311: a block that never closes, names another pull request, or has no body or a foreign verdict word is no verdict", () => {
  const open = [`BEGIN REVIEW VERDICT #7021 at ${HEAD}`, "verdict: convinced", "**Review of #7021 at `7311face`"].join("\n");
  assert.equal(outsideVerdictBlock(open, 7021), null, "a block that never closes");
  assert.equal(outsideVerdictBlock(verdictPane(7022), 7021), null, "another pull request's block");
  assert.equal(outsideVerdictBlock(`BEGIN REVIEW VERDICT #7023 at ${HEAD}\nverdict: convinced\nEND REVIEW VERDICT #7023`, 7023), null, "no body");
  assert.equal(outsideVerdictBlock(verdictPane(7024).replace("verdict: convinced", "verdict: maybe"), 7024), null, "a verdict word that is neither");
  assert.equal(outsideVerdictBlock(`BEGIN REVIEW VERDICT #7025 at 1234\nverdict: convinced\nbody\nEND REVIEW VERDICT #7025`, 7025), null, "a head that is not forty hex digits");
  assert.equal(outsideVerdictBlock(null, 7025), null, "a pane that cannot be read");
});

test("#1311: the door is run with the verdict file, the pull request number and the word, with the reviewer's identity, and the file is removed", () => {
  const seen: SeenDoorCall[] = [];
  const door: DoorRun = (file, arguments_, environment_) => { seen.push({ file, args: arguments_, env: environment_, body: readFileSync(arguments_[2], "utf8") }); };
  const verdict = outsideVerdictBlock(verdictPane(7030), 7030)!;
  const environment = reviewerEnvironment("reviewer-7030");
  assert.deepEqual(postOutsideVerdict({ pr: 7030, verdict, env: environment, door: "/door/pr-review-verdict", run: door }), { posted: true });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].file, "/door/pr-review-verdict");
  assert.deepEqual(seen[0].args.slice(0, 2), ["7030", "convinced"]);
  assert.equal(seen[0].body, `${verdict.body}\n`);
  assert.equal(seen[0].env.GH_CONFIG_DIR, REVIEWER_GH_CONFIG_DIR, "the door is the reviewer's to post as");
  assert.equal(existsSync(seen[0].args[2]), false, "the verdict file is removed");
});

/** A door that refuses with exit 3: a verdict already stands at an equal patch. */
const standingDoor: DoorRun = () => { throw Object.assign(new Error("standing"), { status: 3, stderr: "" }); };

/** A door that refuses with exit 5: the head has moved on. */
const staleDoor: DoorRun = () => { throw Object.assign(new Error("stale"), { status: 5, stderr: "head moved\nmore" }); };

/** The environment a door is given for `session`, as the reviewer's own. */
const environmentOf = (session: string) => reviewerEnvironment(session);

test("#1311: the door's exit 3 is a verdict already standing, so it reads as posted; any other failure is a refusal that names the door's exit", () => {
  const verdict = outsideVerdictBlock(verdictPane(7031), 7031)!;
  assert.deepEqual(postOutsideVerdict({ pr: 7031, verdict, env: {}, door: "d", run: standingDoor }), { posted: true });
  const refused = postOutsideVerdict({ pr: 7031, verdict, env: {}, door: "d", run: staleDoor });
  assert.ok("refusal" in refused);
  assert.match(refused.refusal, /not posted \(door exit 5: head moved\)/);
});

test("#1311: the gate posts each outside verdict ONCE per head, and an unreadable pane posts nothing", () => {
  const seen: string[][] = [];
  const door: DoorRun = (_file, arguments_) => { seen.push(arguments_); };
  const pane = verdictPane(7040);
  const first = postOutsideVerdicts({ outside: [{ session: "reviewer-7040", pr: 7040 }], read: () => pane, env: environmentOf, door: "d", run: door });
  assert.deepEqual(first, [`posted the convinced verdict for #7040 at ${HEAD_SHORT} from outside reviewer reviewer-7040`]);
  const again = postOutsideVerdicts({ outside: [{ session: "reviewer-7040", pr: 7040 }], read: () => pane, env: environmentOf, door: "d", run: door });
  assert.deepEqual(again, [], "the same block in the scrollback is not posted again");
  assert.equal(seen.length, 1);
  const unreadable = postOutsideVerdicts({ outside: [{ session: "reviewer-7041", pr: 7041 }], read: () => null, env: environmentOf, door: "d", run: door });
  assert.deepEqual(unreadable, []);
  assert.equal(seen.length, 1);
});

test("#1311: the gate reads ONLY the outside reviewers' panes, and posts their verdicts as the reviewer through the door", () => {
  const reads: string[] = [];
  const doorCalls: DoorCallRecord[] = [];
  const run = (arguments_: string[]) => {
    if (arguments_.includes("read")) {
      reads.push(arguments_[arguments_.indexOf("read") + 1]);
      return verdictPane(7002);
    }
    return "{}";
  };
  const door: DoorRun = (_file, arguments_, environment) => { doorCalls.push({ args: arguments_, env: environment, body: readFileSync(arguments_[2], "utf8") }); };
  const registry = {
    "reviewer-7002": { spawnedAt: 1, trust: OUTSIDE as ReviewTrust },
    "reviewer-2398": { spawnedAt: 1, trust: INSIDE as ReviewTrust },
    "reviewer-2399": { spawnedAt: 1 },
  };
  const lines = postOutsideVerdictsOf(registry, run, { doorRun: door });
  assert.deepEqual(reads, ["reviewer-7002"], "an inside reviewer's pane is never read by the outside pass");
  assert.equal(doorCalls.length, 1);
  assert.deepEqual(doorCalls[0].args.slice(0, 2), ["7002", "convinced"]);
  assert.equal(doorCalls[0].env.GH_CONFIG_DIR, REVIEWER_GH_CONFIG_DIR);
  assert.equal(doorCalls[0].body, `**Review of #7002 at \`${HEAD_SHORT}\`\nAcceptance: read, not run.\n`);
  assert.deepEqual(lines, [`posted the convinced verdict for #7002 at ${HEAD_SHORT} from outside reviewer reviewer-7002`]);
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
  assert.equal(workersAppLogin({ host: null }), null);
});
