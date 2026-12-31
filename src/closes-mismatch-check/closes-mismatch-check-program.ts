// @ts-check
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

import { acceptanceSourceOfThisPullRequest, extractClosesDeclaration, pullRequestAuthorFromEnvironment as prAuthorFromEnvironment } from "../acceptance-commands/acceptance-report-and-closure.ts";
import { claimedBranchStep } from "../closes-mismatch/claimed-branch-check.ts";
import { lookupClaimedRowsOfTrackers, lookupPrHead, trackerReposFor } from "../closes-mismatch/claimed-branch-reads.ts";
import { consumerDeclarationStep, lookupConsumerFile } from "../closes-mismatch/consumer-declaration-check.ts";
import { closesMismatchReport } from "../closes-mismatch/mismatch-report.ts";
import { mismatchVerdict, recentClosesSiblings } from "../closes-mismatch/mismatch-verdict.ts";
import type { ClosesFacts, ClosesVerdict, ClosesVerdictOptions, EarlierDirections, EarlierDirectionsInput, MismatchOfInput, SkippedVerdict } from "../closes-mismatch-check.types.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import { lookupClosingIssues, lookupRecentClosesPrs } from "../merge-guard/lookups.ts";
import { REPO } from "../project/project-identity.ts";
import { sourceLine } from "../specs/acceptance-file.ts";

export { lookupClaimedRowsOfTrackers, lookupOpenClaimedRows, lookupPrHead, trackerReposFor } from "../closes-mismatch/claimed-branch-reads.ts";
export type { ClaimedBranchReads, ClaimedRow, ClaimedRows, PrHead } from "../closes-mismatch/claimed-branch-reads.types.ts";
export { consumerDeclarationReport, consumerDeclarationStep, consumerDeclarationVerdict, lookupConsumerFile } from "../closes-mismatch/consumer-declaration-check.ts";
export type { ConsumerDeclarationReport, ConsumerFileReader } from "../closes-mismatch/consumer-declaration-check.types.ts";

/**
 * The PR body comes from an env var, never argv: a PR body is adversarial input, and GitHub Actions' `env:` mapping keeps it one opaque string, as in `acceptance-commands.ts`.
 */
export function main(): number {
  refuseUnknownFlags([], { entry: new URL("../closes-mismatch-check.ts", import.meta.url).href, command: "node packages/agent-org/src/closes-mismatch-check.ts" });
  const prNumber = prNumberArgument();
  const body = process.env.PR_BODY ?? "";
  const prRepository = process.argv[3] ?? REPO;
  const { exit, lines } = closesVerdictOf(body, prNumber, { prRepo: prRepository, facts: cliFacts(body, prNumber, prRepository) });
  for (const line of lines) console.log(line);
  return exit;
}

function prNumberArgument(): number {
  const prNumber = Number(process.argv[2]);
  if (!prNumber) {
    throw new CommandStopError("usage: closes-mismatch-check.ts <pr-number> [owner/repo]  (the PR body is read from PR_BODY)", 2);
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
      const source = acceptanceSourceOfThisPullRequest(body, process.cwd(), prAuthorFromEnvironment(process.env));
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
