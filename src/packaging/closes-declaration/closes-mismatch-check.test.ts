// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: lookupClosingIssues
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
import { test } from "node:test";
import { closesMismatchReport, findClosingPhrase, isRepositoryWideResolutionFault, recentClosesSiblings, refusal, mismatchVerdict, REPO_WIDE_WARNING, main } from "../../closes-mismatch-check-program.ts";
import type { ClosesDeclaration } from "../../acceptance-commands/command-classes-and-declarations.ts";
import type { RefusedMismatch } from "../../closes-mismatch-check.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { answeringPrograms } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import type { GhAnswers, KeepsExitOneCase, KeepsExitOneRow } from "./closes-mismatch-check.test.types.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import assert from "node:assert/strict";

const NONE: ClosesDeclaration = { kind: "none", reason: "docs-only change" };
const CLOSES = (numbers: number[]): ClosesDeclaration => ({ kind: "closes", numbers });


test("findClosingPhrase: finds a real `closes #N` line, case-insensitively, and names the line number", () => {
  const body = "Some prose.\n\nThe wiring PR (#530) closes #494 once it lands.\n\nMore prose.";
  const found = findClosingPhrase(body, 494);
  assert.ok(found);
  assert.equal(found?.line, 3);
  assert.match(found?.text ?? "", /closes #494/);
});

test("findClosingPhrase: the exact #545/#537 shape -- a closing verb mid-sentence, not at line start", () => {
  const body = "A closed row whose acceptance now says it closes #492, which needs a look.";
  const found = findClosingPhrase(body, 492);
  assert.ok(found, "the exact incident shape must be locatable");
});

test("findClosingPhrase: null when the number never appears with a closing keyword", () => {
  const body = "This PR references #487 in passing, with no closing verb nearby.";
  assert.equal(findClosingPhrase(body, 487), null);
});

test("findClosingPhrase: a bare mention with no closing keyword at all is not found", () => {
  const body = "See #510 for background.";
  assert.equal(findClosingPhrase(body, 510), null);
});


function assertReasonsNameBothNumbers(reasons: string[]): void {
  assert.equal(reasons.length, 2);
  assert.ok(reasons.some((r) => r.includes("#492")));
  assert.ok(reasons.some((r) => r.includes("#494")));
  assert.ok(reasons.some((r) => /line \d+/.test(r)),
    "at least one reason must point at the actual line, not just the number");
}

test("#549 FIXTURE 1: declared none + resolved [492,494] -> REFUSED, naming both", () => {
  const body = "Closes: none — cleanup only.\n\nThe wiring PR (#530) closes #494.\n"
    + "A closed row whose acceptance now says it closes #492.";
  const report = closesMismatchReport(NONE, [492, 494], { body: body });
  assert.equal(report.ok, false);
  if (report.ok === false) assertReasonsNameBothNumbers(report.reasons);
});

function assertSoleReasonNamesUnresolvable(reasons: string[]): void {
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /#487/);
  assert.match(reasons[0], /will NOT close it/);
}

test("#549 FIXTURE 2: declared [487] + resolved [] -> REFUSED, naming 487 as declared-but-unresolvable", () => {
  const report = closesMismatchReport(CLOSES([487]), [], { body: "Closes #487\n\nSome description." });
  assert.equal(report.ok, false);
  if (report.ok === false) assertSoleReasonNamesUnresolvable(report.reasons);
});

test("#549 FIXTURE 3: declared [510,497] + resolved [510,497] -> allowed", () => {
  const report = closesMismatchReport(CLOSES([510, 497]), [510, 497], { body: "Closes #510, #497" });
  assert.deepEqual(report, { ok: true });
});

test("#549 FIXTURE 4: declared none + resolved [] -> allowed", () => {
  const report = closesMismatchReport(NONE, [], { body: "Closes: none — docs only." });
  assert.deepEqual(report, { ok: true });
});


test("resolved order is irrelevant -- this is a SET comparison, not a sequence one", () => {
  const report = closesMismatchReport(CLOSES([497, 510]), [510, 497], { body: "Closes #497, #510" });
  assert.deepEqual(report, { ok: true });
});

test("resolved: null (the lookup failed) is CANNOT ASK, never treated as a clean/empty match", () => {
  const report = closesMismatchReport(NONE, null, { body: "Closes: none — reason" });
  assert.equal(report.ok, null);
  if (report.ok === null) {
    assert.match(report.reason, /closingIssuesReferences/);
  }
});


test("a MISSING declaration is treated as declaring nothing, for this comparison only", () => {
  const report = closesMismatchReport({ kind: "missing" }, [], { body: "no closes line at all" });
  assert.deepEqual(report, { ok: true });
});

test("a MISSING declaration with a real resolved closure is still reported, same as `none`", () => {
  const report = closesMismatchReport({ kind: "missing" }, [494], { body: "the wiring PR closes #494" });
  assert.equal(report.ok, false);
});

test("a MALFORMED declaration is treated as declaring nothing, for this comparison only", () => {
  const report = closesMismatchReport({ kind: "malformed", detail: "no #<number>" }, [], { body: "Closes: something" });
  assert.deepEqual(report, { ok: true });
});


test("#549 MUTATION TARGET: an accidental closure with NO declared numbers at all is still caught -- not "
  + "only when some numbers were declared", () => {
  const report = closesMismatchReport(CLOSES([]), [999], { body: "no closing phrase written deliberately" });
  assert.equal(report.ok, false);
});

test("#549 MUTATION TARGET: extra undeclared closures alongside correctly-declared ones are still named", () => {
  const report = closesMismatchReport(CLOSES([510]), [510, 999], { body: "Closes #510" });
  assert.equal(report.ok, false);
  if (report.ok !== false) {
    return;
  }

  assert.equal(report.reasons.length, 1);
  assert.match(report.reasons[0], /#999/);
});


test("#549 MUTATION TARGET: a genuinely clean PR (declared matches resolved, several numbers, any order) "
  + "is never refused -- this is the failure mode that stops the pipeline, not just one row", () => {
  const clean = [
    [CLOSES([510, 497]), [510, 497]],
    [CLOSES([497, 510]), [510, 497]],
    [NONE, []],
    [CLOSES([1]), [1]],
  ] as const;
  for (const [declaration, resolved] of clean) {
    const report = closesMismatchReport(declaration, [...resolved], { body: "irrelevant body for this check" });
    assert.deepEqual(report, { ok: true },
      `expected a clean match to be allowed: declared ${JSON.stringify(declaration)}, resolved ${JSON.stringify(resolved)}`);
  }
});


const sibling = (number: number, resolved: number[] = []) => ({ number, resolved });
const THREE_DEAD = [sibling(1), sibling(2), sibling(3)];
const LONE = { declared: [2810], resolved: [] as number[] };
const openPr = (number: number, body: string, resolved: number[] = []) => ({ number, body, resolved });

test("#2810 decider: declares, resolves none, and all 3 siblings resolve none -> repo-wide", () => {
  assert.equal(isRepositoryWideResolutionFault(LONE, THREE_DEAD), true);
});

test("#2810 decider POSITIVE CONTROLS: every other input is a lone mismatch", () => {
  const cases: [string, Parameters<typeof isRepositoryWideResolutionFault>][] = [
    ["one sibling resolves a number", [LONE, [sibling(1), sibling(2, [77]), sibling(3)]]],
    ["fewer than 3 siblings declare a Closes", [LONE, [sibling(1), sibling(2)]]],
    ["no siblings at all", [LONE, []]],
    ["the sibling lookup could not ask (null)", [LONE, null]],
    ["the PR under test has an accidental closure", [{ declared: [2810], resolved: [55] }, THREE_DEAD]],
    ["the PR under test resolved its own declaration", [{ declared: [2810], resolved: [2810] }, THREE_DEAD]],
    ["the PR under test declares no number", [{ declared: [], resolved: [] }, THREE_DEAD]],
  ];
  for (const [name, arguments_] of cases) assert.equal(isRepositoryWideResolutionFault(...arguments_), false, name);
});

test("#2810 siblings: the 3 newest OTHER open PRs declaring a non-empty Closes, drafts included", () => {
  const prs = [
    openPr(10, "Closes #1"), openPr(9, "Closes: none — docs only"), openPr(8, "no declaration"),
    openPr(7, "Closes #2, #3", [2]), openPr(6, "Closes #4"), openPr(5, "Closes #5"),
  ];
  assert.deepEqual(recentClosesSiblings(prs, 10), [sibling(7, [2]), sibling(6), sibling(5)]);
  assert.equal(recentClosesSiblings(null, 10), null, "could not ask stays null, never []");
});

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
  // eslint-disable-next-line unicorn/prefer-default-parameters -- siblingQuery is null, not missing, when the check never asked, and a destructuring default takes only a missing value
  const { status, out, siblingQuery } = await runCheck({ own: [], open: [deadNode(2812), deadNode(2811), merged, stale] });
  assert.match(siblingQuery ?? "", /pullRequests\(states:\[OPEN,MERGED\],first:\$count,orderBy:\{field:CREATED_AT,direction:DESC\}\)/);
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
