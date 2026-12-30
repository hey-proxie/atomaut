/**
 * Imports only the rule leaves, never the whole entry point: importing `merge-guard.ts` from the arming door made a cycle that failed at load.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { projectRootOrRefuse } from "../lib/state-files/settings-root.ts";
import { factOf, isUnreadable } from "../lib/unreadable.ts";
import type { Unreadable } from "../lib/unreadable.types.ts";
import { HOME_SETTINGS, PROJECT_DECLARATION_PATH } from "../project/project-config.ts";
import { REPO } from "../project/project-identity.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { HOLD_PREFIX, holdersOf } from "../pulls/pr-state/pr-hold-state.ts";
import { type TestsFirstFacts, testsFirstReadsOf } from "../ticket-port/tests-first-reads.ts";
import { approvalHeadReasons } from "./approval-head-rule.ts";
import { headTipMismatchReason } from "./head-tip-rule.ts";
import type { GuardVerdict } from "./index.types.ts";
import { lookup } from "./lookups.ts";
import type { ClosedRowRef, MovedOnFacts, TestsFirstOptions, TestsFirstPull, TestsFirstReading, VerdictFacts, VerdictPr } from "./safety-verdict.types.ts";

export const EXIT = { READY: 0, REFUSED: 1, CANNOT_ASK: 2 };

/** The review-body line that lets a PR move its named tests. Explicit on purpose: an ordinary approval says nothing about the tests. */
const TESTS_FIRST_APPROVAL = /^\s*Tests-first:\s*changes?\s+approved\b/im;
const TESTS_FIRST_INLINE = /^\s*(?:\*\*|__)?Tests-first:(?:\*\*|__)?\s*(.*)$/i;
const TESTS_FIRST_HEADING = /^\s*#{1,6}\s*Tests-first\b(?::\s*(.*))?.*$/i;
const MARKDOWN_HEADING = /^\s*#{1,6}\s/;
const PATH_SHAPE = /^[\w@.+~-]+(?:\/[\w@.+~-]+)*\.\w+$/;
const TEST_NAMED = /(^|[._-])(test|tests|spec)([._-]|$)/i;
const TEST_DIRECTORY = /(^|\/)(tests?|__tests__)\//;
const CLOSING_REFERENCES = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+((?:[\w.-]+\/[\w.-]+)?#\d+(?:\s*,\s*(?:[\w.-]+\/[\w.-]+)?#\d+)*)/gi;

export type { TestsFirstFacts } from "../ticket-port/tests-first-reads.ts";

/** What could not be read when the tests-first facts are unreadable. */
const TESTS_FIRST_UNREAD = "the tests its rows name, its first commit and its reviews (#5109)";

/**
 * The facts come from REST only, because the required gate answers through a GraphQL outage. The rows a PR closes are read from its own `Closes` line, which `pr:open` and CI already refuse a PR for omitting.
 * @param pr the pull request: its number, head, author and body
 * @param pr.number the pull request's number
 * @param pr.head the head commit
 * @param pr.author the author's login, or `null`
 * @param pr.body the pull request's body, or `null`
 * @param given the reader, the flag and the repository
 * @param given.run reads the API's output, for tests
 * @param given.enabled whether the tests-first flag is on; off by default is read from the project declaration
 * @param given.repo the PR's own repository; each closed row is read in the repository it is in
 * @returns the facts for PR `number`, or `undefined` when there is nothing to ask (flag off, no closed row names a test), never `[]` for that, or an Unreadable when a read failed, which is inconclusive and never "the tests are where they were"
 */
export function lookupTestsFirstFacts(
  pr: TestsFirstPull, { run, enabled = readTestsFirstFlag(), repo: repository = REPO }: TestsFirstOptions = {},
): TestsFirstFacts | Unreadable | undefined {
  if (!enabled) return undefined;
  const rows = closedRowsOf(pr.body ?? "", repository);
  if (rows.length === 0) return undefined;
  const read = lookup(() => testsFirstReadsOf({
    repo: repository, number: pr.number, head: pr.head, author: pr.author, rows, pathsOf: (rowBody) => testsFirstOf(rowBody).paths,
    isApproval: (reviewBody) => TESTS_FIRST_APPROVAL.test(reviewBody),
  }, run));
  return factOf(read, TESTS_FIRST_UNREAD);
}

/**
 * The rows a PR body closes by its `Closes` line, each with the repository it is in.
 * @param prBody the pull request's body
 * @param repository the repository a bare `#n` is in
 */
export function closedRowsOf(prBody: string, repository: string = REPO): ClosedRowRef[] {
  const seen = new Map<string, ClosedRowRef>();
  for (const [, list] of prBody.matchAll(CLOSING_REFERENCES)) {
    for (const [, named = repository, number] of list.matchAll(/([\w.-]+\/[\w.-]+)?#(\d+)/g)) {
      seen.set(`${named}#${number}`, { number: Number(number), repo: named });
    }
  }
  return seen.values().toArray();
}

/**
 * The flag as the declaration under `settings` says it. A root with no declaration is a project that never declared it: OFF.
 * @param settings the project's settings root
 */
export function readTestsFirstFlag(settings: string = HOME_SETTINGS): boolean {
  const declarationPath = join(projectRootOrRefuse(settings, "the tests-first flag (rows.testsFirst in .agent-org/project.json)"), PROJECT_DECLARATION_PATH);
  try {
    return testsFirstFlagOf(readFileSync(declarationPath, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

/**
 * `rows.testsFirst` of a project declaration's TEXT: on only when exactly `true`, so absent, unreadable and mistyped are all OFF. Text that is not JSON is OFF here, and the declaration reader refuses it where it matters.
 * @param declarationText the project declaration's text
 */
export function testsFirstFlagOf(declarationText: string): boolean {
  try {
    return JSON.parse(declarationText)?.rows?.testsFirst === true;
  } catch (error) {
    void error;
    return false;
  }
}

/**
 * What a row's body says about `Tests-first:`. `marked` is whether it says it at all, and `paths` the test files it names, `[]` for a mark that names none. An unmarked row is exempt by saying nothing, as decomposition, investigation and fleet rows are.
 * @param body the row's body
 */
export function testsFirstOf(body: string): TestsFirstReading {
  const value = testsFirstValue(body);
  if (value === null) return { marked: false, paths: [] };
  const paths = value.split(/[\s,;]+/).map(testFilePath).filter((path): path is string => path !== null);
  return { marked: true, paths: [...new Set(paths)] };
}

function testFilePath(token: string): string | null {
  const bare = token.replaceAll(/^[-*>\s`'"(]+|[`'",;.)]+$/g, "").replace(/^[a-z0-9][\w-]*:(?=[^/])/i, "");
  if (!PATH_SHAPE.test(bare)) return null;
  const base = bare.slice(bare.lastIndexOf("/") + 1);
  return TEST_NAMED.test(base) || TEST_DIRECTORY.test(bare) ? bare : null;
}

function testsFirstValue(body: string): string | null {
  const lines = body.split(/\r\n|\r|\n/);
  for (const [index, line] of lines.entries()) {
    const found = TESTS_FIRST_HEADING.exec(line) ?? TESTS_FIRST_INLINE.exec(line);
    if (found) return (found[1] ?? "").trim() || textBeforeNextHeading(lines.slice(index + 1));
  }
  return null;
}

/** `lines` up to the first markdown heading, joined. PURE. */
function textBeforeNextHeading(lines: readonly string[]): string {
  const heading = lines.findIndex((line) => MARKDOWN_HEADING.test(line));
  return lines.slice(0, heading === -1 ? lines.length : heading).join("\n");
}

/**
 * It never asks about this run's own sibling checks, which would read STILL_RUNNING on every push and block every merge. A hold is enforced here because auto-merge consults no label, so a hold placed on an armed PR used to stop nothing.
 * @param given the pull request and the facts read for the verdict
 * @param given.pr the pull request
 * @param given.branchTip the branch's real tip, or `null` when it could not be read
 * @param given.prLabels the PR's labels, `undefined` when the caller did not ask, or an Unreadable when they could not be read
 * @param given.approvals the approval facts, `undefined` when the caller did not ask, or an Unreadable when they could not be read
 * @param given.testsFirst the tests-first facts, `undefined` when there is nothing to ask, or an Unreadable when they could not be read
 */
export function mergeSafetyVerdict({ pr, branchTip, prLabels = [], approvals, testsFirst }: VerdictFacts): GuardVerdict {
  if (branchTip === null) return unreadTipVerdict(pr);
  if (isUnreadable(prLabels)) return unreadLabelsVerdict(pr);
  const holders = heldSessionsOf(pr, prLabels);
  if (holders.length > 0) return heldVerdict(pr, holders);
  if (isUnreadable(approvals)) return unreadApprovalsVerdict(pr);
  if (isUnreadable(testsFirst)) return unreadTestsFirstVerdict(pr);
  const reasons = movedOnReasons(pr, branchTip, { approvals, testsFirst });
  return { code: reasons.length > 0 ? EXIT.REFUSED : EXIT.READY, reasons };
}

function movedOnReasons(pr: VerdictPr, branchTip: string, { approvals, testsFirst }: MovedOnFacts): string[] {
  return [...headTipMismatchReason(pr, branchTip),
    ...(approvals === undefined || pr.state === "closed" ? [] : approvalHeadReasons(pr.headRefOid, approvals)),
    ...(testsFirst === undefined || pr.state === "closed" ? [] : testsFirstEditReasons(pr.number ?? "?", testsFirst))];
}

/**
 * Unreadable refuses and says so in its own words, because different facts need different actions, and one shared sentence teaches a reader to ignore it.
 * @param pr the pull request the verdict is about
 */
function unreadTipVerdict(pr: VerdictPr): GuardVerdict {
  return { code: EXIT.CANNOT_ASK, reasons: [
    `CANNOT SAY whether #${pr.headRefOid.slice(0, 10)} is safe to auto-arm: could not read the branch's `
    + "real tip (`git ls-remote`, #294).\n  This is INCONCLUSIVE, not clear.",
  ] };
}

/**
 * The verdict for a PR whose labels could not be read.
 * @param pr the pull request the verdict is about
 */
function unreadLabelsVerdict(pr: VerdictPr): GuardVerdict {
  return { code: EXIT.CANNOT_ASK, reasons: [
    `CANNOT SAY whether #${pr.number ?? "?"} is held: its labels could not be read.\n`
    + "  This is INCONCLUSIVE, not unheld. Nobody looked, and a merge that happens when nothing looked "
    + "is what this tool exists to prevent.",
  ] };
}

/**
 * Only while the PR is open, because `labeled` and `unlabeled` also fire after a merge, and a merged PR still carrying its hold would go permanently red on its own head. A closed PR cannot merge, so refusing it protects nothing.
 * @param pr the pull request the verdict is about
 * @param prLabels the PR's labels, already known to have been read
 */
function heldSessionsOf(pr: VerdictPr, prLabels: string[]): string[] {
  return pr.state === "closed"
    ? []
    : holdersOf(prLabels).map((label) => label.slice(HOLD_PREFIX.length));
}

/**
 * The verdict for a PR a hold labels: a hold is a decision somebody made by hand, and only releasing it puts auto-merge back.
 * @param pr the pull request the verdict is about
 * @param holders the sessions holding the PR, named by the verdict
 */
function heldVerdict(pr: VerdictPr, holders: string[]): GuardVerdict {
  return { code: EXIT.REFUSED, reasons: [
    `#${pr.number ?? "?"} IS HELD by ${holders.join(", ")}, so it must not merge.\n`
    + "  A hold is a decision somebody made by hand; releasing it is `pnpm run pr:release <n> "
    + `--session=<name>\`, which puts auto-merge back.\n  The label is \`${HOLD_PREFIX}<session>\`; a `
    + `\`${SESSION_PREFIX}<name>\` label is OWNERSHIP and is deliberately not read here.`,
  ] };
}

/**
 * The verdict for approvals that were asked for and could not be read: an Unreadable is "asked and could not read", never "covered", and `undefined` is "the caller did not ask".
 * @param pr the pull request the verdict is about
 */
function unreadApprovalsVerdict(pr: VerdictPr): GuardVerdict {
  return { code: EXIT.CANNOT_ASK, reasons: [
    `CANNOT SAY whether an approval covers #${pr.number ?? "?"}'s head: its reviews or commits could not be read.\n`
    + "  This is INCONCLUSIVE, not covered.",
  ] };
}

/**
 * The verdict for tests-first facts that were asked for and could not be read: `undefined` is nothing to ask, and an Unreadable is asked and could not be read.
 * @param pr the pull request the verdict is about
 */
function unreadTestsFirstVerdict(pr: VerdictPr): GuardVerdict {
  return { code: EXIT.CANNOT_ASK, reasons: [
    `CANNOT SAY whether #${pr.number ?? "?"} leaves its rows' named tests alone: the rows, the first commit or the reviews could not be read.\n`
    + "  This is INCONCLUSIVE, not clear.",
  ] };
}

/**
 * An approval by a reviewer who read the head silences both, since a reviewer approves the change itself. The tests are the row's acceptance, and a worker that may edit its own oracle has none.
 * @param number the pull request's number, for the message
 * @param facts the tests-first facts: the rows' named tests, the first commit's files, the files changed since, and the approvals
 * @returns the reasons a PR moves the tests its rows name, or none
 */
export function testsFirstEditReasons(number: number | string, facts: TestsFirstFacts): string[] {
  if (facts.approvedBy.length > 0) return [];
  const absent = facts.paths.filter((path) => !facts.firstCommitFiles.includes(path));
  const moved = facts.paths.filter((path) => !absent.includes(path) && facts.changedSinceFirst.includes(path));
  const way = "A reviewer who agrees posts an approving review whose body carries the line `Tests-first: change approved`.";
  return [
    ...(absent.length > 0 ? [`TESTS-FIRST: the FIRST commit of #${number} does not carry ${absent.join(", ")}.\n`
      + "  The row named these tests so the worker starts from them, failing; they land in the first commit, unchanged.\n  " + way] : []),
    ...(moved.length > 0 ? [`TESTS-FIRST: #${number} changes ${moved.join(", ")} after its first commit.\n`
      + "  The row's tests are its acceptance, and the worker may not move them.\n  " + way] : []),
  ];
}
