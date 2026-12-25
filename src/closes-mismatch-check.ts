#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: refuse when a PR's declared Closes line disagrees with what GitHub will actually close
/**
 * #549: A BODY CAN DECLARE `Closes: none` AND STILL CLOSE TWO ISSUES, AND NOTHING COMPARES THE TWO.
 * Measured live, both merged the same day: #545 declared `Closes: none — <reason>` and GitHub closed
 * #492 and #494 anyway; #537 declared the identical `none` shape and closed #494. Both had to be reopened
 * by hand -- #492 twice.
 *
 * THE CAUSE IS PROSE, AND KNOWING THE RULE IS NOT PROTECTION. Both bodies said, mid-sentence, "the wiring
 * PR (#530) closes #494" and "whose acceptance now says it closes #492" -- an author explaining WHERE a
 * closure belonged, in a form GitHub's own keyword scan (`close(s/d)`, `fix(es/ed)`, `resolve(s/d)`
 * immediately followed by `#N`) acts on regardless of intent. The SECOND instance was written by the
 * person who had filed the warning about the FIRST two hours earlier -- so "authors will remember" is
 * refuted by measurement, not argument. This is the sixth instance of the same shape this repo hit in one
 * day (a summary line under `Acceptance:`, #446; a heading's trailing text, #506; a markdown checklist,
 * #530; a `uses:` line in a YAML comment, #539) and the first two this repo's own parsers cannot fix,
 * because they are GitHub's.
 *
 * SO THE CHECK COMPARES TWO FACTS THIS PIPELINE ALREADY HOLDS, rather than trusting either side alone:
 * what the author DECLARED (`extractClosesDeclaration`, B7's own gate, already run on every PR) against
 * what GitHub RESOLVED (`lookupClosingIssues`, the same `closingIssuesReferences` query
 * `close-rows-for-merged-pr.ts` already relies on). Neither is new work.
 *
 * TWO DIRECTIONS, TWO DIFFERENT FAULTS: a number GitHub resolves that the body never declared is an
 * ACCIDENTAL CLOSURE (today's two incidents); a number the body declares that GitHub never resolves is
 * the `Closes A1c (#487)` shape from the same morning -- a well-intentioned declaration that was
 * unparseable by GitHub's own keyword matcher, so the row silently stayed open. Both cost a hand-fix;
 * both are reported here, named, never collapsed into a bare "mismatch".
 *
 * NOT THE `acceptance` JOB -- it has no `GH_TOKEN` by design (see that job's own header: it runs an
 * arbitrary PR body's own commands, so it is given no credentials at all). This runs in `mergeSafety`
 * instead, which already carries `merge-guard`'s lookups, already has `GH_TOKEN`, and is inside the
 * required `gate` context -- a NEW step there, not folded into `mergeSafetyVerdict`'s own composition:
 * that function is deliberately scoped to head-vs-tip ONLY (see its own header) because its sibling
 * rules -- ancestry, closing-claim -- were measured refusing the NORMAL case when asked unconditionally
 * in CI. This check has the opposite property (silent on every well-formed PR, which is nearly all of
 * them), so it does not share that hazard and does not belong inside that narrowly-scoped function.
 *
 * SKIPPED, NOT REFUSED, WHEN THE DECLARATION ITSELF IS MISSING/MALFORMED -- `closesDeclarationReport`
 * (the `acceptance` job's own gate) already refuses those; re-litigating them here would be a second,
 * independently-drifting opinion about the same fact rather than a new one.
 *
 * A THIRD DIRECTION (#4770, chairman 2026-10-10: "tickets should be one deliverable"): `Closes: none` on the PR that IS a claimed row's
 * deliverable. Neither of the two above sees it -- a `none` that closes nothing agrees with what GitHub resolved -- and it is the loophole
 * that kept five of 29 rows open after their own PR merged (#4148, #4741, #4451, #4449, #4203 of the tracker). The fact compared is DATA: the PR's
 * head ref against the `Claimed-branch:` of every open claimed row's claim record, never the row's number against the PR's. A PR on no
 * row's branch (a dependency bump, a docs-only change) is unaffected. See `claimedBranchReport`.
 *
 * IN ANY TRACKER (agent-org#744, chairman 2026-10-10: "why are there so many workers hanging about in herdr?" -- fifteen panes, none working,
 * each holding a row whose pull request had merged as `Closes: none`). The rows were read from `REPO`'s tracker alone, so a claimed row of
 * another declared tracker (the machinery rows of `a11ign/agent-org`) was never matched. The rows are now those of EVERY declared tracker, and
 * a tracker that cannot be read is "could not tell" for the absence of a match and never "no claim"; a match in a readable one still refuses.
 * `pr-open.ts` asks the same question before it sends, so the author is told at the command and not after the merge.
 *
 * A FOURTH DIRECTION (agent-org#873, class `closed-on-merge-not-outcome`; a11ign/a11ign#4953): A PR THAT SAYS A CONSUMER'S FILE MUST CARRY A VALUE
 * CANNOT CLOSE A ROW WHILE IT DOES NOT. agent-org#782 added `routing.question`, wrote "not in this change" for a11ign's declaration in its acceptance
 * file, closed a11ign/a11ign#4904 on merge, and a11ign routed by `traits` for seven hours. The refusal reads the STRUCTURED line
 * `Consumer-declaration: <owner/repo>:<path> <key>=<value>` (`consumer-declaration.ts`, the one grammar) and never that prose. See `consumerDeclarationReport`.
 * KNOWN UNCOVERED: an author who adds an option and writes no such line is not seen; that is the detector's, by another route.
 *
 * A PR ABOUT "TEXT THAT PARSES AS AN INSTRUCTION" CANNOT DESCRIBE ITSELF WITHOUT BECOMING AN INSTANCE --
 * expect this, do not read it as having broken something. The PR that built this check tripped its own
 * two example patterns while drafting the body that explains them: `Closes: none` inside a sentence
 * describing the bug matched `extractClosesDeclaration`'s own whole-body regex, and backticked
 * `closes #494`/`closes #492` examples matched its list pattern too -- neither this file's own scan nor
 * `acceptance-commands.ts`'s parser is line-anchored or fence-aware, so quoting the trigger phrase
 * anywhere in prose (even inside backticks) can still fire it. The same shape hit #508's own body when
 * hard-wrapping put `Acceptance:` at a line start inside a paragraph explaining #506. Break the adjacency
 * when writing about this mechanism -- a word between the keyword and the `#number` is enough (`closes`
 * issue `#494`, not `closes #494`) -- and verify with `extractClosesDeclaration`/`extractAcceptanceSection`
 * directly before pushing, the way #522 and this PR both did, rather than trusting that quoting looks safe.
 */
import { pathToFileURL } from "node:url";
import { realpathSync } from "node:fs";
import { extractClosesDeclaration, closesReferences, acceptanceSourceOfThisPullRequest, pullRequestAuthorFromEnvironment as prAuthorFromEnvironment } from "./acceptance-commands/acceptance-report-and-closure.ts";
import type { ClosesDeclaration } from "./acceptance-commands/command-classes-and-declarations.ts";
import { sourceLine } from "./specs/acceptance-file.ts";
import { REPO } from "./project/project-identity.ts";
import { lookupClosingIssues, lookupRecentClosesPrs } from "./merge-guard/lookups.ts";
import { refuseUnknownFlags } from "./lib/cli-flags.ts";
import { claimRecordOf } from "./claims/claim-record.ts";
import { consumerDeclarationStep, lookupConsumerFile } from "./closes-mismatch/consumer-declaration-check.ts";
import { lookupClaimedRowsOfTrackers, lookupPrHead, trackerReposFor } from "./closes-mismatch/claimed-branch-reads.ts";
import type { ClaimedBranchOptions, ClaimedBranchReport, ClaimedBranchPr, ClosesFacts, ClosesSibling, ClosesVerdict, ClosesVerdictOptions, CannotRuleOutInput, ClosingPhrase, DeclaredKey, EarlierDirections, EarlierDirectionsInput, HeadClaimInput, HolderRefusalInput, MismatchOfInput, MismatchReport, MismatchReportOptions, RecentClosesPr, RefusalVerdict, RefusedMismatch, ReasonsOfMismatchInput, ResolvedIssue, RowKey, SkippedVerdict, UnderTest, VerdictResult, AccidentalReasonInput } from "./closes-mismatch-check.types.ts";
import type { ClaimedBranchReads, ClaimedRow, PrHead } from "./closes-mismatch/claimed-branch-reads.types.ts";
export { lookupClaimedRowsOfTrackers, lookupOpenClaimedRows, lookupPrHead, trackerReposFor } from "./closes-mismatch/claimed-branch-reads.ts";
export { consumerDeclarationReport, consumerDeclarationStep, consumerDeclarationVerdict, lookupConsumerFile } from "./closes-mismatch/consumer-declaration-check.ts";
export type { ClaimedBranchReads, ClaimedRow, ClaimedRows, PrHead } from "./closes-mismatch/claimed-branch-reads.types.ts";
export type { ConsumerDeclarationReport, ConsumerFileReader } from "./closes-mismatch/consumer-declaration-check.types.ts";

/**
 * GitHub's closing keywords. They are used only to locate the phrase in a refusal message, never to decide the verdict: GitHub's own `closingIssuesReferences` answer decides, and it applies this matching and more.
 */
const CLOSING_KEYWORDS = "close|closes|closed|fix|fixes|fixed|resolve|resolves|resolved";

/** How many recent other open-or-merged PRs declaring a `Closes` must ALL resolve nothing before the fault is called repo-wide. */
export const REPO_WIDE_SIBLINGS = 3;

/**
 * The warning the repo-wide case PASSES with (#2822). It names the condition and the remedy: the post-merge closer
 * closes the declared rows from the body, because GitHub will not.
 */
export const REPO_WIDE_WARNING = Object.freeze([
  "CLOSES MISMATCH: WARNING -- GitHub resolved no closing reference for this PR or for the last "
    + `${REPO_WIDE_SIBLINGS} open PRs that declare one, so the condition is repo-wide and not this body.`,
  "  Passing: the post-merge closer (close-rows-for-merged-pr.ts) will close the declared rows FROM THE BODY'S "
    + "DECLARATION, because GitHub resolved none.",
]);

/**
 * The PR body comes from an env var, never argv: a PR body is adversarial input, and GitHub Actions' `env:` mapping keeps it one opaque string, as in `acceptance-commands.ts`.
 */
export function main() {
  refuseUnknownFlags([], { entry: import.meta.url, command: "node packages/agent-org/src/closes-mismatch-check.ts" });
  const prNumber = prNumberArgument();
  const body = process.env.PR_BODY ?? "";
  const prRepository = process.argv[3] ?? REPO;
  const { exit, lines } = closesVerdictOf(body, prNumber, { prRepo: prRepository, facts: cliFacts(body, prNumber, prRepository) });
  for (const line of lines) console.log(line);
  process.exit(exit);
}

function prNumberArgument(): number {
  const prNumber = Number(process.argv[2]);
  if (!prNumber) {
    console.error("usage: closes-mismatch-check.ts <pr-number> [owner/repo]  (the PR body is read from PR_BODY)");
    process.exit(2);
  }
  return prNumber;
}

/**
 * The reads of the CLI: the checkout at `cwd` for the acceptance file, and the module's own `gh` for the rest. A refused or duplicate source has no text to read, and `sectionsTextOf`'s "" for the first would read as "declares nothing".
 * @param body the pull request's body
 * @param prNumber the pull request's number
 * @param prRepository the repository the pull request is in
 */
function cliFacts(body: string, prNumber: number, prRepository: string): ClosesFacts {
  return {
    resolved: () => lookupClosingIssues(prNumber, prRepository),
    claimed: { head: lookupPrHead, rows: (repository) => lookupClaimedRowsOfTrackers(trackerReposFor(repository)) },
    acceptance: () => {
      const source = acceptanceSourceOfThisPullRequest(body, { cwd: process.cwd(), author: prAuthorFromEnvironment(process.env) });
      return { text: source.kind === "file" || source.kind === "body" ? source.text : null, named: sourceLine(source) };
    },
    consumerFile: lookupConsumerFile,
    recent: () => lookupRecentClosesPrs(),
  };
}

/**
 * THE WHOLE COMPARISON, AS A VERDICT (agent-org#1501, ADR 0045 cut c). `main` below was this and a print; it is split so the host gate asks the very
 * question a11ign's `deliberateRefusals` job asked, through `deliberateRefusalVerdict`, and the two cannot drift into two opinions about one body.
 * `exit` is the command's own: 0 passes (a pass line or a named skip), 1 refuses, 2 could not ask. `lines` are printed in order.
 * A pass or a named skip is printed after the verdict, so the verdict line stays first. A failed lookup fails closed: "could not ask" must never read as "they matched", at the price of blocking every merge during a GraphQL blip.
 * @param body the pull request's body
 * @param prNumber the pull request's number
 * @param options the repository the pull request is in, and the reads the comparison makes
 * @param options.prRepo the repository the pull request is in
 * @param options.facts the reads the comparison makes
 */
export function closesVerdictOf(body: string, prNumber: number, options: ClosesVerdictOptions): ClosesVerdict {
  const { prRepo, facts } = options;
  const declaration = extractClosesDeclaration(body);
  if (declaration.kind === "missing" || declaration.kind === "malformed") return skippedMissingDeclaration();
  const earlier = earlierDirectionsOf({ declaration, prNumber, prRepo, facts });
  if (earlier.exit === 1) return { exit: 1, lines: earlier.lines };
  const resolved = facts.resolved();
  const report = closesMismatchReport(declaration, resolved, { body, prRepo });
  if (report.ok === null) return { exit: 2, lines: [...earlier.lines, `CLOSES MISMATCH: CANNOT ASK -- ${report.reason}`, ...earlier.heldNotes] };
  if (!report.ok) return mismatchOf({ declaration, resolved, prRepo, prNumber, facts, report, lines: earlier.lines, heldNotes: earlier.heldNotes });
  return { exit: 0, lines: [...earlier.lines, "CLOSES MISMATCH: ok -- declared and resolved agree", ...earlier.heldNotes] };
}

function skippedMissingDeclaration(): SkippedVerdict {
  return { exit: 0, lines: ["CLOSES MISMATCH: skipped -- the Closes declaration itself is missing or malformed, "
    + "which the acceptance job's own closesDeclarationReport gate already refuses."] };
}

/**
 * The claimed-branch and consumer-declaration directions, in the order the verdict prints them: a refusal in either one ends the verdict there.
 * @param need what the two directions are asked with
 * @param need.declaration the Closes declaration the body wrote
 * @param need.prNumber the pull request's number
 * @param need.prRepo the repository the pull request is in
 * @param need.facts the reads the comparison makes
 */
function earlierDirectionsOf({ declaration, prNumber, prRepo, facts }: EarlierDirectionsInput): EarlierDirections {
  const claimed = claimedBranchStep(declaration, { prNumber, prRepo }, facts.claimed);
  const lines = [...(claimed?.lines ?? [])];
  if (claimed?.exit === 1) return { exit: 1, lines, heldNotes: [] };
  const consumer = consumerDeclarationStep(declaration, facts.acceptance, facts.consumerFile);
  if (consumer?.exit === 1) return { exit: 1, lines: [...lines, ...consumer.lines], heldNotes: [] };
  return { exit: 0, lines, heldNotes: consumer?.lines ?? [] };
}

/**
 * The verdict a real mismatch earns: the sibling query is asked only when this PR's own facts already fit, so a lone mismatch costs nothing extra.
 * @param need what the verdict is built from
 * @param need.declaration the Closes declaration as the body wrote it
 * @param need.resolved the rows GitHub resolved, or null when the lookup failed
 * @param need.prRepo the tracker repository a bare `#N` takes
 * @param need.prNumber the pull request's number
 * @param need.facts the comparison's reads
 * @param need.report the mismatch report
 * @param need.lines the lines printed before the verdict
 * @param need.heldNotes the consumer's pass lines, printed after the verdict
 * @returns the exit and the lines in order
 */
function mismatchOf({ declaration, resolved, prRepo, prNumber, facts, report, lines, heldNotes }: MismatchOfInput): ClosesVerdict {
  const underTest = { declared: declaration.kind === "closes" ? declaration.numbers : [], resolved: resolved === null ? [] : resolved };
  const isFits = underTest.declared.length > 0 && underTest.resolved.length === 0 && prRepo === REPO;
  const siblings = isFits ? recentClosesSiblings(facts.recent(), prNumber) : null;
  const verdict = mismatchVerdict(report, underTest, siblings);
  return { exit: verdict.exit, lines: [...lines, ...verdict.lines, ...heldNotes] };
}

/**
 * Pure. Compares what `declaration` DECLARED against what `resolved` GitHub actually RESOLVED, and
 * reports the difference named -- never just that one exists. `resolved: null` means the lookup itself
 * failed (this repo's own rule throughout `merge-guard/lookups.ts`: "could not ask" and "asked and got
 * nothing" are different states) and is reported as `ok: null`, distinct from a real, examined mismatch.
 *
 * `declaration.kind` of `"missing"`/`"malformed"` is treated as declaring NOTHING for this comparison --
 * see this file's own header for why those are `closesDeclarationReport`'s question, not this one's.
 *
 * #2995: A ROW IS A REPOSITORY AND A NUMBER: both sides are compared as `owner/repo#N`, a bare `#N` taking `prRepo` (the tracker's by default).
 * A bare `#N` in a PR of any other repository is refused even when GitHub resolved it: it names an issue of THAT repository, never the row.
 * @param declaration the Closes declaration the body wrote
 * @param resolved the issues GitHub resolved, or `null` when the lookup failed
 * @param options the pull request's body, and the repository a bare `#N` takes
 * @param options.body the pull request's body
 * @param options.prRepo the repository a bare `#N` takes
 */
export function closesMismatchReport(declaration: ClosesDeclaration, resolved: ResolvedIssue[] | null, options: MismatchReportOptions): MismatchReport {
  const { body, prRepo: prRepository = REPO } = options;
  if (resolved === null) return { ok: null, reason: "could not ask GitHub which issues this PR would close (the closingIssuesReferences lookup failed)" };
  const declared = declaredRefsOf(declaration, prRepository);
  const got = resolvedRefsOf(resolved, prRepository);
  const wrongRepository = prRepository === REPO ? [] : declared.filter((ref) => ref.bare);
  const accidentalClosures = got.filter((issue) => declared.every((ref) => !isSameRow(issue, ref)));
  const unresolvedDeclarations = declared.filter((ref) => got.every((issue) => !isSameRow(ref, issue)) && !wrongRepository.includes(ref));
  if (accidentalClosures.length === 0 && unresolvedDeclarations.length === 0 && wrongRepository.length === 0) return { ok: true };
  return { ok: false, reasons: reasonsOfMismatch({ accidentalClosures, unresolvedDeclarations, wrongRepository, declared, body, prRepo: prRepository }) };
}

function declaredRefsOf(declaration: ClosesDeclaration, prRepository: string): DeclaredKey[] {
  return declaration.kind === "closes" ? closesReferences(declaration).map((ref) => ({ repo: ref.repo ?? prRepository, number: ref.number, bare: ref.repo === null })) : [];
}

function resolvedRefsOf(resolved: ResolvedIssue[], prRepository: string): RowKey[] {
  return resolved.map((issue) => (typeof issue === "number" ? { repo: prRepository, number: issue } : { repo: issue.repo ?? prRepository, number: issue.number }));
}

function isSameRow(a: RowKey, b: RowKey): boolean {
  return a.repo === b.repo && a.number === b.number;
}

function reasonsOfMismatch({ accidentalClosures, unresolvedDeclarations, wrongRepository, declared, body, prRepo }: ReasonsOfMismatchInput): string[] {
  const declaredLabel = declared.length === 0 ? "none" : declared.map((ref) => namedRow(ref, prRepo)).join(", ");
  return [
    ...accidentalClosures.map((issue) => accidentalReason({ issue, declaredLabel, body, prRepo })),
    ...unresolvedDeclarations.map((ref) => unresolvedReason(ref, prRepo)),
    ...wrongRepository.map((ref) => wrongRepositoryReason(ref, prRepo)),
  ];
}

function namedRow(ref: RowKey, prRepository: string): string {
  return ref.repo === prRepository ? `#${ref.number}` : `${ref.repo}#${ref.number}`;
}

function accidentalReason({ issue, declaredLabel, body, prRepo }: AccidentalReasonInput): string {
  const phrase = findClosingPhrase(body, issue.number, issue.repo === prRepo ? null : issue.repo);
  return phrase
    ? `you declared ${declaredLabel}, but GitHub will close ${namedRow(issue, prRepo)} anyway -- the phrase "${phrase.text}" `
      + `on line ${phrase.line} is what does it`
    : `you declared ${declaredLabel}, but GitHub will close ${namedRow(issue, prRepo)} anyway, for a phrase this scan could `
      + "not locate in the body text (check for a cross-reference to a commit, or a different repo)";
}

function unresolvedReason(ref: DeclaredKey, prRepository: string): string {
  return `you declared ${namedRow(ref, prRepository)}, but GitHub will NOT close it -- the declaration did not produce a `
    + `real closing reference (confirm ${namedRow(ref, prRepository)} exists in ${ref.repo === prRepository ? "this repo" : ref.repo}, and that the line reads exactly `
    + `"Closes ${namedRow(ref, prRepository)}")`;
}

function wrongRepositoryReason(ref: DeclaredKey, prRepository: string): string {
  return `you wrote \`Closes #${ref.number}\`, which names issue ${ref.number} of ${prRepository}, not a row of ${REPO} -- write \`Closes ${REPO}#${ref.number}\``;
}

/**
 * Which line of `body` contains the phrase that makes GitHub close issue `number` -- so a refusal can
 * point an author at the line, not just the number. `null` when no line matches this scan's own (slightly
 * narrower, single-repo) view of GitHub's keyword grammar -- the closure can still be real; it may be a
 * cross-reference this scan does not model (a linked commit, a different repo). Named as such in the
 * caller's message rather than treated as "not found, so nothing to report".
 * @param body the pull request's body
 * @param number the issue number to find
 * @param repository (#2995) when set, looks for the FULL form (`owner/name#N`)
 */
export function findClosingPhrase(body: string, number: number, repository: string | null = null): ClosingPhrase | null {
  const pattern = new RegExp(String.raw`\b(?:${CLOSING_KEYWORDS})\s+${(repository ?? "").replaceAll('.', String.raw`\.`)}#${number}\b`, "i");
  const lines = (body ?? "").split(/\r?\n/);
  for (const [i, line] of lines.entries()) {
    if (pattern.test(line)) return { line: i + 1, text: line.trim() };
  }
  return null;
}

/**
 * Pure. The newest `REPO_WIDE_SIBLINGS` OTHER open or merged PRs whose body declares a non-empty `Closes` (drafts
 * included), each with the numbers GitHub resolved for it. `recentPrs` is newest first, as the lookup
 * returns it. `null` in, `null` out: a lookup that could not ask has no siblings to name (#2810).
 * @param recentPrs the recent pull requests, newest first, each with its number, body and resolved numbers
 * @param prNumber the PR under test, never its own sibling
 */
export function recentClosesSiblings(recentPrs: RecentClosesPr[] | null, prNumber: number): ClosesSibling[] | null {
  if (recentPrs === null) return null;
  return recentPrs
    .filter((pr) => pr.number !== prNumber)
    .filter((pr) => {
      const declaration = extractClosesDeclaration(pr.body);
      return declaration.kind === "closes" && declaration.numbers.length > 0;
    })
    .slice(0, REPO_WIDE_SIBLINGS)
    .map(({ number, resolved }) => ({ number, resolved }));
}

/**
 * Pure. What a mismatch prints and exits with (#2822). PASSES, with the warning, ONLY when
 * `isRepositoryWideResolutionFault` holds: this PR declares a number, GitHub resolved none for it, and all
 * `REPO_WIDE_SIBLINGS` recent siblings resolved none either. Every other mismatch -- an accidental closure even
 * while the condition is repo-wide, a lone mismatch, too few siblings, an unreadable sibling lookup, a partial
 * resolution -- is `refusal`, byte for byte. Absence of evidence never passes: `siblings: null` is refused.
 * @param report the mismatch report of the comparison
 * @param report.ok always `false` here, since a mismatch is what is judged
 * @param report.reasons the reasons the declared and resolved numbers disagree
 * @param underTest the numbers this PR declared and the ones GitHub resolved for it
 * @param underTest.declared the numbers the PR declared
 * @param underTest.resolved the numbers GitHub resolved for it
 * @param siblings the recent siblings, or `null` when they could not be read
 */
export function mismatchVerdict(report: RefusedMismatch, underTest: UnderTest, siblings: ClosesSibling[] | null): VerdictResult {
  if (isRepositoryWideResolutionFault(underTest, siblings)) return { exit: 0, lines: [...REPO_WIDE_WARNING] };
  return refusal(report);
}

/**
 * Pure. What a REFUSED report prints and exits with. The exit is the literal 1 for every refusal, and the words
 * are today's for every one of them (#2810). The repo-wide case is not refused any more (#2822) -- see
 * `repoWideWarning` -- so `refusal` is never asked about it and cannot turn a refusal into a pass.
 * @param report the mismatch report whose reasons are printed
 * @param report.ok always `false` here, since a mismatch is what is printed
 * @param report.reasons the reasons the declared and resolved numbers disagree
 */
export function refusal(report: RefusedMismatch): RefusalVerdict {
  const head = "CLOSES MISMATCH: REFUSED -- what you declared and what GitHub will actually close disagree:";
  return { exit: 1, lines: [head, ...report.reasons.map((reason) => `  ${reason}`)] };
}

/**
 * Pure. Is GitHub's failure to resolve a closing reference a REPO-WIDE condition rather than this body's
 * fault (#2810)? Only when the PR under test declares at least one number and resolves none, and EVERY
 * one of exactly `REPO_WIDE_SIBLINGS` recent siblings resolves none. `siblings: null` (could not ask) and
 * fewer than three siblings are both "cannot say", which reads as NOT repo-wide: unread data is never
 * evidence of a fault. #2822: it is the ONE condition `mismatchVerdict` passes on (with a warning); it decides nothing else.
 * @param underTest the numbers this PR declared and the ones GitHub resolved for it
 * @param underTest.declared the numbers the PR declared
 * @param underTest.resolved the numbers GitHub resolved for it
 * @param siblings the recent siblings, or `null` when they could not be read
 */
export function isRepositoryWideResolutionFault(underTest: UnderTest, siblings: ClosesSibling[] | null): boolean {
  const isUnresolvedDeclaration = underTest.declared.length > 0 && underTest.resolved.length === 0;
  if (!isUnresolvedDeclaration || siblings === null || siblings.length < REPO_WIDE_SIBLINGS) return false;
  return siblings.every((sibling) => sibling.resolved.length === 0);
}

/**
 * The third direction end to end: asks only when the declaration is `none` (every well-formed PR with a `Closes` costs nothing extra).
 * @param declaration the Closes declaration the body wrote
 * @param pr the pull request
 * @param pr.prNumber the pull request's number
 * @param pr.prRepo the repository the pull request is in
 * @param reads the two reads of the head and of the open claimed rows, injectable so the wiring is testable without GitHub
 */
export function claimedBranchStep(declaration: ClosesDeclaration, pr: ClaimedBranchPr, reads: ClaimedBranchReads = liveClaimedBranchReads): VerdictResult | null {
  if (declaration.kind !== "none") return null;
  return claimedBranchVerdict(claimedBranchReport(declaration, reads.head(pr.prNumber, pr.prRepo), { rows: reads.rows(pr.prRepo), prRepo: pr.prRepo }));
}

/**
 * Pure. What the third direction prints and exits with. Only a refusal exits 1: a skip prints its reason and exits 0 so the check's two other
 * directions still run after it; `null` when the declaration is not `none` and this direction has nothing to say.
 * @param report the third direction's report
 */
export function claimedBranchVerdict(report: ClaimedBranchReport): VerdictResult | null {
  if (report.ok === null) return { exit: 0, lines: [`CLOSES MISMATCH: skipped the claimed-branch comparison -- ${report.reason}`] };
  if (report.ok) return report.note === null ? null : { exit: 0, lines: [`CLOSES MISMATCH: claimed branch ok -- ${report.note}`] };
  return { exit: 1, lines: ["CLOSES MISMATCH: REFUSED -- a claimed row's own pull request cannot keep the row open:", ...report.reasons.map((reason) => `  ${reason}`)] };
}

/** The live reads of the claimed-branch direction: the PR's head, and the open claimed rows of every declared tracker. */
const liveClaimedBranchReads: ClaimedBranchReads = { head: lookupPrHead, rows: (prRepository) => lookupClaimedRowsOfTrackers(trackerReposFor(prRepository)) };

/**
 * Pure. Does a PR declaring `Closes: none` sit on the claimed branch of an open row? The comparison is the head ref against each row's
 * `Claimed-branch:` -- by REF, so a PR number that happens to equal a row number is no match and a row's branch under another number is
 * one. `claimRecordOf` is the claim-stall reader: a RELEASED claim has no branch, so a released row does not hold its old branch.
 *
 * `ok: null` is "could not say" and is never "no row holds it": a failed read of the head or of the rows, a TRACKER whose rows were not read, and a
 * row whose claim record lies beyond the comments read, are each named (this repo's own rule throughout `merge-guard/lookups.ts`). A row that
 * does name the branch still refuses when another tracker could not be read: only the absence of a match is unprovable.
 *
 * A row is named in full (`owner/repo#n`) unless both it and the PR are the default tracker's: a bare `Closes #n` in a pull request of any
 * other repository names THAT repository's issue (#2995), which is not what the refusal asks the author to write.
 * @param declaration the Closes declaration the body wrote
 * @param head the pull request's head branch and whether it is a fork's, or `null` when it could not be read
 * @param options the open claimed rows, and the repository the pull request is in
 * @param options.rows the open claimed rows, with the trackers that could not be read named, or `null` when they could not be read
 * @param options.prRepo the repository the pull request is in, which a bare `Closes #n` names
 */
export function claimedBranchReport(declaration: ClosesDeclaration, head: PrHead | null, options: ClaimedBranchOptions): ClaimedBranchReport {
  const { rows, prRepo: prRepository = REPO } = options;
  if (declaration.kind !== "none") return { ok: true, note: null };
  if (head === null) return { ok: null, reason: "could not read the PR's head branch, so cannot say whether it is a claimed row's" };
  if (rows === null) return { ok: null, reason: "could not read the open claimed rows' claim records" };
  if (head.fork) return { ok: true, note: `${head.branch} comes from a fork, which no claim names` };
  return headClaimVerdict({ rows, head, prRepo: prRepository });
}

function headClaimVerdict({ rows, head, prRepo }: HeadClaimInput): ClaimedBranchReport {
  const { rows: list, unreadTrackers } = Array.isArray(rows) ? { rows, unreadTrackers: [] as string[] } : rows;
  const holders = list.filter((row) => claimRecordOf(row.comments)?.branch === head.branch);
  if (holders.length > 0) return holderRefusal({ holders, branch: head.branch, prRepo });
  const cannot = cannotRuleOutReasons({ list, unreadTrackers, branch: head.branch, prRepo });
  if (cannot.length > 0) return { ok: null, reason: cannot.join("; ") };
  return { ok: true, note: `${head.branch} is no open row's claimed branch` };
}

function holderRefusal({ holders, branch, prRepo }: HolderRefusalInput): ClaimedBranchReport {
  const named = holders.map((row) => rowNameIn(row, prRepo));
  return { ok: false, reasons: [
    `you declared a \`none\` Closes line, but this PR's branch ${branch} is the claimed branch of open row ${named.join(", ")}: the PR that IS a row's `
      + "deliverable closes that row (one deliverable per row).",
    `declare \`Closes ${named[0]}\`, and file what remains (a live reading, a decision, a later step) as its own row; the merge then closes the row and files the verify row.`,
  ] };
}

function cannotRuleOutReasons({ list, unreadTrackers, branch, prRepo }: CannotRuleOutInput): string[] {
  const unreadable = list.filter((row) => row.unreadable).map((row) => rowNameIn(row, prRepo));
  return [
    ...(unreadable.length > 0 ? [`the claim record of ${unreadable.join(", ")} lies beyond the comments read, so ${branch} cannot be ruled out as its branch`] : []),
    ...(unreadTrackers.length > 0 ? [`could not read the open claimed rows of ${unreadTrackers.join(", ")}, so ${branch} cannot be ruled out as a row's branch there`] : []),
  ];
}

function rowNameIn(row: ClaimedRow, prRepository: string): string {
  return prRepository === REPO && (row.repo ?? REPO) === REPO ? `#${row.number}` : `${row.repo ?? REPO}#${row.number}`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ? realpathSync(process.argv[1]) : "").href) main();
