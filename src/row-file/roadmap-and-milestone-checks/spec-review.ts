/**
 * Jev's reading of a promoted row's spec: the reading itself, the decision seams it asks through, and the warning it raises on the row when the spec scores low.
 */
import { decisionLogPathFrom } from "../../decision-provider/decision-log-writing.ts";
import { decisionSwitchesPath } from "../../decision-provider/project-files.ts";
import { decide } from "../../decisions/decision-provider.ts";
import type { DecisionDependencies } from "../../decisions/decision-provider.types.ts";
import { homeHostConfig, primarySettingsOf, stateEntryPath } from "../../host/host-config.ts";
import { answerLabelRefusal } from "../../ownership/answer-label-guard.ts";
import { rows } from "../../plugins/rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { ANSWER_PREFIX } from "../../project/project-vocabulary.ts";
import { fetchLabels as fetchIssueLabels } from "../../row-claim/claim-writes/claim-release-and-decline/row-read.ts";
import { reviewSpec, SPEC_REVIEW_LABEL, SPEC_REVIEW_WAKE } from "../../spec-lint/spec-review.ts";
import type { ReviewVerdict } from "../../spec-lint/spec-review.types.ts";
import { specBlocksOf } from "../../specs/spec-lint.ts";
import { githubTicketAdapter, TRACKER as TICKET_TRACKER } from "../../ticket-port/github-adapter.ts";
import { defaultRun } from "../issue-body-and-region-checks/command-run.ts";
import { ensureLabelsOn, writeLabelSet } from "./board-writes.ts";
import { readSpecLintFlag, rowBodyOf } from "./promotion-gate.ts";
import { promoteRow } from "./promotion-write.ts";
import { promoteFromArgv } from "./promotion-write/promote-arguments.ts";
import type { PromoteAndReviewDependencies, ScoredSpec, SpecReviewDependencies, SpecReviewWrites } from "./spec-review.types.ts";

/**
 * The promote act, then Jev's reading of what it promoted: the one call `main` makes for `--promote=`. The exit code is `promoteRow`'s, whatever Jev says, and a promotion that refused is not read at all.
 * The warning is printed and never changes the exit code. The reading shares the act's `run`, `fetchLabels`, `ensureLabels` and `specLint.enabled` unless `review` overrides them, so a caller's fakes reach both.
 * @param argv the command's arguments
 * @param dependencies the promote act's seams, with the reading's own under `review`
 * @param dependencies.review the seams of Jev's reading, when a caller overrides them
 * @returns the exit code
 */
export async function promoteAndReviewRow(argv: string[], dependencies: PromoteAndReviewDependencies = {}): Promise<number> {
  const { review, ...promote } = dependencies;
  const code = promoteRow(argv, promote);
  const promoted = code === 0 ? promoteFromArgv(argv) : null;
  if (promoted === null) return code;
  const verdict = await reviewPromotedSpec(promoted, { enabled: promote.specLint?.enabled, run: promote.run, fetchLabels: promote.fetchLabels, ensureLabels: promote.ensureLabels, ...review });
  if (verdict?.warn) process.stderr.write(`row-file: warning -- #${promoted} is Ready and now carries \`${SPEC_REVIEW_LABEL}\`: ${verdict.reason}\n`);
  return code;
}

/**
 * Jev's reading of the `spec` block of `issueNumber`, after its promotion. `null` is nothing asked: the flag is off, or the row has no block.
 * It never throws and never changes the promotion: a write that fails is said on stderr and the row stays Ready.
 * @param issueNumber the promoted row's issue number
 * @param dependencies the reading's seams, all optional
 * @returns Jev's verdict, or `null`
 */
export async function reviewPromotedSpec(issueNumber: number, dependencies: SpecReviewDependencies = {}): Promise<ReviewVerdict | null> {
  const { enabled = readSpecLintFlag(), run = defaultRun, fetchLabels = fetchIssueLabels, ensureLabels = ensureLabelsOn } = dependencies;
  if (!enabled) return null;
  return reviewWithoutThrowing(issueNumber, { run, fetchLabels, ensureLabels }, dependencies);
}

async function reviewWithoutThrowing(issueNumber: number, writes: SpecReviewWrites, asking: Pick<SpecReviewDependencies, "ask" | "decision">): Promise<ReviewVerdict | null> {
  try {
    return await reviewAndRaise(issueNumber, writes, asking);
  } catch (error) {
    process.stderr.write(`row-file: #${issueNumber} is promoted, and Jev's reading of its spec could not be acted on (${String((error as Error)?.message ?? error).split("\n", 1)[0]}); no warning was raised.\n`);
    return null;
  }
}

async function reviewAndRaise(issueNumber: number, writes: SpecReviewWrites, { ask, decision }: Pick<SpecReviewDependencies, "ask" | "decision">): Promise<ReviewVerdict | null> {
  const [specText] = specBlocksOf(rowBodyOf(issueNumber, writes.run));
  if (specText === undefined) return null;
  const verdict = await reviewSpec(specText, ask ?? providerAsk(issueNumber, decision));
  if (verdict.warn) didRaiseSpecReview(issueNumber, verdict, writes);
  return verdict;
}

/**
 * `decide`, bound as `reviewSpec`'s `ask`. A host with no declaration throws here, which `reviewSpec` reads as no reading.
 * @param issueNumber the row's issue number
 * @param given the decision seams, or none to use this host's
 * @returns the answer, bound for `reviewSpec`
 */
function providerAsk(issueNumber: number, given?: DecisionDependencies): Parameters<typeof reviewSpec>[1] {
  return async (question, specText) => {
    const dependencies = given ?? hostDecisionDependencies();
    const decision = await decide("spec-review", { state: { spec: specText }, questions: { spec: question }, deps: { id: `${REPO}#${issueNumber}`, ...dependencies } });
    const answer = decision.answers.spec;
    return answer === undefined ? null : { value: answer.value, fellBack: answer.fellBack };
  };
}

/**
 * This host's decision seams. `.agent-org/decisions.json` is in the primary project's settings, so the switches are read from there.
 */
function hostDecisionDependencies(): DecisionDependencies {
  const host = homeHostConfig();
  const projectDirectory = primarySettingsOf(host) ?? process.cwd();
  return { host, switchesPath: decisionSwitchesPath(projectDirectory), logPath: decisionLogPathFrom(stateEntryPath("wake-ledger")) };
}

/**
 * The warning's two writes. The comment that asks comes first, because `answerLabelRefusal` wants the newest comment to ask the session something; then one label write carries `spec:review` and the wake label.
 * A row that already carries `spec:review` was warned about once, so a second `--promote` of it does not comment or wake again. The comment goes through the ticket port, so this file gains no `gh` call.
 * @param issueNumber the promoted row's issue number
 * @param verdict Jev's verdict, its score and reason
 * @param verdict.reason why the spec scored low
 * @param verdict.score the score out of 5
 * @param writes the writes this warning makes
 * @returns whether the warning was raised
 */
function didRaiseSpecReview(issueNumber: number, verdict: ScoredSpec, writes: SpecReviewWrites): boolean {
  const { run, fetchLabels, ensureLabels } = writes;
  const have = fetchLabels(issueNumber).labels;
  if (have.includes(SPEC_REVIEW_LABEL)) return false;
  const wanted = postReviewWarning(issueNumber, verdict, run);
  ensureLabels(wanted);
  writeLabelSet(run, issueNumber, [...have, ...wanted.filter((label) => !have.includes(label))]);
  return true;
}

/**
 * Posts the comment that asks the session about a low score, and gives the labels the warning adds: the review label, and the wake label when no comment is pending an answer.
 * @param issueNumber the promoted row's issue number
 * @param verdict Jev's verdict, its score and reason
 * @param verdict.reason why the spec scored low
 * @param verdict.score the score out of 5
 * @param run the `gh` call, the real one unless a test hands it another
 * @returns the labels the warning adds
 */
function postReviewWarning(issueNumber: number, verdict: ScoredSpec, run: typeof defaultRun): string[] {
  const wakeLabel = `${ANSWER_PREFIX}${SPEC_REVIEW_WAKE}`;
  const text = `Jev read #${issueNumber}'s spec at promotion and scored it ${verdict.score} of 5. ${verdict.reason}\n\n`
    + `${SPEC_REVIEW_WAKE}: should the spec be tightened before a worker claims it? The row stays Ready; this is a warning, not a refusal (agent-org#1017).`;
  const refused = answerLabelRefusal({ state: "OPEN", lastComment: { body: text }, session: SPEC_REVIEW_WAKE });
  githubTicketAdapter({ run: rows().argumentsRunOf(run), scope: REPO })
    .postDecision({ tracker: TICKET_TRACKER, scope: REPO, id: issueNumber }, { role: "jev", runId: `spec-review-${issueNumber}`, kind: "spec-review", text });
  return [SPEC_REVIEW_LABEL, ...(refused === null ? [wakeLabel] : [])];
}
