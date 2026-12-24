/**
 * Whether the claim would refuse a row before a process is started for it, and the line or chairman-row comment that says why.
 */
import { createHash } from "node:crypto";
import { readWithFirstWaveTogether, runBatch } from "../../work-gate/reads/read-memo-and-exit.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { REPO } from "../../project/project-identity.ts";
import { lookupBlockedByEdge, blockedByEdgeReason } from "../../row-claim/blocked-by-edge-rule.ts";
import { fileOverlapReason, lookupMyRegionFiles, lookupOpenPrFiles } from "../../row-claim/file-overlap-rule.ts";
import { firstLine } from "../../agents/herdr-agents.ts";
import { rows } from "../../plugins/rows.ts";
import { defaultGh, guardedGh, rowMention, type RowRef } from "../exit-and-limits.ts";
import { rowRefOfOrder, type ClaimRefused } from "../pull-request-spawn-orders.ts";
import { MERGE_QUEUE_WAIT_PHRASE } from "../session-endings.ts";
import { trackerRepositoryOf } from "../fyi-queue.ts";
import { rowComments } from "../merge-queue-wait.ts";
import { attempt } from "../../lib/attempt.ts";
/**
 * The FIRST tracker's row an order is about, or `null` -- for another tracker's row too, deliberately: its number alone names the wrong
 * row (`multi-board-gate.test.ts` pins `other#7` is not row 7). A caller that can act on a keyed row asks {@link rowRefOfOrder}.
 *
 * @param order the order whose cause names the row
 * @param order.causeKey the cause the order names, ending in the row's number
 */
export function rowOfOrder(order: { causeKey: string; }): number | null {
  const ref = rowRefOfOrder(order);
  return ref !== null && ref.key === "" ? ref.number : null;
}

/**
 * THE KEY A ROUTE IS FILED UNDER (a11ign/agent-org#756): the bare number for the first tracker's row, `agent-org#7` for another's, so a keyed row never takes the route of the
 * first tracker's row of the same number. The first tracker's stays a number, as every reader of the routes already has it.
 */
export type RouteKey = number | string;

/**
 * SPAWN ONLY FOR A ROW THAT WOULD PASS THE CLAIM (`ceo`, #1950 ruling d): the answer to "would the claim refuse
 * this row" for an order about to start a process, so no instance is created to be refused and sit idle.
 *
 * THE CLAIM'S OWN CHECKS, CALLED: #1886's `blockedBy` edge and B4's file overlap, through the same readers
 * `row-claim` uses (`blockedByEdgeReason`, `fileOverlapReason`). B2 is not asked -- a fresh instance holds no
 * rows. `lane:` and `runner:` are not asked either: the gate already routes by lane, and a `lane:ceo` order is
 * not addressed to the pool.
 *
 * EACH REFUSAL NAMES ITS CHECK, because the log line is the only place a row that keeps not spawning can be
 * explained. The row stays OFFERED: a derived cause is not recorded for a refusal, so the next tick asks again
 * and the row spawns once the edge closes or the other pull request merges.
 *
 * A LOOKUP THAT CANNOT ASK OFFERS THE ROW, as the claim does (B2/B4/#1886 all fail open): a guard that stops all
 * spawning when GitHub is down is bypassed and then never consulted. It is SAID. The open-PR list is read once
 * per tick and only when a row has a Region to compare -- it is the expensive read.
 *
 * A CHAIRMAN ROW'S REFUSAL IS WRITTEN ON THE ROW (#4524, `startFresh`): the journal line above is the only place anyone is told, and
 * on 2026-10-09 four ticks of `UNDELIVERED ... #4629 would be refused at the claim by the file-overlap check (B4)` were read by the
 * chairman as the pass serving plain orders first. It is written ONCE per cause ({@link sayOnChairmanRow}), through `post`, which is
 * leak-guarded and is the one write here. When the pull request in the way is IN THE MERGE QUEUE ({@link inMergeQueue}) the claim
 * would refuse today and clear by itself, so the answer is a WAIT that names the PR ({@link MERGE_QUEUE_WAIT_PHRASE}), not a refusal.
 * B4 is not bypassed either way: a wait and a refusal both leave the row unstarted. Open pull requests are read once per tracker, because `Closes #7` in a pull request names the row of the tracker the row lives in. A keyed chairman row is not written on, since `sayOnChairmanRow` and the merge-queue read name the first tracker's issue, and a comment on another repository's row is worse than the journal line it replaces; the refusal is still said there.
 *
 * @param options the seams the check uses, each optional
 * @param options.run the runner of GitHub's commands, `defaultGh` by default
 * @param options.post the writer of a comment on a row, `guardedGh` by default
 * @param options.repos the repositories the trackers name, when given
 * @param options.warn where a warning line goes
 * @returns why the claim would refuse, or `null`
 */
export function spawnClaimability({ run = defaultGh, post = guardedGh, repos,
  warn = (line) => { process.stderr.write(`${line}\n`); } }: { run?: (args: string[]) => string; post?: (args: string[]) => string; warn?: (line: string) => void;
    repos?: readonly { key: string; repo: string; }[]; } = {}): (order: { causeKey: string; startFresh?: boolean; }) => string | null {
  const readOpenPrs = openPrsReader({ run, warn, repos });
  return (order) => claimabilityOf({ order, run, post, warn, readOpenPrs, repos });
}

function claimabilityOf({ order, run, post, warn, readOpenPrs, repos }: { order: { causeKey: string; startFresh?: boolean; }; run: (args: string[]) => string; post: (args: string[]) => string; warn: (line: string) => void; readOpenPrs: (trackerRepo?: string) => ReturnType<typeof lookupOpenPrFiles>; repos?: readonly { key: string; repo: string; }[]; }): string | null {
  const ref = rowRefOfOrder(order);
  if (ref === null) return `cannot tell which row "${order.causeKey}" is about, so cannot ask the claim's checks`;
  const repo = ref.key === "" ? undefined : trackerRepositoryOf(ref.key);
  if (repo === null) return `cannot tell which tracker "${ref.key}" is in "${order.causeKey}": the project declares no tracker with that key, so cannot ask the claim's checks (#4685)`;
  const chairman = order.startFresh === true && ref.key === "";
  const hold = claimHold(ref, { run, warn, readOpenPrs, chairman, repos, repo });
  if (hold === null) return null;
  if (chairman) sayOnChairmanRow(ref.number, hold, { run, post, warn });
  return hold.reason;
}

function openPrsReader({ run, warn, repos }: { run: (args: string[]) => string; warn: (line: string) => void; repos?: readonly { key: string; repo: string; }[]; }): (trackerRepo?: string) => ReturnType<typeof lookupOpenPrFiles> {
  const openPrsOf = new Map<string, ReturnType<typeof lookupOpenPrFiles>>();
  return (trackerRepo) => readOpenPrsAt({ openPrsOf, trackerRepo, run, warn, repos });
}

function readOpenPrsAt({ openPrsOf, trackerRepo, run, warn, repos }: { openPrsOf: Map<string, ReturnType<typeof lookupOpenPrFiles>>; trackerRepo: string | undefined; run: (args: string[]) => string; warn: (line: string) => void; repos?: readonly { key: string; repo: string; }[]; }): ReturnType<typeof lookupOpenPrFiles> {
  const at = trackerRepo ?? "";
  if (!openPrsOf.has(at)) {
    const read = (r: typeof run) => lookupOpenPrFiles({ run: r, log: warn, repos, ...(trackerRepo === undefined ? {} : { trackerRepo }) });
    openPrsOf.set(at, readWithFirstWaveTogether(read, { run, batch: run === defaultGh ? runBatch : undefined }) as ReturnType<typeof lookupOpenPrFiles>);
  }
  return openPrsOf.get(at) as ReturnType<typeof lookupOpenPrFiles>;
}

/** Why the claim would not take a row now: the line the journal prints, and `key`, which names the CAUSE so a row is told of it once. */
type ClaimHold = { reason: string; key: string; waits: boolean; };

/**
 * The claim's own checks for a row, in the claim's order: #1886's `blockedBy` edge, then B4. `null` when neither would refuse, or could not ask
 * (both fail open, as the claim does). `chairman` is asked for the one read a plain row does not pay: whether the PR in B4's way is in the merge queue.
 * A keyed row is read in its own tracker, and the refusal says which: the same number in the first tracker is another row.
 *
 * @param ref the row to ask about
 * @param options the seams the checks use, and the row's tracker
 * @param options.run the runner of GitHub's commands
 * @param options.warn where a warning line goes
 * @param options.readOpenPrs the reader of a tracker's open pull requests
 * @param options.chairman whether the row is the chairman's
 * @param options.repos the repositories the trackers name, when given
 * @param options.repo the row's own repository, when it is keyed
 */
function claimHold(ref: RowRef, { run, warn, readOpenPrs, chairman, repos, repo }: { run: (args: string[]) => string; warn: (line: string) => void; readOpenPrs: (trackerRepo?: string) => ReturnType<typeof lookupOpenPrFiles>; chairman: boolean; repos?: readonly { key: string; repo: string; }[]; repo?: string; }): ClaimHold | null {
  return blockedHoldOf(ref, { run, repo }) ?? b4HoldOf(ref, { run, warn, readOpenPrs, chairman, repos, repo });
}

function blockedHoldOf(ref: RowRef, { run, repo }: { run: (args: string[]) => string; repo?: string; }): ClaimHold | null {
  const row = ref.number;
  const name = rowMention(ref);
  const where = repo === undefined ? {} : { repo };
  const blocked = blockedByEdgeReason(lookupBlockedByEdge(row, { run, ...where }));
  if (blocked) {
    return { reason: `${name}${repo === undefined ? "" : ` in ${repo}`} would be refused at the claim by the \`blockedBy\` check (#1886): ${blocked}`, waits: false,
      key: `blockedBy:${createHash("sha256").update(blocked).digest("hex").slice(0, 8)}` };
  }
  return null;
}

function b4HoldOf(ref: RowRef, { run, warn, readOpenPrs, chairman, repos, repo }: { run: (args: string[]) => string; warn: (line: string) => void; readOpenPrs: (trackerRepo?: string) => ReturnType<typeof lookupOpenPrFiles>; chairman: boolean; repos?: readonly { key: string; repo: string; }[]; repo?: string; }): ClaimHold | null {
  const row = ref.number;
  const name = rowMention(ref);
  const where = repo === undefined ? {} : { repo };
  const mine = lookupMyRegionFiles(row, { run, ...where });
  if (mine === null || mine.length === 0) return null;
  const overlap = overlapOf({ mine, row, repo, readOpenPrs, warn, name });
  if (overlap === null) return null;
  return overlapHold({ name, overlap, chairman, run, warn, repos });
}

function overlapOf({ mine, row, repo, readOpenPrs, warn, name }: { mine: string[]; row: number; repo?: string; readOpenPrs: (trackerRepo?: string) => ReturnType<typeof lookupOpenPrFiles>; warn: (line: string) => void; name: string; }): ReturnType<typeof firstOverlap> {
  const openPrs = readOpenPrs(repo);
  if (openPrs === null) {
    warn(`wake: could not read the open pull requests -- offering ${name} a spawn anyway (B4 fails open).`);
    return null;
  }
  return firstOverlap(mine, openPrs, row);
}

function overlapHold({ name, overlap, chairman, run, warn, repos }: { name: string; overlap: NonNullable<ReturnType<typeof firstOverlap>>; chairman: boolean; run: (args: string[]) => string; warn: (line: string) => void; repos?: readonly { key: string; repo: string; }[]; }): ClaimHold {
  const named = prLabel(overlap.pr);
  if (chairman && inMergeQueue(overlap.pr, { run, warn, repos })) {
    return { key: `queue:${named}`, waits: true,
      reason: `${name} waits for ${named}, ${MERGE_QUEUE_WAIT_PHRASE}: B4 (no two open pull requests touch the same file) clears when it merges, and the next tick starts a fresh engineer for it` };
  }
  return { reason: `${name} would be refused at the claim by the file-overlap check (B4): ${overlap.reason}`, key: `B4:${named}`, waits: false };
}

/**
 * The first open pull request B4 would refuse a row for, and why. The rule is asked ONE pull request at a time: every exclusion in it (own PR,
 * held and waiting, not comparable) is per pull request, so the first refusal of a one-element list is the first refusal of the whole one, and the
 * pull request is known -- which is what a wait needs and the rule's own text does not give back as data.
 *
 * @param mine the files the row's Region names
 * @param openPrs the open pull requests to compare with, each with its files
 * @param row the row's number
 */
function firstOverlap(mine: string[], openPrs: NonNullable<ReturnType<typeof lookupOpenPrFiles>>, row: number) {
  for (const pr of openPrs) {
    const { reason } = fileOverlapReason(mine, [pr], { rowNumber: row });
    if (reason) return { pr, reason };
  }
  return null;
}

/**
 * `#N`, or `#N in owner/repo` for a pull request of a repository other than the first: the rule's own `prName`.
 *
 * @param pr the pull request, which names its repository when it is not the first tracker's
 * @param pr.number the pull request's number
 */
function prLabel(pr: { number: number; }): string {
  const { repo } = pr as { repo?: string; };
  return repo === undefined ? `#${pr.number}` : `#${pr.number} in ${repo}`;
}

/**
 * Is this pull request in the merge queue? `gh pr view --json` has no such field, so it is the GraphQL `mergeQueueEntry`, one read for one pull
 * request. A read that fails says so and answers "no": a refusal is the answer that never hides a row, a wait is the one that excuses it.
 *
 * @param pr the pull request to ask about
 * @param pr.number the pull request's number
 * @param options the seams the read goes through
 * @param options.run the runner of GitHub's commands
 * @param options.warn where a warning line goes
 * @param options.repos the repositories the trackers name, when given
 */
function inMergeQueue(pr: { number: number; }, { run, warn, repos }: { run: (args: string[]) => string; warn: (line: string) => void; repos?: readonly { key: string; repo: string; }[]; }): boolean {
  const { repo } = pr as { repo?: string; };
  const slug = repo ?? (repos ?? homeProjectDeclaration().code).find((r) => r.key === "")?.repo ?? REPO;
  try {
    return rows().isPullQueued({ repo: slug, number: pr.number, run });
  } catch (err) {
    warn(`wake: could not read whether ${slug}#${pr.number} is in the merge queue (${firstLine(err)}) -- reporting the overlap as a refusal, not a wait.`);
    return false;
  }
}

/**
 * Write a chairman row's claim hold on the row, UNLESS this cause is already there: the marker carries the row and the cause, so a refusal that
 * stands for an hour is one comment, and a NEW cause (the wait ends and the PR is still open) is a second. The row is the state, so the read is the
 * row's comments and nothing is kept in the ledger. A write that fails is SAID and retried by the next tick -- the journal line still stands.
 *
 * @param row the chairman row's number
 * @param hold the claim hold to write on the row
 * @param options the seams the read and the write go through
 * @param options.run the runner of GitHub's commands
 * @param options.post the writer of a comment on the row
 * @param options.warn where a warning line goes
 */
function sayOnChairmanRow(row: number, hold: ClaimHold, { run, post, warn }: { run: (args: string[]) => string; post: (args: string[]) => string; warn: (line: string) => void; }) {
  const marker = `<!-- chairman-row-hold:${row}:${hold.key} -->`;
  const written = attempt(() => {
    if (rowComments(row, marker, run).some((c) => c.marked)) return;
    const headline = hold.waits ? "**Waiting, not refused: this `priority:chairman` row is not started this tick, and will be.**"
      : "**This `priority:chairman` row was NOT started this tick: the claim would refuse it.**";
    rows().commentOnRow({ number: row, body: `${marker}\n${headline} ${hold.reason}\n\nThe gate offers the row again every tick and starts a fresh engineer on the first tick the cause is gone. This is written once for this cause.\n`, run: post });
  });
  if (!written.ok) warn(`wake: could not write #${row}'s claim ${hold.waits ? "wait" : "refusal"} on the row (${firstLine(written.error)}) -- the journal line stands and the next tick tries again.`);
}

/**
 * A CHAIRMAN ROW THE CLAIM REFUSES, AFTER THE PRECHECK PASSED, IS WRITTEN ON THE ROW TOO (#4524, third reopening). Measured 2026-10-10 08:16-08:26Z:
 * #4764 carried `priority:chairman` and five ticks said `UNDELIVERED ... no spawn: the claim of #4764 as worker-4764 did not hold (NOT CLAIMED: overlaps the Region of
 * #4738, a row already claimed ...)`. {@link spawnClaimability} reads OPEN PULL REQUESTS, so it passed; the refusal was the claim's own (B4's second half, a row
 * already `in-progress`), made inside the spawn, and no one was told but the journal. It is not the tick's allowance and not the pool: `startFresh` lifted both.
 * Written ONCE per cause by {@link sayOnChairmanRow}; B4 is not bypassed, the row is only no longer silent. A keyed row is not written on, for the reason {@link spawnClaimability} gives: the first tracker's issue of that number is another row.
 *
 * @param options the seams the write goes through, each optional
 * @param options.run the runner of GitHub's commands, `defaultGh` by default
 * @param options.post the writer of a comment on the row, `guardedGh` by default
 * @param options.warn where a warning line goes
 */
export function sayClaimRefusal({ run = defaultGh, post = guardedGh, warn = (line) => { process.stderr.write(`${line}\n`); } }: {
  run?: (args: string[]) => string; post?: (args: string[]) => string; warn?: (line: string) => void; } = {}): ClaimRefused {
  return (order, refusal) => {
    const ref = rowRefOfOrder(order);
    if (order.startFresh !== true || ref === null || ref.key !== "") return;
    const key = `claim:${createHash("sha256").update(refusal).digest("hex").slice(0, 8)}`;
    sayOnChairmanRow(ref.number, { reason: refusal, waits: false, key }, { run, post, warn });
  };
}
