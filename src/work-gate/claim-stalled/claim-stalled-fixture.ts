/**
 * Shared setup for the claim-stall tests: the clock and ids, the claim and comment writers, the fake tick and host, and the release and spawn fixtures.
 */

import { present } from "../../lib/present.ts";
import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO as TRACKER_REPO } from "../../project/project-identity.ts";
import { claimRecordComment } from "../../row-claim/claim-writes/claim-release-and-decline/release-record.ts";
import type { Comment, GitAnswer, HostMember, LabelEdit, LabelEditRequest, SaidOptions, World } from "./claim-stalled-fixture.types.ts";

export const MIN = 60_000;
export const NOW = Date.parse("2026-09-25T16:00:00Z");
export const iso = (ms: number) => new Date(ms).toISOString();
export const ago = (minutes: number) => NOW - minutes * MIN;

export const BRANCH = "agent/one-instance-one-row-2407";
export const WORKTREE = "../wt-2407";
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
  return Object.fromEntries(Object.entries(host.rows).map(([name, member]) => [name, typeof member === "function" ? watchedCall(name, member as HostMember) : member]));
}
export const RECORD = [claimRecordComment({ session: "worker-7", branch: BRANCH, worktree: WT })];
export const NO_STATUS = () => ({ moved: true }) as const;
/**
 * The default `recordGone` writes a real file, so every decline test but this row's own injects this no-op instead.
 */
export const NOOP_RECORD_GONE = () => {};
/**
 * Matches the exec calls that run row-claim: `performRelease` (decline), `spawnClaimer.claim` (claim, fresh and `--adopt=`) and `releaseClaim`'s undo.
 */
export const ROW_CLAIM_MJS = /row-claim\.ts$/;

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
  const minutes = present(arguments_.at(-1), "the range argument of the git call").includes("origin/main..origin/") ? world.push : world.commit;
  return { status: 0, out: minutes === undefined ? "" : `${Math.floor((ref - minutes * MIN) / 1000)}\n` };
}

function statusAnswer(world: World, arguments_: string[]) {
  const dirty = world.dirty ?? [];
  return { status: 0, out: arguments_.includes("-z") ? dirty.map((d) => ` M ${d.file}\0`).join("") : dirty.map((d) => ` M ${d.file}\n`).join("") };
}

export const BOX = "─".repeat(120);
/**
 * The pane's bottom is Claude Code's input box (a rule, `❯`, a rule) and a status footer, so 'the last line' is the last non-empty line ABOVE the box.
 * @param content the pane's lines, above the input box
 */
export const pane = (...content: string[]) => [...content, "", BOX, "❯", BOX,
  "  Week ━━╸─────── 21% used (resets Thu 08:00) | Sonnet 5 · high", "  ⏵⏵ bypass permissions on (shift+tab to cycle) · ← for agents"].join("\n");

export const key = "worker-9/answer-owed/row-1/x";
