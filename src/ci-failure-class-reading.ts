/**
 * Split out of `src/ci-failure-class.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: AGGREGATOR_CHECK, AGGREGATOR_LINE, AGGREGATOR_STEP, BOARD_STATUS, CHECK_LINE, CiFailureFacts, FACTS_HEADROOM_BYTES, FILE_WINDOW_LINES, FailureSignature, Gh, IncidentRow, MAX_ERROR_LINES, MAX_LINE_CHARS, REFRESH_GRACE_MS, RUNNER_SETUP_STEP, RedCheck, RedPr, RedPullRequest, Run, SAME_TIME_MS, SIGNATURE_NOISE, SOURCE_FILE, STALE_MERGE_REF, TEST_FAILURE, boardIncident, failingFile, failureLine, hashOf, healBoard, isAggregator, lateVictims, mergedAtOfClosedPr, mergedFixAt, normalise, notedAs, parseRef, readSignature, stillOpenAndBehind, touchesDiff, trimErrorLines, updateBranch. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { REPO } from "./project-identity.ts";
import { PROJECT_NUMBER, PROJECT_OWNER } from "./board-snapshot-scope.ts";
import { BACKLOG_LABEL, OUT_OF_RELEASE_LABEL } from "./project-vocabulary.ts";
import { boardFiledRow } from "./ticket-port/board-filed-row.ts";
import { rows } from "./plugins/rows.ts";
import type { SharedFailureRowRead } from "./plugins/contracts/code-host-rows-classes.ts";
import { MAX_STATE_BYTES } from "./decision-provider.ts";
import { ERROR_LINE, LOG_TIMESTAMP, NOT_THE_FAILURE, withoutColour } from "./ci-log-lines.ts";

/** At most this many error lines are sent, so the state stays a few fields and never a log. */
export const MAX_ERROR_LINES = 40;

const MAX_LINE_CHARS = 160;

/** Room left under the decision seam's own state limit for the fields that are not error lines. */
const FACTS_HEADROOM_BYTES = 512;

/** What is known about one red check. The four booleans are computed in code; `rerunAlready` is whether this run was already rerun once. */
export type CiFailureFacts = {
  /** The same test is red on `main` at the same time. */
  redOnMain: boolean;
  /** The same test is red on other open pull requests at the same time. */
  redOnOtherPrs: boolean;
  /** The test reads outside its repository (another repository's checkout, the network, the host). */
  readsOutsideRepository: boolean;
  /** The error text is a rate limit or a runner that was lost. */
  rateLimitOrRunnerLost: boolean;
  rerunAlready: boolean;
  /**
   * agent-org#1524: the acceptance gate could not read the diff, because the merge commit the run checked out has no parents (a superseded merge). A rerun checks out that same
   * commit, so it cannot clear it. Absent is `false`, so a caller that does not read it is today's classifier.
   */
  staleMergeRef?: boolean;
};

/** The first non-blank lines with colour codes removed and each line cut, kept under {@link MAX_ERROR_LINES} and the bytes the seam allows beside the facts. */
export function trimErrorLines(lines: readonly string[]): string[] {
  const kept: string[] = [];
  let bytes = FACTS_HEADROOM_BYTES;
  for (const raw of lines) {
    const line = withoutColour(raw).trim().slice(0, MAX_LINE_CHARS);
    if (line === "") continue;
    bytes += Buffer.byteLength(JSON.stringify(line)) + 1;
    if (kept.length >= MAX_ERROR_LINES || bytes > MAX_STATE_BYTES) break;
    kept.push(line);
  }
  return kept;
}

/** The code host's program, as an injected seam: the arguments, the stdout back. The code host's operations below are run on it. */
export type Gh = (args: string[]) => string;

/** The pull request a red order is about: `repo` is `owner/name`, and `head8` is the head the order's cause key carries. */
export type RedPullRequest = { repo: string; number: number; head8: string };

/** A run this recent counts as "at the same time". A red `main` from last week is a different failure. */
export const SAME_TIME_MS = 6 * 60 * 60 * 1000;

// agent-org#1524: the acceptance gate's own words when the merge commit it checked out has no parents, so the diff cannot be read. Both lines it prints say "could not read the diff".
export const STALE_MERGE_REF = /the diff could not be read|could not read the diff/;

/** A fix this young is still the notified PRs' to refresh; the detector waits this long before it takes a PR nobody noted. */
export const REFRESH_GRACE_MS = 10 * 60 * 1000;

/** The runner's own steps: a failure here is never the PR's diff, so ONE PR in one is enough. */
export const RUNNER_SETUP_STEP = /^(set up job|initialize containers|complete job|checkout|run actions\/checkout)/i;

/** The roll-up job reports OTHER jobs' results, so its failure is every failure's echo: it names no cause (#5098). By name, by step, and by the line its script prints. */
const AGGREGATOR_CHECK = /(^|[\s/])gate$/i;

const AGGREGATOR_STEP = /^every job (?:that )?ran\b/i;

const AGGREGATOR_LINE = /##\[group\]Run for result in|\ba job reported\b|\breported '[^']*', not success/;

/** What a test runner prints for the test that failed, which names the file: rstest/vitest `FAIL file > name`, TAP `not ok`. */
const TEST_FAILURE = /^(?:##\[error\]|FAIL\b|not ok\b)/;

const FILE_WINDOW_LINES = 30;

const SOURCE_FILE = /((?:[\w@.-]+\/)*[\w@.-]+\.(?:tsx?|mts|cts|jsx?|mjs|cjs|py|rb|go|rs|sh|ya?ml|json))\b/;

const SIGNATURE_NOISE: readonly [RegExp, string][] = [
  [/\d{4}-\d\d-\d\dT[\d:.]+Z\s*/g, ""], [/##\[error\]/g, ""], [/\b[0-9a-f]{7,40}\b/g, "<sha>"], [/\/home\/runner\/work\/\S*/g, "<path>"], [/\d+/g, "#"],
];

export type Run = (args: string[]) => string;

/** One red Actions check of an open pull request, as the rollup carries it. */
export type RedCheck = { name: string; detailsUrl: string; completedAt?: string };

/** An open pull request with red checks: `ref` is the order's own subject (`pr-7`, `pr-agent-org#7`), `repo` is `owner/name`. */
export type RedPr = { ref: string; repo: string; number: number; checks: RedCheck[]; headBehind?: boolean };

/** `file` is the source file the failure names (`null` when the log names none): it decides whether a match is outside the PR's diff, so it is part of the key unless the step is setup. */
export type FailureSignature = { check: string; step: string; line: string; file: string | null };

// ---- the incident row
export const hashOf = (key: string): string => {
  let hash = 0;
  for (const ch of key) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  return hash.toString(16).padStart(8, "0");
};

const CHECK_LINE = /^Check: (.*)$/m;

export type IncidentRow = SharedFailureRowRead;

// #5405: THE INCIDENT ROW IS ON THE BOARD WHEN IT IS FILED. A bare `gh issue create` left it off Project 1, where `row-off-board` trips on it and nothing can board it. Order is
// row-file's: the card, then its Status, then the labels LAST, so a row that carries `out-of-release` is one whose Status was already set.
// A RETRY AFTER A PARTIAL BOARD: the card may already be on Project 1 (item-add landed, the Status did not). The card is added only when the issue is NOT on the board at
// all -- a second item-add is refused or duplicates it, and `isIssueOnBoard` is the read that tells "absent" from "on it with no Status". An unreadable board throws: the next tick retries.
const BOARD_STATUS = "Backlog";

export const parseRef = (ref: string): { repo: string; number: number } | null => {
  const match = /^([^/\s]+\/[^#\s]+)#(\d+)$/.exec(ref);
  return match === null ? null : { repo: match[1], number: Number(match[2]) };
};

export const mergedFixAt = (row: IncidentRow, run: Run): number | null => {
  for (const pr of row.closedBy) {
    const mergedAt = mergedAtOfClosedPr({ pr, run });
    if (mergedAt !== null) return mergedAt;
  }
  return null;
};

const mergedAtOfClosedPr = ({ pr, run }: { pr: { number: number; repo?: string }; run: Run }): number | null => {
  try {
    const mergedAt = rows().pullMergedAtOf({ repo: String(pr.repo), number: pr.number, run });
    if (mergedAt !== null) return Date.parse(mergedAt);
    return null;
  } catch {
    return null;
  }
};

/** Open PRs red on the incident's check since BEFORE the fix merged, whose failure matches the incident's: the ones nobody noted. */
export function lateVictims(row: IncidentRow, { open, mergedAt, run }: { open: readonly RedPr[]; mergedAt: number; run: Run }): string[] {
  const check = CHECK_LINE.exec(row.body)?.[1]?.trim();
  const wanted = /^First error line: (.*)$/m.exec(row.body)?.[1]?.trim();
  if (check === undefined || wanted === undefined) return [];
  return open.filter((pr) => pr.checks.some((c) => c.name === check && Date.parse(String(c.completedAt)) < mergedAt && readSignature(c, run)?.line === wanted)).map(notedAs);
}

export const notedAs = (pr: Pick<RedPr, "repo" | "number">): string => `${pr.repo}#${pr.number}`;

/**
 * The failing step and the failing line of one job, or `null` when either read was refused, the job has no failed step, or it is a ROLL-UP (it reports other jobs, so it has no
 * failure of its own). Normalised, so two runs compare equal.
 */
export function readSignature(check: RedCheck, run: Run): FailureSignature | null {
  const job = rows().jobOfCheckUrl(check.detailsUrl);
  if (job === null || isAggregator(check)) return null;
  try {
    const failedStep = rows().jobFailedStepOf({ ...job, run });
    if (failedStep === null || AGGREGATOR_STEP.test(failedStep)) return null;
    const lines = withoutColour(rows().jobLogTextOf({ ...job, run })).split("\n");
    const at = failureLine(lines);
    if (at < 0 || AGGREGATOR_LINE.test(lines[at])) return null;
    return { check: check.name, step: failedStep, line: normalise(lines[at]), file: failingFile(lines, at) };
  } catch {
    return null; // a refused read: UNCLASSIFIED, never "shared"
  }
}

const normalise = (line: string): string => SIGNATURE_NOISE.reduce((text, [pattern, to]) => text.replace(pattern, to), withoutColour(line)).trim().slice(0, MAX_LINE_CHARS);

export const isAggregator = (check: Pick<RedCheck, "name">): boolean => AGGREGATOR_CHECK.test(check.name);

/** The log line that IS the failure: a test runner's or an `##[error]` line first, else the first error-looking line that is not a warning or an echoed command (#5098). */
function failureLine(lines: readonly string[]): number {
  const text = (line: string) => line.replace(LOG_TIMESTAMP, "").trim();
  const plausible = lines.map((line, at) => [at, text(line)] as const).filter(([, line]) => ERROR_LINE.test(line) && !NOT_THE_FAILURE.test(line));
  const named = plausible.find(([, line]) => TEST_FAILURE.test(line)) ?? plausible[0];
  return named?.[0] ?? lines.findIndex((line) => ERROR_LINE.test(line));
}

/** The first source file named from the failing line on, as the repository writes it (the runner's checkout prefix and any `:line:col` removed); `null` when none is named. */
function failingFile(lines: readonly string[], from: number): string | null {
  for (const line of lines.slice(from, from + FILE_WINDOW_LINES)) {
    const found = SOURCE_FILE.exec(line.replace(LOG_TIMESTAMP, ""))?.[1];
    if (found === undefined || found.includes("node_modules/")) continue;
    return found.replace(/^.*?\/work\/[^/]+\/[^/]+\//, "").replace(/^\.\//, "");
  }
  return null;
}

export function stillOpenAndBehind(repo: string, number: number, run: Run): boolean {
  try {
    return (rows().openPullBehindBy({ repo, number, run }) ?? 0) > 0;
  } catch {
    return false; // could not tell: not touched
  }
}

// ---- the refresh
/** `PUT update-branch` for one pull request, `true` when GitHub accepted it, `false` when it refused (a conflict) -- never throws. */
export function updateBranch(repo: string, number: number, run: Run): boolean {
  try {
    rows().updatePullBranch({ repo, number, run });
    return true;
  } catch {
    return false;
  }
}

/** A row filed before #5405, or one whose boarding was refused, carries no release declaration: board it now. The row exists, so a refusal is logged, not thrown. Returns `false` when the board was refused. */
export function healBoard(row: IncidentRow, run: Run, log: (line: string) => void): boolean {
  if (row.labels?.includes(OUT_OF_RELEASE_LABEL)) return true;
  try {
    boardIncident(row.number, run);
    return true;
  } catch (error) {
    log(`ci-shared-failure: could not board #${row.number} (${String((error as Error).message).split("\n")[0]}); the next tick retries\n`);
    return false;
  }
}

export function boardIncident(number: number, run: Run): void {
  boardFiledRow({ repo: REPO, number, owner: PROJECT_OWNER, projectNumber: PROJECT_NUMBER, status: BOARD_STATUS, labels: [BACKLOG_LABEL, OUT_OF_RELEASE_LABEL], run });
}

/** Does this failing file belong to what the PR changed: the file itself, or the source/test beside it (`foo.ts` and `foo.test.ts` cover each other)? */
export function touchesDiff(file: string, changed: readonly string[]): boolean {
  const bare = (path: string) => path.replace(/\.(?:test|spec)(?=\.[^./]+$)/, "");
  const same = (a: string, b: string) => a === b || a.endsWith(`/${b}`) || b.endsWith(`/${a}`);
  return changed.some((path) => same(bare(path), bare(file)));
}
