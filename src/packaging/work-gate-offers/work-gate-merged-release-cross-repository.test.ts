/**
 * The host declaration the clones test writes is one that host-config.ts accepts, so `cloneOfKey` reads it through that reader.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { performRelease } from "../../wake/ci-class-and-spares/claim-releases.ts";
import { holderWorkAtRisk, workAtRiskInPrRepository, cloneOfKey } from "../../claim-stall/stall-causes-and-claim-readings.ts";
import type { ReleaseRequest } from "../../claims/claim-stall.types.ts";
import type { DeclineInput, ExecCall, ExecOptions, Tree, World } from "./work-gate-merged-release-cross-repository.types.ts";

const NOW = Date.parse("2026-10-04T12:28:47Z");
const REPO = "/home/agent/repos/a11y-witness";
const HOME_TREE = "/home/agent/repos/wt-3390";
const CLONE = "/home/agent/repos/agent-org";
const PR_TREE = "/home/agent/repos/agent-org-wt-3390";
const CLAIMED_BRANCH = "agent/a-needs-chairman-row-3390";
const PR_HEAD = "agent/chairman-answered-3390";

/** The porcelain listing of `trees`, in git's own format: one block per worktree, a blank line between. */
const porcelain = (trees: Tree[]) => trees.map((t) => [`worktree ${t.path}`, "HEAD 0123456789abcdef0123456789abcdef01234567",
  t.branch === null ? "detached" : `branch refs/heads/${t.branch}`].join("\n")).join("\n\n") + "\n";

const HOLDER_TREE: Tree = { path: PR_TREE, branch: PR_HEAD };
/** The clone's own checkout and ANOTHER row's worktree: neither is the holder's, and neither may hold a release. */
const BYSTANDERS: Tree[] = [{ path: CLONE, branch: null }, { path: "/home/agent/repos/agent-org-wt-3399", branch: "agent/other-row-3399", dirty: 4, unpushed: 2 }];

/**
 * Everything a release reaches, in ONE trace, so the ORDER the close, the decline and the comment happen in is assertable.
 * @param world the holder's worktrees, as the fake host reports them
 * @param options the release's options
 * @param options.spare whether the holder's workspace is a spare's, which a release closes
 */
function releaseHost(world: World, { spare = true } = {}) {
  const fakeHost = host(world);
  const trace: string[] = [];
  const execs: ExecCall[] = [];
  const run = (arguments_: string[]) => {
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: [{ label: "worker-3390", workspace_id: "w0", agent_status: "idle" }] } });
    trace.push(arguments_.includes("close") ? "close" : arguments_.join(" "));
    return "";
  };
  const exec = (_command: string, rawArguments: string[], options: ExecOptions) => {
    const arguments_ = rawArguments;
    if (/row-claim\.ts$/.test(arguments_[0] ?? "") && arguments_[1] === "decline") return declineOutcome({ trace, execs, arguments_, cwd: options.cwd });
    return { status: 0, output: "" };
  };
  const gh = (arguments_: string[]) => {
    if (arguments_[1] === "comment") { trace.push("comment"); return ""; }
    return arguments_[1] === "view" ? JSON.stringify({ labels: [{ name: "in-progress" }, { name: "session:worker-3390" }] }) : "";
  };
  const dependencies = { run, exec, io: fakeHost.io, now: NOW, agents: [{ label: "worker-3390", status: "idle" }], isSpare: () => spare,
    host: { worktreesDir: "/home/agent/repos", primary: REPO, exists: () => true }, env: {}, warn: () => {}, gh,
    cycle: () => {}, dropInstance: () => ({ spawnedAt: 1, rows: [3390] }), remember: () => {} } as unknown as Parameters<typeof performRelease>[1];
  return { dependencies, trace, decline: () => execs[0], fakeHost };
}

/** A fake host for two repositories: a home tree that is clean and a clone whose worktrees `world` describes. */
function host(world: World = {}) {
  const trees = world.trees ?? [...BYSTANDERS, HOLDER_TREE];
  const known = new Map<string, Tree>([[HOME_TREE, { path: HOME_TREE, branch: CLAIMED_BRANCH }], ...trees.map((t): [string, Tree] => [t.path, t])]);
  const calls: string[] = [];
  const git = (directory: string, arguments_: string[]) => {
    calls.push(`${directory}: ${arguments_.join(" ")}`);
    if (arguments_[0] === "worktree") return world.listFails === undefined ? { status: 0, out: porcelain(trees) } : { status: world.listFails, out: "" };
    if (arguments_[0] === "rev-parse") return { status: 1, out: "" };
    if (arguments_[0] === "log") return { status: 0, out: "" };
    const tree = known.get(directory);
    if (tree === undefined) throw new Error(`unexpected git in ${directory}: ${arguments_.join(" ")}`);
    if (arguments_[0] === "status") return { status: 0, out: Array.from({ length: tree.dirty ?? 0 }, (_, i) => ` M file-${i}.mjs\n`).join("") };
    if (arguments_[0] === "rev-list") return { status: 0, out: `${tree.unpushed ?? 0}\n` };
    throw new Error(`unexpected git ${arguments_.join(" ")}`);
  };
  const cloneOf = (key: string) => (world.declared === false ? { refusal: `host.json declares no absolute \`clones.${key}\` path` } : { clone: CLONE });
  return { calls, io: { git, exists: (p: string) => known.has(p), mtime: () => null, cloneOf } };
}

function declineOutcome({ trace, execs, arguments_, cwd }: DeclineInput) {
  trace.push("decline");
  execs.push({ arguments_, cwd });
  return { status: 0, output: "DECLINED -- #3390 is unclaimed again and labelled `answer:product-manager` (NOT returned to `ready`)\n" };
}

/** The release of the #3390 fixture: the holder's pull request merged in another repository, on the head its worktree there is on. */
const RELEASE: ReleaseRequest = { row: 3390, session: "worker-3390", why: "merged", branch: CLAIMED_BRANCH, worktree: HOME_TREE, idleMinutes: null, nudgedAt: null,
  mergedPr: 134, mergedPrRepoKey: "agent-org", mergedPrHead: PR_HEAD, answer: "product-manager" };

test("#3453 (1) a clean, fully pushed worktree on #134's head: the release is PERFORMED close -> decline -> comment", () => {
  const scene = releaseHost({});
  const got = performRelease(RELEASE, scene.dependencies);
  assert.equal(got.released, true, JSON.stringify(got));
  assert.deepEqual(scene.trace, ["close", "decline", "comment"], "the workspace is closed first, then the decline, then the comment");
  assert.ok(scene.decline()!.arguments_.includes("--answer=product-manager"), "and the decline carries the answer");
});

test("#3453 (1) the trees READ are the holder's alone: another row's dirty worktree in the same clone does not hold the release, and the clone's own checkout is not read", () => {
  const fakeHost = host();
  const work = holderWorkAtRisk(fakeHost.io, { worktree: HOME_TREE, branch: CLAIMED_BRANCH, repo: REPO,
    merged: { repoKey: "agent-org", head: PR_HEAD, claimant: { row: 3390, branch: CLAIMED_BRANCH, session: "worker-3390" } } });
  assert.deepEqual(work, { state: "none", dirty: 0, unpushed: 0, trees: [PR_TREE] });
  assert.equal(fakeHost.calls.some((c) => c.startsWith("/home/agent/repos/agent-org-wt-3399")), false, "another row's tree was never even asked");
});

test("#3453 (1) the holder's other branches in the clone are read by the SAME test the pull request was found by: one ending `-<row>`, or the claimed branch", () => {
  const trees = [...BYSTANDERS, HOLDER_TREE, { path: "/home/agent/repos/agent-org-wt-3390b", branch: "agent/a-second-change-3390", dirty: 1 },
    { path: "/home/agent/repos/agent-org-wt-3390c", branch: CLAIMED_BRANCH, unpushed: 1 }];
  const fakeHost = host({ trees });
  const work = workAtRiskInPrRepository(fakeHost.io, { repoKey: "agent-org", head: PR_HEAD, claimant: { row: 3390, branch: CLAIMED_BRANCH, session: "worker-3390" } });
  assert.deepEqual([work.state, work.dirty, work.unpushed, work.trees!.length], ["at-risk", 1, 1, 3]);
});

test("#3453 (5) a clone that LISTED and holds no tree of the holder's is `none`; a tree that cannot be read is `unknown`, never `none`", () => {
  const listed = holderWorkAtRisk(host({ trees: BYSTANDERS }).io, { worktree: HOME_TREE, branch: CLAIMED_BRANCH, repo: REPO,
    merged: { repoKey: "agent-org", head: PR_HEAD, claimant: { row: 3390, branch: CLAIMED_BRANCH, session: "worker-3390" } } });
  assert.equal(listed.state, "none", "listed, nothing of the holder's there: an answer, not a failure");
  const fakeHost = host({});
  const unreadable = { ...fakeHost.io, git: (directory: string, arguments_: string[]) => (directory === PR_TREE && arguments_[0] === "status" ? { status: 128, out: "" } : fakeHost.io.git(directory, arguments_)) };
  const work = holderWorkAtRisk(unreadable, { worktree: HOME_TREE, branch: CLAIMED_BRANCH, repo: REPO,
    merged: { repoKey: "agent-org", head: PR_HEAD, claimant: { row: 3390, branch: CLAIMED_BRANCH, session: "worker-3390" } } });
  assert.equal(work.state, "unknown");
  assert.match(work.why ?? "", /agent-org-wt-3390/);
});

test("#3453 (5) `host.json`'s clones: a declared key answers, an undeclared one and an unreadable file are REFUSALS naming the file", () => {
    const file = (clones: object) => JSON.stringify({ schema: 1, home: "/h", binDir: "/h/bin", primary: "p", projects: [{ id: "p", checkout: "/h/p" }],
    gh: { workers: "/h/w", leads: "/h/l", leadsHeader: [], leadsWorkspaces: [] }, clones });
  const declared = cloneOfKey("agent-org", { path: "/h.json", read: (() => file({ "agent-org": CLONE })) as never });
  const absent = cloneOfKey("agent-org", { path: "/h.json", read: (() => file({})) as never });
  const unreadable = cloneOfKey("agent-org", { path: "/h.json", read: (() => { throw new Error("ENOENT"); }) as never });
  assert.ok("clone" in declared && declared.clone === CLONE, JSON.stringify(declared));
  assert.match("refusal" in absent ? absent.refusal : "", /declares no absolute `clones\.agent-org` path/);
  assert.match("refusal" in unreadable ? unreadable.refusal : "", /\/h\.json cannot be read as the host declaration/);
});

test("#3453 (6) `performRelease` re-reads the PULL REQUEST'S repository too: the release was asked for a clean tree, the tree has since gone dirty, and the release is REFUSED before anything closes", () => {
  const scene = releaseHost({ trees: [...BYSTANDERS, { ...HOLDER_TREE, dirty: 1 }] });
  const got = performRelease(RELEASE, scene.dependencies);
  assert.equal(got.released, false);
  assert.match(got.why, /the holder now holds work \(at-risk: 1 dirty, 0 unpushed\)/);
  assert.deepEqual(scene.trace, [], "no workspace closed, no decline, no comment");

  const unread = releaseHost({ listFails: 128 });
  const refused = performRelease(RELEASE, unread.dependencies);
  assert.equal(refused.released, false);
  assert.match(refused.why, /unknown/);
  assert.deepEqual(unread.trace, []);
});

test("#3453 (7) a STANDING SEAT is `kept`: its release declines and comments, and its process is NOT closed", () => {
  const scene = releaseHost({}, { spare: false });
  const got = performRelease(RELEASE, scene.dependencies);
  assert.equal(got.released, true, JSON.stringify(got));
  assert.deepEqual(scene.trace, ["decline", "comment"], "no `close`: only a spare's workspace is ended");
  assert.equal(scene.decline()!.arguments_.includes("--predecessor-gone"), false, "and it does not attest the process gone");
});
