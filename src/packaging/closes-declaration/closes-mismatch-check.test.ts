/**
 * #549: a PR body can declare `Closes: none` and still close two issues, and nothing compared what the
 * author DECLARED against what GitHub RESOLVED. Measured live, same day: #545 declared `none` and closed
 * #492 and #494 anyway; #537 declared `none` and closed #494. Both cost a hand-reopen -- #492 twice.
 *
 * These fixtures are the ones the issue itself names, driving `closesMismatchReport` directly with an
 * INJECTED `resolved` array rather than a live `closingIssuesReferences` query -- the same "inject the
 * fact, never fetch it" shape every other `merge-guard/*-rule.test.ts` file already uses.
 * Every `gh` the CLI tests start is answered here, so nothing here reaches GitHub.
 * Reaching lookups.ts's gh through closes-mismatch-check.ts's import is not what is tested.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { closesMismatchReport } from "../../closes-mismatch/mismatch-report.ts";
import { mismatchVerdict, recentClosesSiblings,refusal, REPO_WIDE_WARNING } from "../../closes-mismatch/mismatch-verdict.ts";
import type { RefusedMismatch } from "../../closes-mismatch-check.types.ts";
import { main } from "../../closes-mismatch-check/closes-mismatch-check-program.ts";
import { asProgram,inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { CLOSES, LONE, openPr,sibling, THREE_DEAD } from "./closes-mismatch-check.test.support.ts";
import type { GhAnswers,KeepsExitOneCase, KeepsExitOneRow } from "./closes-mismatch-check.test.types.ts";

const OPEN_REFUSAL = closesMismatchReport(CLOSES([2810]), [], { body: "Closes #2810" }) as RefusedMismatch;

const LONE_WORDS = [
  "CLOSES MISMATCH: REFUSED -- what you declared and what GitHub will actually close disagree:",
  "  you declared #2810, but GitHub will NOT close it -- the declaration did not produce a real closing "
    + 'reference (confirm #2810 exists in this repo, and that the line reads exactly "Closes #2810")',
];

test("#2810 a refusal keeps today's message byte for byte, exit 1", () => {
  assert.equal(OPEN_REFUSAL.ok, false);
  const { lines, exit } = refusal(OPEN_REFUSAL);
  assert.equal(exit, 1);
  assert.deepEqual(lines, LONE_WORDS);
});

test("#2822 DONE-WHEN 1: the repo-wide case PASSES (exit 0) with a WARNING that names the closer", () => {
  const { exit, lines } = mismatchVerdict(OPEN_REFUSAL, LONE, THREE_DEAD);
  assert.equal(exit, 0);
  assert.deepEqual(lines, [...REPO_WIDE_WARNING]);
  assert.match(lines[0], /^CLOSES MISMATCH: WARNING/);
  assert.match(lines.join("\n"), /repo-wide and not this body/);
  assert.match(lines.join("\n"), /post-merge closer .* close the declared rows FROM THE BODY'S DECLARATION/);
});

function assertKeepsExitOne({ name, report, underTest, siblings }: KeepsExitOneCase): void {
  const verdict = mismatchVerdict(report, underTest, siblings);
  assert.equal(verdict.exit, 1, name);
  assert.deepEqual(verdict.lines, refusal(report).lines, name);
}

test("#2822 DONE-WHEN 2 POSITIVE CONTROLS: every other mismatch keeps exit 1 and today's words, byte for byte", () => {
  const partial = closesMismatchReport(CLOSES([2810, 2811]), [2810], { body: "Closes #2810, #2811" }) as RefusedMismatch;
  const accidental = closesMismatchReport(CLOSES([2810]), [55], { body: "Closes #2810\nCloses #55" }) as RefusedMismatch;
  const cases: KeepsExitOneRow[] = [
    ["a lone mismatch (one sibling resolved a number)", OPEN_REFUSAL, LONE, [sibling(1), sibling(2, [77]), sibling(3)]],
    ["fewer than 3 siblings", OPEN_REFUSAL, LONE, [sibling(1), sibling(2)]],
    ["no siblings at all", OPEN_REFUSAL, LONE, []],
    ["an unreadable sibling lookup (null)", OPEN_REFUSAL, LONE, null],
    ["a partial resolution, even with 3 dead siblings", partial, { declared: [2810, 2811], resolved: [2810] }, THREE_DEAD],
    ["an ACCIDENTAL closure, even with 3 dead siblings", accidental, { declared: [2810], resolved: [55] }, THREE_DEAD],
  ];
  for (const [name, report, underTest, siblings] of cases) assertKeepsExitOne({ name, report, underTest, siblings });
  assert.match(refusal(accidental).lines.join("\n"), /GitHub will close #55 anyway/);
  assert.doesNotMatch(refusal(partial).lines.join("\n"), /WARNING|repo-wide/);
});

/**
 * The tool is resolved from this file, since it sits at packages/agent-org/ in the project and at the root of its own checkout.
 */

/**
 * The check runs in an empty scratch directory: it reads the pull request's added .acceptance/ files relative to its working directory, and from the tool's own directory a merge-commit HEAD names files that directory does not hold.
 * siblingQuery is null when the check never asked, since the sibling query runs only when this PR's own facts already fit.
 * @param ghAnswers what the fake gh answers, for the PR under test and for its siblings
 * @param ghAnswers.own the issue numbers the PR under test closes, as GitHub resolves them
 * @param ghAnswers.open the open pull requests the siblings are read from, or `fail`
 * @param body the PR body the check reads
 */
async function runCheck(ghAnswers: GhAnswers, body = "Closes #2810") {
  const open = ghAnswers.open === "fail" ? null : { data: { repository: { pullRequests: { nodes: ghAnswers.open } } } };
  const own = { data: { repository: { pullRequest: { closingIssuesReferences: {
    nodes: ghAnswers.own.map((number) => ({ number, title: "t", labels: { nodes: [] } })) } } } } };
  let siblingQuery: string | null = null;
  const gh: StandIn = ({ file, args }) => {
    if (file === "git") return { status: 128, stderr: "fatal: not a git repository\n" };
    if (file !== "gh") return undefined;
    if (!args.join(" ").includes("pullRequests")) return { stdout: JSON.stringify(own) };
    siblingQuery = args.join(" ");
    return ghAnswers.open === "fail" ? { status: 1 } : { stdout: JSON.stringify(open) };
  };
  const entry = new URL("../../closes-mismatch-check.ts", import.meta.url);
  const result = await answeringPrograms(gh, () => inProcess(asProgram(entry, ["2810"], () => main()), { PR_BODY: body }, temporaryDirectory("closes-check-")));
  return { status: result.status, out: result.stdout, siblingQuery: siblingQuery as string | null };
}

const deadNode = (number: number) => ({ number, body: `Closes #${number}`, closingIssuesReferences: { nodes: [] } });

test("#2822 CLI: the repo-wide condition prints the WARNING and exits 0", async () => {
  const { status, out } = await runCheck({ own: [], open: [deadNode(2810), deadNode(2809), deadNode(2808), deadNode(2807)] });
  assert.equal(status, 0);
  assert.match(out, /^CLOSES MISMATCH: WARNING/);
  assert.match(out, /repo-wide and not this body/);
  assert.doesNotMatch(out, /REFUSED/);
});

test("#2810 CLI: a lone mismatch (a sibling resolved) keeps today's words and exit 1", async () => {
  const live = { number: 2808, body: "Closes #5", closingIssuesReferences: { nodes: [{ number: 5 }] } };
  const { status, out } = await runCheck({ own: [], open: [deadNode(2809), live, deadNode(2807), deadNode(2806)] });
  assert.equal(status, 1);
  assert.match(out, /will NOT close it/);
  assert.doesNotMatch(out, /repo-wide/);
});

test("#2810 CLI: a sibling lookup that could not ask is a lone mismatch, exit 1", async () => {
  const { status, out } = await runCheck({ own: [], open: "fail" });
  assert.equal(status, 1);
  assert.match(out, /will NOT close it/);
});

test("#2822 CLI: an ACCIDENTAL closure is refused while the condition is repo-wide (siblings all dead)", async () => {
  const { status, out } = await runCheck({ own: [55], open: [deadNode(2809), deadNode(2808), deadNode(2807)] });
  assert.equal(status, 1);
  assert.match(out, /GitHub will close #55 anyway/);
  assert.doesNotMatch(out, /WARNING/);
});

test("#2822 CLI: a PARTIAL resolution is refused while the condition is repo-wide", async () => {
  const { status, out } = await runCheck({ own: [2810], open: [deadNode(2809), deadNode(2808), deadNode(2807)] },
    "Closes #2810\nCloses #2811");
  assert.equal(status, 1);
  assert.match(out, /you declared #2811, but GitHub will NOT close it/);
});

const STUCK_WINDOW = (mergedResolved: number[]) => [
  openPr(2829, "Closes #2827"), openPr(2828, "Closes #2823"), openPr(2826, "Closes #2783"),
  openPr(2821, "Closes #2782", mergedResolved), openPr(2805, "Closes #2790", [2790]),
];

const STUCK_UNDER_TEST = { declared: [2783], resolved: [] as number[] };

const STUCK_REPORT = closesMismatchReport(CLOSES([2783]), [], { body: "Closes #2783" }) as RefusedMismatch;

test("#2830 DONE-WHEN 2: an older open resolving PR, two open dead siblings and a MERGED dead one is repo-wide", () => {
  const siblings = recentClosesSiblings(STUCK_WINDOW([]), 2826);
  assert.deepEqual(siblings, [sibling(2829), sibling(2828), sibling(2821)], "the resolving #2805 is 4th, outside the window");
  const verdict = mismatchVerdict(STUCK_REPORT, STUCK_UNDER_TEST, siblings);
  assert.equal(verdict.exit, 0);
  assert.deepEqual(verdict.lines, [...REPO_WIDE_WARNING]);
});

test("#2830 DONE-WHEN 2 POSITIVE CONTROL: the same list with the MERGED sibling resolving a number is refused byte for byte", () => {
  const siblings = recentClosesSiblings(STUCK_WINDOW([2782]), 2826);
  assert.deepEqual(siblings, [sibling(2829), sibling(2828), sibling(2821, [2782])]);
  const verdict = mismatchVerdict(STUCK_REPORT, STUCK_UNDER_TEST, siblings);
  assert.equal(verdict.exit, 1);
  assert.deepEqual(verdict.lines, refusal(STUCK_REPORT).lines);
});

test("#2830 CLI: the sibling query asks for OPEN and MERGED PRs, newest first by creation", async () => {
  const merged = deadNode(2809);
  const stale = { number: 2805, body: "Closes #2790", closingIssuesReferences: { nodes: [{ number: 2790 }] } };
  const { status, out, siblingQuery } = await runCheck({ own: [], open: [deadNode(2812), deadNode(2811), merged, stale] });
  assert.ok(siblingQuery, "the sibling query was asked");
  assert.match(siblingQuery, /pullRequests\(states:\[OPEN,MERGED\],first:\$count,orderBy:\{field:CREATED_AT,direction:DESC\}\)/);
  assert.equal(status, 0);
  assert.match(out, /^CLOSES MISMATCH: WARNING/);
});

test("#2830 CLI POSITIVE CONTROL: the merged sibling resolving a number is a lone mismatch, exit 1", async () => {
  const mergedLive = { number: 2809, body: "Closes #2809", closingIssuesReferences: { nodes: [{ number: 2809 }] } };
  const { status, out } = await runCheck({ own: [], open: [deadNode(2812), deadNode(2811), mergedLive, deadNode(2805)] });
  assert.equal(status, 1);
  assert.match(out, /will NOT close it/);
  assert.doesNotMatch(out, /repo-wide/);
});
