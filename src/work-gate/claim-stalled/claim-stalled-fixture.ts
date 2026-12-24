/**
 * Shared setup for the claim-stall tests: the clock and ids, the claim and comment writers, the fake tick and host, and the release and spawn fixtures.
 */
import { decide } from "../tick/tick-decisions-and-flags.ts";






import { claimStallTick } from "../claim-stall-tick.ts";






import { ledgerLine } from "../../wake/session-endings.ts";






import { performRelease } from "../../wake/ci-class-and-spares.ts";






import { spawnClaimer } from "../../wake/release-line-and-seats.ts";






import { claimRecordComment } from "../../row-claim.ts";






import { STALL_INTERVAL_MS, claimReading, type StallState } from "../../claim-stall/stall-causes-and-claim-readings.ts";






import { nudgeKey } from "../../claims/claim-stall.ts";






import { StallMemory } from "../../claim-stall/stall-memory.test.support.ts";






import { substituteCodeHost } from "../../plugins/active.ts";






import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";






import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";






import { REPO as TRACKER_REPO } from "../../project/project-identity.ts";import { INTERRUPTED_TEXT } from "../../claim-stall/stall-causes-and-claim-readings.ts";



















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
export const said = ({ minutesAgo, author = "a11ign-ai-workers", body = "built the first half", ref = NOW }: {
  minutesAgo: number; author?: string; body?: string; ref?: number }): Comment => ({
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

/**
 * The wake ledger's line for the nudge `worker-7` was sent at `nudgedAt`, recorded as delivered at `deliveredAt` -- the REAL writer's format.
 * The ledger holds a delivered key for one window only, so a longer offer would send it twice.
 * @param nudgedAt when the nudge was sent, in ms
 * @param deliveredAt when the ledger recorded it as delivered, in ms
 * @param session the session the nudge is for
 */
export const nudgeDelivered = (nudgedAt: number, deliveredAt: number, session = "worker-7") =>
  ledgerLine(deliveredAt, nudgeKey(session, 2407, nudgedAt));

export type Agent = { label: string; status: string };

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
 * A holder past the interval, at its first tick: the memory that tick wrote, the comments it read, and the tick's reading.
 * @param claimComment writes the holder's claim comment, given how many minutes before NOW it was posted
 */
export function firstTickOf(claimComment: (minutesAgo: number) => Comment) {
  const comments = [claimComment(N_MIN * 3)];
  const first = tickWith({ commit: null }, comments);
  return { memory: first.memory, comments, first };
}

/**
 * A whole tick over one claimed row. `memory` is the nudge memory the tick reads: a `StallMemory` survives between calls and holds what the tick wrote, as the state file
 * does; a plain record is only what the tick starts from, and is not changed. The result's `memory` is what the tick left.
 * @param world what the fake git and filesystem answer: commits, pushes, dirty files, and whether git breaks
 * @param comments the claimed row's comments, each with the account that wrote it
 * @param options the tick's inputs, each with the default the tests rely on
 * @param options.rows the open rows, with row 2407 claimed by default
 * @param options.memory the nudge memory the tick reads
 * @param options.prs the open pull requests of this repository
 * @param options.merged the merged pull requests, or `null` when they could not be read
 * @param options.restartAt when the gate last restarted, or `null`
 * @param options.now the clock the tick reads
 * @param options.blockedBy the open rows that block the claimed row 2407
 * @param options.ledger the wake ledger's text
 * @param options.elsewhere the other tracked code repository's open and merged pull requests; absent for a project with one code repository
 * @param options.agents herdr's listing of the sessions, or `null` for none; the gate is asked about the row's session only when a test gives a listing, never against the real `herdr` on the host that runs the suite
 * @param options.stateDir the directory the gate reads declarations from; `/state` does not exist, which reads as nobody has declared
 */
export function tickWith(world: World, comments: Comment[], { rows = [row(2407)], memory = {} as Record<string, unknown> | StallMemory, prs = [] as object[],
  merged = null as object[] | null, restartAt = null as number | null, now = NOW, blockedBy = [] as number[], ledger = "",
  elsewhere = undefined as import("../../claim-stall/stall-causes-and-claim-readings.ts").ElsewherePrs | undefined, agents = null as Agent[] | null,
  stateDir = "/state" } = {}) {
  const fakeHost = host(world, now);
  const log: string[] = [];
  const kept = asStallMemory(memory);
  const orders = claimStallTick({ rows: rowsBlockedBy(rows, blockedBy), claimedComments: claimedCommentsOf(rows, comments), openPrs: prs,
    mergedPrs: merged, ...(elsewhere === undefined ? {} : { elsewhere }), io: fakeHost.io, repo: REPO, now, restartAt, agents, stateDir, ledger: () => ledger,
    log: (line: string) => log.push(line), ...stallStoreOf(kept) });
  return { orders: orders as Order[], log, memory: kept.read(), fakeHost };
}

function stallStoreOf(kept: StallMemory) {
  return { read: () => kept.read() as StallState, write: (_p: string, s: object) => kept.write(s) };
}

function rowsBlockedBy(rows: ReturnType<typeof row>[], blockedBy: number[]) {
  return rows.map((r) => (r.number === 2407 && blockedBy.length > 0
    ? { ...r, blockedBy: { nodes: blockedBy.map((n) => ({ number: n, state: "OPEN" })) } } : r));
}

function claimedCommentsOf(rows: ReturnType<typeof row>[], comments: Comment[]) {
  return rows.map((r) => ({ number: r.number, comments }));
}

function asStallMemory(memory: Record<string, unknown> | StallMemory) {
  return memory instanceof StallMemory ? memory : new StallMemory(memory);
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
  const git = (dir: string, args: string[]) => {
    calls.push(`${dir}: ${args.join(" ")}`);
    return gitAnswer(world, args, ref);
  };
  const mtimes = new Map(dirty.map((d) => [`${WT}/${d.file}`, ago(d.ago)]));
  return { calls, io: { git, exists: (p: string) => p === WT && world.worktreeExists !== false, mtime: (p: string) => mtimes.get(p) ?? null,
    cloneOf: (key: string) => ({ clone: `/home/agent/repos/${key}` }) } };
}

function gitAnswer(world: World, args: string[], ref: number): { status: number; out: string } {
  if (world.broken !== undefined && world.broken !== null) return { status: world.broken, out: "" };
  if (args[0] === "rev-parse") return revParseAnswer(world, args);
  if (args[0] === "log") return logAnswer(world, args, ref);
  if (args[0] === "status") return statusAnswer(world, args);
  if (args[0] === "rev-list") return { status: 0, out: `${world.unpushed ?? 0}\n` };
  if (args[0] === "worktree") return { status: 0, out: "" };
  throw new Error(`unexpected git ${args.join(" ")}`);
}

function revParseAnswer(world: World, args: string[]) {
  const remote = String(args.at(-1)).startsWith("refs/remotes/");
  return { status: (remote ? world.originRef === true : world.refExists !== false) ? 0 : 1, out: "" };
}

function logAnswer(world: World, args: string[], ref: number) {
  const minutes = args.at(-1)!.includes("origin/main..origin/") ? world.push : world.commit;
  return { status: 0, out: minutes === null || minutes === undefined ? "" : `${Math.floor((ref - minutes * MIN) / 1000)}\n` };
}

function statusAnswer(world: World, args: string[]) {
  const dirty = world.dirty ?? [];
  return { status: 0, out: args.includes("-z") ? dirty.map((d) => ` M ${d.file}\0`).join("") : dirty.map((d) => ` M ${d.file}\n`).join("") };
}

export const CEO_ORCH = [{ label: "ceo", status: "idle" }, { label: "orchestrator", status: "idle" }];
/** A COMPLETE listing (both standing panes) that does NOT carry `worker-7`: the #2747 fixture -- a closed workspace. */
export const GONE_LISTING = [...CEO_ORCH];
export const OPEN_PR = { number: 9, headRefName: BRANCH };
/** `claimReading`'s facts for a row with ONE open pull request of its own and nothing else going on. */
export const withOpenPr = (): Facts => ({ row: 2407, session: "worker-7", claimedAt: ago(1000), branch: BRANCH, worktree: WT, comment: null, commit: () => null,
  push: () => null, file: () => null, work: () => ({ state: "none", dirty: 0, unpushed: 0 }), openPrs: 1, ownPrs: [OPEN_PR], mergedPr: null, waiting: null,
  blockedBy: [] } as Facts);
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
  const asked: { removed: string[]; added: string[] }[] = [];
  substituteCodeHost({ ...host, rows: editWatchedRows(host, asked) as unknown as typeof host.rows });
  const run = declineRun(calls);
  return { run, calls, edits: () => asked, comments: () => row.comments.map((comment) => comment.body), row };
}

function declineRun(calls: string[][]) {
  return (cmd: string, args: string[]) => {
    if (cmd === "gh") throw new Error("a decline reached `gh` through its run: GitHub is the code host's");
    calls.push(args);
    return "";
  };
}

function editWatchedRows(host: ReturnType<typeof createFakeCodeHost>, asked: { removed: string[]; added: string[] }[]) {
  const watchedCall = (name: string, member: (...given: unknown[]) => unknown) => (...args: unknown[]) => {
    if (name === "editRowLabels") asked.push({ removed: [...(args[0] as { remove: string[] }).remove], added: [...(args[0] as { add: string[] }).add] });
    return member.apply(host.rows, args);
  };
  return Object.fromEntries(Object.entries(host.rows!).map(([name, member]) => typeof member !== "function" ? [name, member]
    : [name, watchedCall(name, member as (...given: unknown[]) => unknown)]));
}
export const RECORD = [claimRecordComment({ session: "worker-7", branch: BRANCH, worktree: WT })];
export const NO_STATUS = () => ({ moved: true }) as const;
/**
 * The default `recordGone` writes a real file, so every decline test but this row's own injects this no-op instead.
 */
export const NOOP_RECORD_GONE = () => {};

export type ReleaseRequest = Parameters<typeof performRelease>[0];
export type ReleaseDeps = Parameters<typeof performRelease>[1];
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
  const deps: ReleaseDeps = releaseDepsOf({ run, exec, fakeHost, agents, options, seen });
  const decline = () => seen.execs.find((e) => ROW_CLAIM_MJS.test(e.args[0] ?? "") && e.args[1] === "decline");
  const comments = () => seen.gh.filter((a) => a[1] === "comment");
  const comment = () => comments()[0]?.join(" ") ?? "";
  return { deps, ...seen, fakeHost, comments, comment, decline };
}

export type ReleaseHostOptions = { world?: World; spare?: boolean; agents?: Agent[]; closeFails?: boolean;
  declineStatus?: number; labels?: string[] | null; wasNotReady?: boolean };
export type ExecCall = { cmd: string; args: string[]; cwd: string };
export type ReleaseSeen = { runs: string[][]; execs: ExecCall[]; gh: string[][]; warns: string[]; cycles: Parameters<ReleaseDeps["cycle"]>[0][];
  kept: Record<number, unknown>; dropped: string[] };

function releaseDepsOf(parts: { run: ReturnType<typeof herdrRunner>; exec: ReturnType<typeof declineExec>; fakeHost: ReturnType<typeof host>; agents: Agent[]; options: ReleaseHostOptions; seen: ReleaseSeen }): ReleaseDeps {
  const { kept } = parts.seen;
  return {
    run: parts.run, exec: parts.exec, io: parts.fakeHost.io, now: NOW, agents: parts.agents, isSpare: () => parts.options.spare ?? true,
    host: { worktreesDir: "/home/agent/repos", primary: REPO, exists: (p: string) => (p === WT ? parts.options.world?.worktreeExists !== false : true) },
    env: {}, warn: (message: string) => { parts.seen.warns.push(message); },
    gh: ghReader(parts.options, parts.seen.gh),
    cycle: (c) => { parts.seen.cycles.push(c); }, dropInstance: (r: string) => { parts.seen.dropped.push(r); return { spawnedAt: 1, rows: [2407] }; },
    keepInstance: (_r: string, row: number) => ({ spawnedAt: 1, rows: [row] }),
    remember: (row: number, k: unknown) => { if (k === null) delete kept[row]; else kept[row] = k; },
  };
}

function herdrRunner(options: ReleaseHostOptions, agents: Agent[], runs: string[][]) {
  return (args: string[]) => {
    runs.push(args);
    if (args.includes("list")) return JSON.stringify({ result: { workspaces: agents.map((a, i) => ({ label: a.label, workspace_id: `w${i}`, agent_status: a.status })) } });
    if (options.closeFails && args.includes("close")) throw new Error("herdr: refused");
    return "";
  };
}

function declineExec(options: ReleaseHostOptions, execs: ExecCall[]) {
  return (cmd: string, rawArgs: string[], opts: { cwd: string }) => {
    const args = rawArgs;
    execs.push({ cmd, args, cwd: opts.cwd });
    if (ROW_CLAIM_MJS.test(args[0] ?? "") && args[1] === "decline") return declineOutput(options, args);
    return { status: 0, output: "" };
  };
}

function declineOutput(options: ReleaseHostOptions, args: string[]) {
  const status = options.declineStatus ?? 0;
  const answer = args.find((a) => a.startsWith("--answer="))?.slice("--answer=".length);
  return { status, output: status === 0
    ? `DECLINED -- #2407 is unclaimed again ${answer ? `and labelled \`answer:${answer}\` (NOT returned to \`ready\`)`
      : options.wasNotReady ? "(was not `ready` before the claim -- not restored)" : "and restored to `ready`"}\n`
    : "NOT DECLINED: the row is held by someone else\n" };
}

function ghReader(options: ReleaseHostOptions, gh: string[][]) {
  return (args: string[]) => {
    gh.push(args);
    if (args[1] !== "view") return "";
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
 * @param options.kept the kept record the claim finds, or `null`
 * @param options.claimStatus the exit status of `row-claim claim`, 0 by default
 * @param options.treeGone whether the kept tree is already gone
 * @param options.vanish whether the tree disappears as the claim lands
 */
export function spawnHost(options: SpawnHostOptions = {}) {
  const execs: { args: string[]; cwd: string }[] = [];
  const fs = new Set<string>(options.kept && !options.treeGone ? [options.kept.worktree] : []);
  const forgotten: number[] = [];
  const exec = spawnExec(options, execs, fs);
  const claimer = spawnClaimer({ exec, exists: (p: string) => fs.has(p), kept: () => options.kept ?? null, forget: (r: number) => { forgotten.push(r); } });
  return { execs, forgotten, claimer, claimArgs: () => execs.find((e) => e.args[1] === "claim")!.args.slice(1) };
}

export type SpawnHostOptions = { kept?: typeof KEPT | null; claimStatus?: number; treeGone?: boolean; vanish?: boolean };

function spawnExec(options: SpawnHostOptions, execs: { args: string[]; cwd: string }[], fs: Set<string>) {
  return (cmd: string, rawArgs: string[], { cwd }: { cwd: string }) => {
    const args = rawArgs;
    execs.push({ args: cmd === "git" ? ["git", ...args] : args, cwd });
    if (cmd === "git" && args[0] === "worktree") fs.add(args[3]);
    if (cmd === "node" && args[1] === "claim") return claimOutcome(options, args, fs);
    return { status: 0, output: "" };
  };
}

function claimOutcome(options: SpawnHostOptions, args: string[], fs: Set<string>) {
  const status = options.claimStatus ?? 0;
  if (status === 0 && !args.some((a) => a.startsWith("--adopt="))) fs.add(`/home/agent/repos/wt-2407`);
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
/**
 * No pane was interrupted while this was written, so the needle is the row's own quotation (`INTERRUPTED_TEXT`), pinned against a layout copied from a real idle pane.
 */
export const INTERRUPTED_LINE = `  ⎿  ${INTERRUPTED_TEXT}`;

export const key = "worker-9/answer-owed/row-1/x";
