/**
 * Shared setup for the claim-stall tests: the clock and ids, the claim and comment writers, the fake tick and host, and the release and spawn fixtures.
 */

import { spawnClaimer } from "../../wake/release-line-and-seats/claim-spawner.ts";

import { claimRecordComment } from "../../row-claim-program.ts";

import { substituteCodeHost } from "../../plugins/active.ts";

import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";

import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";

import { REPO as TRACKER_REPO } from "../../project/project-identity.ts";
import type { Agent, Comment, ExecCall, ExecOptions, GitAnswer, HostMember, LabelEdit, LabelEditRequest, ReleaseDependencies, ReleaseHostOptions, ReleaseRequest, ReleaseSeen, SaidOptions, SpawnExecCall, SpawnHostOptions, World } from "./claim-stalled-fixture.types.ts";

export const MIN = 60_000;
export const NOW = Date.parse("2026-09-25T16:00:00Z");
export const iso = (ms: number) => new Date(ms).toISOString();
export const ago = (minutes: number) => NOW - minutes * MIN;

export const BRANCH = "agent/one-instance-one-row-2407";
export const WORKTREE = "../wt-2407";
export const REPO = "/home/agent/repos/a11y-witness";
export const WT = "/home/agent/repos/wt-2407";

/**
 * The claim record exactly as `row-claim.ts` writes it -- the REAL writer, so a change to its format breaks these.
 * @param minutesAgo how many minutes before NOW the claim was written
 * @param options the claim's holder and the account that posted it
 * @param options.session the session that holds the row
 * @param options.author the account that posted the comment
 */
export const claim = (minutesAgo: number, { session = "worker-7", author = "a11ign-ai-workers" } = {}): Comment => ({
  body: claimRecordComment({ session, branch: BRANCH, worktree: WORKTREE }), createdAt: iso(ago(minutesAgo)), author: { login: author },
});
export const said = ({ minutesAgo, author = "a11ign-ai-workers", body = "built the first half", ref = NOW }: SaidOptions): Comment => ({
  body, createdAt: iso(ref - minutesAgo * MIN), author: { login: author } });

/**
 * A claim that names no git object (a host act, a hand-claim), exactly as `postClaimRecord` writes it -- the REAL writer.
 * @param minutesAgo how many minutes before NOW the claim was written
 * @param options the claim's holder and the account that posted it
 * @param options.session the session that holds the row
 * @param options.author the account that posted the comment
 */
export const claimNothing = (minutesAgo: number, { session = "worker-7", author = "a11ign-ai-workers" } = {}): Comment => ({
  body: claimRecordComment({ session, nothing: "the claim named no branch and no worktree" }), createdAt: iso(ago(minutesAgo)), author: { login: author },
});
export const released = (minutesAgo: number): Comment => ({ body: claimRecordComment({ session: "worker-7", released: true }), createdAt: iso(ago(minutesAgo)), author: { login: "x" } });

/**
 * A board for `declineRow`: the fake code host holding the row with these labels (the decline's `gh` is the code host's), and a `run` that is the decline's `git` only, which keeps the calls it was handed.
 * The fake is REACTIVE, as `writeDeclineLabels` re-reads the row after its edit to verify the write landed, so a fixed answer would fail that verify on every release.
 * @param labels the labels the row carries before the decline
 */
export function releaseBoard(labels: string[] = ["in-progress", "session:worker-7", "started", "was-ready"]) {
  const calls: string[][] = [];
  const host = createFakeCodeHost();
  host.rowsWorld.repo = TRACKER_REPO;
  const row = fakeRow(host.rowsWorld, 2416, { title: "A row", labels: [...labels], onBoard: true });
  host.rowsWorld.rows.set(2416, row);
  const asked: LabelEdit[] = [];
  substituteCodeHost({ ...host, rows: editWatchedRows(host, asked) as unknown as typeof host.rows });
  const run = declineRun(calls);
  return { run, calls, edits: () => asked, comments: () => row.comments.map((comment) => comment.body), row };
}

function declineRun(calls: string[][]) {
  return (command: string, arguments_: string[]) => {
    if (command === "gh") throw new Error("a decline reached `gh` through its run: GitHub is the code host's");
    calls.push(arguments_);
    return "";
  };
}

function editWatchedRows(host: ReturnType<typeof createFakeCodeHost>, asked: LabelEdit[]) {
  const watchedCall = (name: string, member: HostMember) => (...arguments_: unknown[]) => {
    if (name === "editRowLabels") asked.push({ removed: [...(arguments_[0] as LabelEditRequest).remove], added: [...(arguments_[0] as LabelEditRequest).add] });
    return member.apply(host.rows, arguments_);
  };
  return Object.fromEntries(Object.entries(host.rows!).map(([name, member]) => [name, typeof member === "function" ? watchedCall(name, member as HostMember) : member]));
}
export const RECORD = [claimRecordComment({ session: "worker-7", branch: BRANCH, worktree: WT })];
export const NO_STATUS = () => ({ moved: true }) as const;
/**
 * The default `recordGone` writes a real file, so every decline test but this row's own injects this no-op instead.
 */
export const NOOP_RECORD_GONE = () => {};

export const STALL: ReleaseRequest = { row: 2407, session: "worker-7", why: "stalled", branch: BRANCH, worktree: WT, idleMinutes: 250, nudgedAt: ago(130) };
/**
 * Matches the exec calls that run row-claim: `performRelease` (decline), `spawnClaimer.claim` (claim, fresh and `--adopt=`) and `releaseClaim`'s undo. These are every spawn of it in wake.ts, and no other src/ file spawns it.
 */
export const ROW_CLAIM_MJS = /row-claim\.ts$/;

/**
 * A release host: every seam a release reaches, recording. `herdr` lists worker-7 and can refuse a close; `row-claim decline` can fail.
 * What was WRITTEN to the row is its comments, since a label READ is not a change.
 * @param options what the host answers, each seam given by its field
 * @param options.world the tree and git answers
 * @param options.spare whether the claimant is a spare, which is ended on release (true by default)
 * @param options.agents herdr's listing of the sessions
 * @param options.closeFails whether a workspace close is refused
 * @param options.declineStatus the exit status of `row-claim decline`, 0 by default
 * @param options.labels the labels the row carries, or `null` when the read is refused
 * @param options.wasNotReady whether the row was not `ready` before the claim
 */
export function releaseHost(options: ReleaseHostOptions = {}) {
  const seen: ReleaseSeen = { runs: [], execs: [], gh: [], warns: [], cycles: [], kept: {}, dropped: [] };
  const fakeHost = host(options.world ?? {});
  const agents = options.agents ?? [{ label: "worker-7", status: "idle" }];
  const run = herdrRunner(options, agents, seen.runs);
  const exec = declineExec(options, seen.execs);
  const dependencies: ReleaseDependencies = releaseDependenciesOf({ run, exec, fakeHost, agents, options, seen });
  const decline = () => seen.execs.find((entry) => ROW_CLAIM_MJS.test(entry.args[0] ?? "") && entry.args[1] === "decline");
  const comments = () => seen.gh.filter((a) => a[1] === "comment");
  const comment = () => comments()[0]?.join(" ") ?? "";
  return { deps: dependencies, ...seen, fakeHost, comments, comment, decline };
}

/**
 * A fake host: a tiny `git` and a filesystem, both answering from one `World`.
 * A merged release in another repository lists that clone's worktrees, and this world's clone holds none of the holder's, so the worktree list is empty.
 * @param world what the git and the filesystem answer, nothing by default
 * @param ref the clock the ages are measured from, NOW by default
 */
export function host(world: World = {}, ref = NOW) {
  const dirty = world.dirty ?? [];
  const ago = (minutes: number) => ref - minutes * MIN;
  const calls: string[] = [];
  const git = (directory: string, arguments_: string[]) => {
    calls.push(`${directory}: ${arguments_.join(" ")}`);
    return gitAnswer(world, arguments_, ref);
  };
  const mtimes = new Map(dirty.map((d) => [`${WT}/${d.file}`, ago(d.ago)]));
  return { calls, io: { git, exists: (p: string) => p === WT && world.worktreeExists !== false, mtime: (p: string) => mtimes.get(p) ?? null,
    cloneOf: (key: string) => ({ clone: `/home/agent/repos/${key}` }) } };
}

function gitAnswer(world: World, arguments_: string[], ref: number): GitAnswer {
  if (world.broken !== undefined) return { status: world.broken, out: "" };
  if (arguments_[0] === "rev-parse") return revParseAnswer(world, arguments_);
  if (arguments_[0] === "log") return logAnswer(world, arguments_, ref);
  if (arguments_[0] === "status") return statusAnswer(world, arguments_);
  if (arguments_[0] === "rev-list") return { status: 0, out: `${world.unpushed ?? 0}\n` };
  if (arguments_[0] === "worktree") return { status: 0, out: "" };
  throw new Error(`unexpected git ${arguments_.join(" ")}`);
}

function revParseAnswer(world: World, arguments_: string[]) {
  const isRemote = String(arguments_.at(-1)).startsWith("refs/remotes/");
  return { status: (isRemote ? world.originRef === true : world.refExists !== false) ? 0 : 1, out: "" };
}

function logAnswer(world: World, arguments_: string[], ref: number) {
  const minutes = arguments_.at(-1)!.includes("origin/main..origin/") ? world.push : world.commit;
  return { status: 0, out: minutes === undefined ? "" : `${Math.floor((ref - minutes * MIN) / 1000)}\n` };
}

function statusAnswer(world: World, arguments_: string[]) {
  const dirty = world.dirty ?? [];
  return { status: 0, out: arguments_.includes("-z") ? dirty.map((d) => ` M ${d.file}\0`).join("") : dirty.map((d) => ` M ${d.file}\n`).join("") };
}

function releaseDependenciesOf(parts: { run: ReturnType<typeof herdrRunner>; exec: ReturnType<typeof declineExec>; fakeHost: ReturnType<typeof host>; agents: Agent[]; options: ReleaseHostOptions; seen: ReleaseSeen }): ReleaseDependencies {
  const { kept } = parts.seen;
  return {
    run: parts.run, exec: parts.exec, io: parts.fakeHost.io, now: NOW, agents: parts.agents, isSpare: () => parts.options.spare ?? true,
    host: { worktreesDir: "/home/agent/repos", primary: REPO, exists: (p: string) => p !== WT || parts.options.world?.worktreeExists !== false },
    env: {}, warn: (message: string) => { parts.seen.warns.push(message); },
    gh: ghReader(parts.options, parts.seen.gh),
    cycle: (c) => { parts.seen.cycles.push(c); }, dropInstance: (r: string) => { parts.seen.dropped.push(r); return { spawnedAt: 1, rows: [2407] }; },
    keepInstance: (_r: string, row: number) => ({ spawnedAt: 1, rows: [row] }),
    remember: (row: number, k: unknown) => { if (k === null) delete kept[row]; else kept[row] = k; },
  };
}

function herdrRunner(options: ReleaseHostOptions, agents: Agent[], runs: string[][]) {
  return (arguments_: string[]) => {
    runs.push(arguments_);
    if (arguments_.includes("list")) return JSON.stringify({ result: { workspaces: agents.map((a, i) => ({ label: a.label, workspace_id: `w${i}`, agent_status: a.status })) } });
    if (options.closeFails && arguments_.includes("close")) throw new Error("herdr: refused");
    return "";
  };
}

function declineExec(options: ReleaseHostOptions, execs: ExecCall[]) {
  return (command: string, rawArguments: string[], options_: ExecOptions) => {
    const arguments_ = rawArguments;
    execs.push({ cmd: command, args: arguments_, cwd: options_.cwd });
    if (ROW_CLAIM_MJS.test(arguments_[0] ?? "") && arguments_[1] === "decline") return declineOutput(options, arguments_);
    return { status: 0, output: "" };
  };
}

function declineOutput(options: ReleaseHostOptions, arguments_: string[]) {
  const status = options.declineStatus ?? 0;
  const answer = arguments_.find((a) => a.startsWith("--answer="))?.slice("--answer=".length);
  return { status, output: status === 0
    ? `DECLINED -- #2407 is unclaimed again ${answer ? `and labelled \`answer:${answer}\` (NOT returned to \`ready\`)`
      : (options.wasNotReady ? "(was not `ready` before the claim -- not restored)" : "and restored to `ready`")}\n`
    : "NOT DECLINED: the row is held by someone else\n" };
}

function ghReader(options: ReleaseHostOptions, gh: string[][]) {
  return (arguments_: string[]) => {
    gh.push(arguments_);
    if (arguments_[1] !== "view") return "";
    if (options.labels === null) throw new Error("gh: refused");
    return JSON.stringify({ labels: (options.labels ?? ["in-progress", "session:worker-7"]).map((name) => ({ name })) });
  };
}

export const KEPT = { worktree: WT, branch: BRANCH, from: "worker-7", at: NOW, why: "stalled", dirty: 3, unpushed: 2 };
export const SPAWN_ORDER = { session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2407",
  title: "One instance one row", prompt: "Ready row #2407 is unclaimed." };

/**
 * A spawn over a fake host: `row-claim claim` succeeds and creates the row directory only when it is asked to CREATE (no --adopt).
 * @param options what the claim finds and does, each part by its field
 * @param options.kept the kept record the claim finds; left out when there is none
 * @param options.claimStatus the exit status of `row-claim claim`, 0 by default
 * @param options.treeGone whether the kept tree is already gone
 * @param options.vanish whether the tree disappears as the claim lands
 */
export function spawnHost(options: SpawnHostOptions = {}) {
  const execs: SpawnExecCall[] = [];
  const fs = new Set<string>(options.kept && !options.treeGone ? [options.kept.worktree] : []);
  const forgotten: number[] = [];
  const exec = spawnExec(options, execs, fs);
  const claimer = spawnClaimer({ exec, exists: (p: string) => fs.has(p), kept: () => options.kept ?? null, forget: (r: number) => { forgotten.push(r); } });
  return { execs, forgotten, claimer, claimArgs: () => execs.find((entry) => entry.args[1] === "claim")!.args.slice(1) };
}

function spawnExec(options: SpawnHostOptions, execs: SpawnExecCall[], fs: Set<string>) {
  return (command: string, rawArguments: string[], { cwd }: ExecOptions) => {
    const arguments_ = rawArguments;
    execs.push({ args: command === "git" ? ["git", ...arguments_] : arguments_, cwd });
    if (command === "git" && arguments_[0] === "worktree") fs.add(arguments_[3]);
    if (command === "node" && arguments_[1] === "claim") return claimOutcome(options, arguments_, fs);
    return { status: 0, output: "" };
  };
}

function claimOutcome(options: SpawnHostOptions, arguments_: string[], fs: Set<string>) {
  const status = options.claimStatus ?? 0;
  if (status === 0 && arguments_.every((a) => !a.startsWith("--adopt="))) fs.add(`/home/agent/repos/wt-2407`);
  if (options.vanish) { fs.delete(WT); fs.delete("/home/agent/repos/wt-2407"); }
  return { status, output: status === 0 ? "STARTED -- #2407 is now in-progress\n" : "NOT CLAIMED: refused\n" };
}

export const BOX = "─".repeat(120);
/**
 * The pane's bottom is Claude Code's input box (a rule, `❯`, a rule) and a status footer, so 'the last line' is the last non-empty line ABOVE the box.
 * @param content the pane's lines, above the input box
 */
export const pane = (...content: string[]) => [...content, "", BOX, "❯", BOX,
  "  Week ━━╸─────── 21% used (resets Thu 08:00) | Sonnet 5 · high", "  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents"].join("\n");

export const key = "worker-9/answer-owed/row-1/x";
