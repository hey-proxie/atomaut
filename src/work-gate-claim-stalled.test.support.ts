/**
 * Split out of `src/work-gate-claim-stalled.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: AGENTLESS_LISTING, Agent, BARE, BOX, BRANCH, CEO_ORCH, CLEAN, CLEAN_BRANCH, Comment, ELSEWHERE_PR, Facts, GONE_LISTING, GREEN_ROLLUP, IDLE_FOR_N, IDLE_HOLDER, INTERRUPTED_LINE, KEPT, MERGED_ELSEWHERE, MIN, NOOP_RECORD_GONE, NOW, NO_STATUS, NUDGED_WITH_A_PR_OPEN, N_MIN, OPEN_PR, Order, PARTIAL_LISTING, PRESENT_LISTING, RECORD, RED_ROLLUP, REPO, RESTART, ROW_CLAIM_MJS, Release, ReleaseDeps, ReleaseRequest, SCHEDULER, SPAWN_ORDER, STALL, Stalls, THRASH_MESSAGE, WAKE_ENTRY, WORKERS, WORKTREE, WT, World, ago, claim, claimNothing, delivery, firstTickOf, goneFor, goneWith, herdrReading, holderWith, host, initRepoWithMergedBranch, iso, keptScratch, key, ledgerOf, marked, nudgeDelivered, pane, prWith, readWith, releaseBoard, releaseHost, released, row, said, scratchRun, scratchTree, spawnHost, tickWith, unreviewedPr, withOpenPr, withState.
 */
// @ts-check

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decide } from "./work-gate/tick/tick-decisions-and-flags.ts";
import { claimStallTick } from "./work-gate/claim-stall-tick.ts";
import { ledgerLine } from "./wake/session-endings.ts";
import { performRelease } from "./wake/ci-class-and-spares.ts";
import { spawnClaimer } from "./wake/release-line-and-seats.ts";
import { claimRecordComment } from "./row-claim.ts";
import { sandboxGitEnv } from "./lib/git-env.ts";
import {
  STALL_INTERVAL_MS, GONE_CONFIRM_MS, claimReading, INTERRUPTED_TEXT, type StallState,
} from "./claim-stall/stall-causes-and-claim-readings.ts";
import { nudgeKey, claimStalledOrders } from "./claim-stall.ts";
import { StallMemory } from "./claim-stall/stall-memory.test.support.ts";
import { fileURLToPath } from "node:url";
import { substituteCodeHost } from "./plugins/active.ts";
import { createFakeCodeHost } from "./plugins/fakes/code-host.ts";
import { fakeRow } from "./plugins/fakes/code-host-rows.ts";
import { REPO as TRACKER_REPO } from "./project-identity.ts";

export const MIN = 60_000;

export const NOW = Date.parse("2026-09-25T16:00:00Z");

export const N_MIN = STALL_INTERVAL_MS / MIN;

export const iso = (ms: number) => new Date(ms).toISOString();

export const ago = (minutes: number) => NOW - minutes * MIN;

export const BRANCH = "agent/one-instance-one-row-2407";

export const WORKTREE = "../wt-2407";

export const REPO = "/home/agent/repos/a11y-witness";

export const WT = "/home/agent/repos/wt-2407";

export type Comment = { body: string; createdAt: string; author: { login: string } };

export type Release = { row: number; session: string; why: string; idleMinutes?: number | null; edges?: number[]; answer?: string; mergedPr?: number;
  openPrs?: number[] };

export type Order = { session: string; cause: string; causeKey: string; prompt: string; release?: Release; resume?: boolean };

export type Facts = Parameters<typeof claimReading>[0];

export type Stalls = NonNullable<Parameters<typeof decide>[0]["claimStalls"]>;

export /** The claim record exactly as `row-claim.ts` writes it -- the REAL writer, so a change to its format breaks these. */
const claim = (minutesAgo: number, { session = "worker-7", author = "a11ign-ai-workers" } = {}): Comment => ({
  body: claimRecordComment({ session, branch: BRANCH, worktree: WORKTREE }), createdAt: iso(ago(minutesAgo)), author: { login: author },
});

export const said = (minutesAgo: number, author = "a11ign-ai-workers", body = "built the first half", ref = NOW): Comment => ({
  body, createdAt: iso(ref - minutesAgo * MIN), author: { login: author } });

export const row = (number: number, labels: string[] = ["in-progress", "session:worker-7"], extra: object = {}) => ({
  number, title: `row ${number}`, labels: labels.map((name) => ({ name })), body: "", blockedBy: { nodes: [] }, ...extra });

export interface World {
  /** Minutes ago of the newest own commit on the branch / on origin's copy, or `null` for none. */
  commit?: number | null; push?: number | null;
  /** `git status` lines (each `" M file"`) and the mtime of each file, in minutes ago. */
  dirty?: { file: string; ago: number }[]; unpushed?: number; worktreeExists?: boolean; refExists?: boolean;
  /** Whether `refs/remotes/origin/<branch>` exists (a pushed branch), as opposed to the local one. */
  originRef?: boolean;
  /** A git command that exits with this status, whatever it is asked. */
  broken?: number | null;
}

export /** The wake ledger's line for the nudge `worker-7` was sent at `nudgedAt`, recorded as delivered at `deliveredAt` -- the REAL writer's format. */
const nudgeDelivered = (nudgedAt: number, deliveredAt: number, session = "worker-7") =>
  ledgerLine(deliveredAt, nudgeKey(session, 2407, nudgedAt));

export type Agent = { label: string; status: string };

export const SCHEDULER = "a11ign-scheduler[bot]";

export const WORKERS = "a11ign-workers[bot]";

export /** A comment as `plugins/github/wrapper/gh` posts it: the author's text, then the trailing `decided-by` line naming the seat and its run. */
const marked = (minutesAgo: number, role: string, author = WORKERS, text = "the reading, as asked"): Comment =>
  said(minutesAgo, author, `${text}\n\n<!-- decided-by: ${role} run: 0b7a1c52-9d3e -->`);

export /** A claim that names no git object (a host act, a hand-claim), exactly as `postClaimRecord` writes it -- the REAL writer. */
const claimNothing = (minutesAgo: number, { session = "worker-7", author = "a11ign-ai-workers" } = {}): Comment => ({
  body: claimRecordComment({ session, nothing: "the claim named no branch and no worktree" }), createdAt: iso(ago(minutesAgo)), author: { login: author },
});

export const released = (minutesAgo: number): Comment => ({ body: claimRecordComment({ session: "worker-7", released: true }), createdAt: iso(ago(minutesAgo)), author: { login: "x" } });

export /** A holder past the interval, at its first tick: the memory that tick wrote, the comments it read, and the tick's reading. */
function firstTickOf(claimComment: (minutesAgo: number) => Comment) {
  const comments = [claimComment(N_MIN * 3)];
  const first = tickWith({ commit: null }, comments);
  return { memory: first.memory, comments, first };
}

export /**
 * A whole tick over one claimed row. `memory` is the nudge memory the tick reads: a `StallMemory` survives between calls and holds what the tick wrote, as the state file
 * does; a plain record is only what the tick starts from, and is not changed. The result's `memory` is what the tick left.
 */
function tickWith(world: World, comments: Comment[], { rows = [row(2407)], memory = {} as Record<string, unknown> | StallMemory, prs = [] as object[],
  merged = null as object[] | null, restartAt = null as number | null, now = NOW, blockedBy = [] as number[], ledger = "",
  // #3075: the OTHER tracked code repository's lists. Absent is a project with ONE code repository, which is every test above this line.
  elsewhere = undefined as import("./claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs | undefined,
  // `null` by default, same as `restartAt`: the gate is asked about the row's SESSION only when a test gives a listing,
  // never against the real `herdr` on whatever host runs the suite (`agentsFor`'s own doc says why -- CI must not depend on it).
  agents = null as Agent[] | null,
  // #460: where the gate reads declarations from; `/state` does not exist, which reads as "nobody has declared" (the regime is ON).
  stateDir = "/state" } = {}) {
  const fakeHost = host(world, now);
  const log: string[] = [];
  const kept = memory instanceof StallMemory ? memory : new StallMemory(memory);
  const claimed = rows.map((r) => (r.number === 2407 && blockedBy.length > 0
    ? { ...r, blockedBy: { nodes: blockedBy.map((n) => ({ number: n, state: "OPEN" })) } } : r));
  const orders = claimStallTick({ rows: claimed, claimedComments: claimed.map((r) => ({ number: r.number, comments })), openPrs: prs,
    mergedPrs: merged, ...(elsewhere === undefined ? {} : { elsewhere }), io: fakeHost.io, repo: REPO, now, restartAt, agents, stateDir, ledger: () => ledger,
    log: (line: string) => log.push(line), read: () => kept.read() as StallState, write: (_p: string, s: object) => kept.write(s) });
  return { orders: orders as Order[], log, memory: kept.read(), fakeHost };
}

export /** A fake host: a tiny `git` and a filesystem, both answering from one `World`. */
function host(world: World = {}, ref = NOW) {
  const dirty = world.dirty ?? [];
  const ago = (minutes: number) => ref - minutes * MIN;
  const calls: string[] = [];
  const git = (dir: string, args: string[]) => {
    const cmd = args.join(" ");
    calls.push(`${dir}: ${cmd}`);
    if (world.broken !== undefined && world.broken !== null) return { status: world.broken, out: "" };
    if (args[0] === "rev-parse") {
      const remote = String(args.at(-1)).startsWith("refs/remotes/");
      return { status: (remote ? world.originRef === true : world.refExists !== false) ? 0 : 1, out: "" };
    }
    if (args[0] === "log") {
      const minutes = args.at(-1)!.includes("origin/main..origin/") ? world.push : world.commit;
      return { status: 0, out: minutes === null || minutes === undefined ? "" : `${Math.floor(ago(minutes) / 1000)}\n` };
    }
    if (args[0] === "status") return { status: 0, out: args.includes("-z") ? dirty.map((d) => ` M ${d.file}\0`).join("") : dirty.map((d) => ` M ${d.file}\n`).join("") };
    if (args[0] === "rev-list") return { status: 0, out: `${world.unpushed ?? 0}\n` };
    // #3453: a merged release in ANOTHER repository lists that clone's worktrees; this world's clone holds none of the holder's.
    if (args[0] === "worktree") return { status: 0, out: "" };
    throw new Error(`unexpected git ${cmd}`);
  };
  const mtimes = new Map(dirty.map((d) => [`${WT}/${d.file}`, ago(d.ago)]));
  return { calls, io: { git, exists: (p: string) => p === WT && world.worktreeExists !== false, mtime: (p: string) => mtimes.get(p) ?? null,
    cloneOf: (key: string) => ({ clone: `/home/agent/repos/${key}` }) } };
}

export const CEO_ORCH = [{ label: "ceo", status: "idle" }, { label: "orchestrator", status: "idle" }];

export /** A COMPLETE listing (both standing panes) that does NOT carry `worker-7`: the #2747 fixture -- a closed workspace. */
const GONE_LISTING = [...CEO_ORCH];

export /** The same listing, `worker-7` present: the ordinary case, unaffected. */
const PRESENT_LISTING = [...CEO_ORCH, { label: "worker-7", status: "working" }];

export /** A PARTIAL listing (missing `orchestrator`): proves nothing about who else it left out (#2465). */
const PARTIAL_LISTING = [{ label: "ceo", status: "idle" }];

export /** A COMPLETE listing in which `worker-7`'s workspace survives its agent: herdr's `unknown` is "no agent detected". */
const AGENTLESS_LISTING = [...CEO_ORCH, { label: "worker-7", status: "unknown" }];

export const OPEN_PR = { number: 9, headRefName: BRANCH };

export const goneFor = (minutes: number) => ({ 2407: { session: "worker-7", goneSince: ago(minutes) } });

export /** `claimReading`'s facts for a row with ONE open pull request of its own and nothing else going on. */
const withOpenPr = (): Facts => ({ row: 2407, session: "worker-7", claimedAt: ago(1000), branch: BRANCH, worktree: WT, comment: null, commit: () => null,
  push: () => null, file: () => null, work: () => ({ state: "none", dirty: 0, unpushed: 0 }), openPrs: 1, ownPrs: [OPEN_PR], mergedPr: null, waiting: null,
  blockedBy: [] } as Facts);

export const readWith = (agents: Agent[], goneSince: number | null) => claimReading(withOpenPr(),
  { now: NOW, restartAt: null, nudge: null, agents, goneSince });

export /**
 * A board for `declineRow`: the fake code host holding the row with these labels (A11-160, step 7: the decline's `gh` is the code host's), and a `run` that is the decline's `git` only, which keeps the calls it was handed.
 * #2746: the fake is REACTIVE, as `writeDeclineLabels` re-reads the row after its edit to verify the write landed, so a fixed answer would fail that verify on every release.
 */
function releaseBoard(labels: string[] = ["in-progress", "session:worker-7", "started", "was-ready"]) {
  const calls: string[][] = [];
  const host = createFakeCodeHost();
  host.rowsWorld.repo = TRACKER_REPO;
  const row = fakeRow(host.rowsWorld, 2416, { title: "A row", labels: [...labels], onBoard: true });
  host.rowsWorld.rows.set(2416, row);
  const asked: { removed: string[]; added: string[] }[] = [];
  const watched = Object.fromEntries(Object.entries(host.rows!).map(([name, member]) => typeof member !== "function" ? [name, member]
    : [name, (...args: unknown[]) => {
      if (name === "editRowLabels") asked.push({ removed: [...(args[0] as { remove: string[] }).remove], added: [...(args[0] as { add: string[] }).add] });
      return (member as (...given: unknown[]) => unknown).apply(host.rows, args);
    }]));
  substituteCodeHost({ ...host, rows: watched as unknown as typeof host.rows });
  const run = (cmd: string, args: string[]) => {
    if (cmd === "gh") throw new Error("a decline reached `gh` through its run: GitHub is the code host's");
    calls.push(args);
    return "";
  };
  const edits = () => asked;
  const comments = () => row.comments.map((comment) => comment.body);
  return { run, calls, edits, comments, row };
}

export const RECORD = [claimRecordComment({ session: "worker-7", branch: BRANCH, worktree: WT })];

export const NO_STATUS = () => ({ moved: true }) as const;

export // #2748: `declineRow`'s default `recordGone` writes a real file; every decline test but this row's own
// stays on the no-token contract above by injecting this no-op instead.
const NOOP_RECORD_GONE = () => {};

export const CLEAN_BRANCH = "agent/clean-respawn-2842";

export /** real git, but only ever pointed at the scratch tree; injected so no call reaches a live default seam (#1401) */
const scratchRun = (cmd: string, args: string[]) => execFileSync(cmd, args, { env: sandboxGitEnv(), encoding: "utf8" });

export function scratchTree() {
  const root = mkdtempSync(join(tmpdir(), "a11y-clean-tree-"));
  const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { env: sandboxGitEnv(), encoding: "utf8" });
  git(root, "init", "--quiet", "--bare", "-b", "main", "origin.git");
  git(root, "clone", "--quiet", "origin.git", "main-clone");
  const clone = join(root, "main-clone");
  git(clone, "config", "user.email", "t@example.invalid");
  git(clone, "config", "user.name", "t");
  writeFileSync(join(clone, "tracked.txt"), "one\n");
  git(clone, "add", "tracked.txt");
  git(clone, "commit", "--quiet", "-m", "base");
  git(clone, "push", "--quiet", "origin", "HEAD:main");
  git(clone, "fetch", "--quiet", "origin");
  const tree = join(root, "wt-2842");
  git(clone, "worktree", "add", "--quiet", "-b", CLEAN_BRANCH, tree, "origin/main");
  writeFileSync(join(tree, ".a11y-owner"), "worker-2842\n");
  return { root, tree, git: (...args: string[]) => git(tree, ...args) };
}

export type ReleaseRequest = Parameters<typeof performRelease>[0];

export type ReleaseDeps = Parameters<typeof performRelease>[1];

export const STALL: ReleaseRequest = { row: 2407, session: "worker-7", why: "stalled", branch: BRANCH, worktree: WT, idleMinutes: 250, nudgedAt: ago(130) };

export const ROW_CLAIM_MJS = /row-claim\.ts$/;

export /** A release host: every seam a release reaches, recording. `herdr` lists worker-7 and can refuse a close; `row-claim decline` can fail. */
function releaseHost(options: { world?: World; spare?: boolean; agents?: { label: string; status: string }[]; closeFails?: boolean;
  declineStatus?: number; labels?: string[] | null; wasNotReady?: boolean } = {}) {
  const runs: string[][] = [];
  const execs: { cmd: string; args: string[]; cwd: string }[] = [];
  const gh: string[][] = [];
  const warns: string[] = [];
  const cycles: Parameters<ReleaseDeps["cycle"]>[0][] = [];
  const kept: Record<number, unknown> = {};
  const dropped: string[] = [];
  const fakeHost = host(options.world ?? {});
  const agents = options.agents ?? [{ label: "worker-7", status: "idle" }];
  const run = (args: string[]) => {
    runs.push(args);
    if (args.includes("list")) return JSON.stringify({ result: { workspaces: agents.map((a, i) => ({ label: a.label, workspace_id: `w${i}`, agent_status: a.status })) } });
    if (options.closeFails && args.includes("close")) throw new Error("herdr: refused");
    return "";
  };
  const exec = (cmd: string, rawArgs: string[], opts: { cwd: string }) => {
    const args = rawArgs;
    execs.push({ cmd, args, cwd: opts.cwd });
    if (ROW_CLAIM_MJS.test(args[0] ?? "") && args[1] === "decline") {
      const status = options.declineStatus ?? 0;
      const answer = args.find((a) => a.startsWith("--answer="))?.slice("--answer=".length);
      return { status, output: status === 0
        ? `DECLINED -- #2407 is unclaimed again ${answer ? `and labelled \`answer:${answer}\` (NOT returned to \`ready\`)`
          : options.wasNotReady ? "(was not `ready` before the claim -- not restored)" : "and restored to `ready`"}\n`
        : "NOT DECLINED: the row is held by someone else\n" };
    }
    return { status: 0, output: "" };
  };
  const deps: ReleaseDeps = {
    run, exec, io: fakeHost.io, now: NOW, agents, isSpare: () => options.spare ?? true,
    host: { worktreesDir: "/home/agent/repos", primary: REPO, exists: (p: string) => (p === WT ? options.world?.worktreeExists !== false : true) },
    env: {}, warn: (message: string) => { warns.push(message); },
    gh: (args: string[]) => {
      gh.push(args);
      if (args[1] !== "view") return "";
      if (options.labels === null) throw new Error("gh: refused");
      return JSON.stringify({ labels: (options.labels ?? ["in-progress", "session:worker-7"]).map((name) => ({ name })) });
    },
    cycle: (c) => { cycles.push(c); }, dropInstance: (r: string) => { dropped.push(r); return { spawnedAt: 1, rows: [2407] }; },
    keepInstance: (_r: string, row: number) => ({ spawnedAt: 1, rows: [row] }),
    remember: (row: number, k: unknown) => { if (k === null) delete kept[row]; else kept[row] = k; },
  };
  const decline = () => execs.find((e) => ROW_CLAIM_MJS.test(e.args[0] ?? "") && e.args[1] === "decline");
  /** What was WRITTEN to the row (a label READ is not a change). */
  const comments = () => gh.filter((a) => a[1] === "comment");
  const comment = () => comments()[0]?.join(" ") ?? "";
  return { deps, runs, execs, gh, comments, comment, warns, cycles, kept, dropped, fakeHost, decline };
}

export const KEPT = { worktree: WT, branch: BRANCH, from: "worker-7", at: NOW, why: "stalled", dirty: 3, unpushed: 2 };

export const SPAWN_ORDER = { session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2407",
  title: "One instance one row", prompt: "Ready row #2407 is unclaimed." };

export /** A spawn over a fake host: `row-claim claim` succeeds and creates the row directory only when it is asked to CREATE (no --adopt). */
function spawnHost(options: { kept?: typeof KEPT | null; claimStatus?: number; treeGone?: boolean; vanish?: boolean } = {}) {
  const execs: { args: string[]; cwd: string }[] = [];
  const fs = new Set<string>(options.kept && !options.treeGone ? [options.kept.worktree] : []);
  const forgotten: number[] = [];
  const exec = (cmd: string, rawArgs: string[], { cwd }: { cwd: string }) => {
    const args = rawArgs;
    execs.push({ args: cmd === "git" ? ["git", ...args] : args, cwd });
    if (cmd === "git" && args[0] === "worktree") fs.add(args[3]);
    if (cmd === "node" && args[1] === "claim") {
      const status = options.claimStatus ?? 0;
      if (status === 0 && !args.some((a) => a.startsWith("--adopt="))) fs.add(`/home/agent/repos/wt-2407`);
      if (options.vanish) { fs.delete(WT); fs.delete("/home/agent/repos/wt-2407"); }
      return { status, output: status === 0 ? "STARTED -- #2407 is now in-progress\n" : "NOT CLAIMED: refused\n" };
    }
    return { status: 0, output: "" };
  };
  const claimer = spawnClaimer({ exec, exists: (p: string) => fs.has(p), kept: () => options.kept ?? null, forget: (r: number) => { forgotten.push(r); } });
  return { execs, forgotten, claimer, claimArgs: () => execs.find((e) => e.args[1] === "claim")!.args.slice(1) };
}

export const BOX = "─".repeat(120);

export const pane = (...content: string[]) => [...content, "", BOX, "❯", BOX,
  "  Week ━━╸─────── 21% used (resets Thu 08:00) | Sonnet 5 · high", "  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents"].join("\n");

export const INTERRUPTED_LINE = `  ⎿  ${INTERRUPTED_TEXT}`;

export /** A scratch state directory, removed by the test that made it. */
function withState<T>(body: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "claim-stall-"));
  try { return body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

export /** A herdr that answers `agent read` from a map of label -> pane text. */
const herdrReading = (panes: Record<string, string>) => (args: string[]) => {
  if (args.includes("read")) return panes[args[args.indexOf("read") + 1]] ?? "";
  throw new Error(`unexpected herdr ${args.join(" ")}`);
};

export // THE MESSAGE WRAPS (it is long enough that a single-line needle, as `INTERRUPTED_TEXT` uses, would never match any one rendered line), so
// the fixture is built the way Claude Code actually wraps it rather than as one line -- and `THRASH_TEXT` is only the opening clause.
const THRASH_MESSAGE = [
  "● Autocompact is thrashing: the context refilled to the limit within 3 turns of the previous compact, 3 times in a",
  "  row. A file being read or a tool output is likely too large for the context window. Try reading in smaller",
  "  chunks, or use /clear to start fresh.",
].join("\n");

export const RESTART = Date.parse("2026-09-25T12:01:53Z");

export const delivery = (secondsBefore: number, session = "worker-9") => ({ session, at: RESTART - secondsBefore * 1000, key: `${session}/answer-owed/row-1/x` });

export const ledgerOf = (...lines: string[]) => `${lines.join("\n")}\n`;

export const key = "worker-9/answer-owed/row-1/x";

export const WAKE_ENTRY = fileURLToPath(new URL("./wake.ts", import.meta.url));

export /** A scratch `origin`/primary pair: `main` published, plus one local branch that is MERGED into main and one holding a commit nowhere else. */
function keptScratch() {
  const root = mkdtempSync(join(tmpdir(), "a11y-2864-"));
  const git = initRepoWithMergedBranch(root);
  git("checkout", "-q", "-b", "agent/unmerged-8");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "work only here");
  git("checkout", "-q", "main");
  const keptPath = join(root, "kept-claims.json");
  const record = (branch: string, worktree: string) => ({ worktree, branch, from: "worker-1", at: NOW, why: "merged", dirty: 0, unpushed: 0 });
  const branches = () => git("branch", "--format=%(refname:short)").split("\n").filter(Boolean);
  return { root, keptPath, git, record, branches };
}

export /** A repository at `dir` on `main` with one commit, and `agent/merged-9` branched from it, so the branch is merged. Returns the git runner for it. */
function initRepoWithMergedBranch(dir: string) {
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, ...args], { env: sandboxGitEnv(), encoding: "utf8" });
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "base");
  git("branch", "agent/merged-9");
  return git;
}

export /** `a11ign/agent-org`'s #38 for #3039: the row is in one repository, the work and its pull request in the other. */
const ELSEWHERE_PR = { number: 38, headRefName: BRANCH, repoKey: "agent-org", repo: "a11ign/agent-org", reviewDecision: "APPROVED" };

export const CLEAN = { commit: null, refExists: false, worktreeExists: false } as const;

export /** A key is the repository's, and `#38` alone is read as the HOME repository's: `agent-org#38` has `#38` inside it, so the bare form is "not preceded by a key". */
const BARE = (n: number) => new RegExp(`(^|[^\\w-])#${n}\\b`);

export const MERGED_ELSEWHERE = [{ number: 38, headRefName: BRANCH, mergedAt: iso(ago(30)), repoKey: "agent-org", repo: "a11ign/agent-org" }];

export const goneWith = (ownPrs: object[]) => {
  const facts = { ...withOpenPr(), openPrs: ownPrs.length, ownPrs } as Facts;
  const reading = claimReading(facts, { now: NOW, restartAt: null, nudge: null, agents: GONE_LISTING, goneSince: NOW - GONE_CONFIRM_MS });
  return claimStalledOrders([{ facts, reading }], NOW)[0];
};

export /**
 * THE FIVE `claim-stalled` NUDGES #4017 MEASURED, each typed while a pull request closing the row was open (read 2026-10-07): the pull request's age in whole
 * minutes at the nudge (`created_at` from `gh api repos/<repo>/pulls/<n>`, the nudge time from the wake ledger's `nudge-<ms>` key), and its repository.
 * None had a reviewer seat yet (the gate woke `reviewer-<n>` 14 to 160 minutes AFTER the nudge) and none carried a hold or `awaiting-evidence`, so the #2999
 * overlay read each as an idle holder with no wait the org can read. A reading at a moment: the ages are the ones the nudge times gave.
 */
const NUDGED_WITH_A_PR_OPEN = [
  { row: 3560, pr: 210, repoKey: "agent-org", ageMin: 54 }, { row: 3591, pr: 211, repoKey: "agent-org", ageMin: 53 },
  { row: 3719, pr: 3721, repoKey: undefined, ageMin: 74 }, { row: 3787, pr: 3802, repoKey: undefined, ageMin: 59 },
  { row: 3993, pr: 3997, repoKey: undefined, ageMin: 52 },
];

export const IDLE_HOLDER = [...CEO_ORCH, { label: "worker-7", status: "idle" }];

export const IDLE_FOR_N = { now: NOW, restartAt: null, nudge: null, agents: IDLE_HOLDER, goneSince: null, idleSince: ago(50) } as Parameters<typeof claimReading>[1];

export /** An open pull request of the holder's: green, no review asked of anybody, nothing held -- the shape every one of the five had. */
const unreviewedPr = (ageMs: number | undefined, over: object = {}) => ({ number: 9, headRefName: BRANCH, reviewDecision: "REVIEW_REQUIRED", labels: [{ name: "session:worker-7" }],
  checksPending: false, ...(ageMs === undefined ? {} : { createdAt: iso(NOW - ageMs) }), ...over });

export const holderWith = (pr: object | null): Facts => ({ ...withOpenPr(), openPrs: pr === null ? 0 : 1, ownPrs: pr === null ? [] : [pr],
  comment: ago(60), commit: () => ago(60), push: () => ago(60) } as Facts);

export /**
 * THE WHOLE LIFE OF ONE STALL THROUGH THE REAL TICK, the memory in a map and the wake ledger as a string: at agent-org#713 and #736 two holders sat idle on red pull
 * requests for hours at `nudged`, never released. THE CONTROL FOR EACH STEP IS THE ONE BEFORE IT: the third nudge is a release only because the second is a nudge, and
 * a commit resets the count only because the same tick without it carries it on.
 */
const RED_ROLLUP = [{ name: "gate", status: "COMPLETED", conclusion: "FAILURE", startedAt: "2026-09-25T14:00:00Z", completedAt: "2026-09-25T14:10:00Z" }];

export const GREEN_ROLLUP = [{ ...RED_ROLLUP[0], conclusion: "SUCCESS" }];

export const prWith = (rollup: object[]) => ({ ...OPEN_PR, createdAt: iso(ago(300)), statusCheckRollup: rollup, labels: [{ name: "session:worker-7" }] });
