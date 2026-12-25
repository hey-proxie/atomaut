import { pathToFileURL } from "node:url";

import { alreadyDone, attribution, carryOut, checkMessage, finished, quoted, readRowOrRefuse, runCommand, stepsDone } from "../ledger/record.ts";
import type { Outcome } from "../ledger/record.types.ts";
import { NEEDS_CHAIRMAN, requestEvent, requestKey } from "../sources/requests.ts";
import type { AcceptedMessage, BriefCheck, CorrectMainDependencies, CorrectionRequest, CorrectorDependencies, PlanBuilder, PlannedCorrection, Said, VerbInput } from "./correct.types.ts";

/**
 * The closed set, pinned by the test: a fourth verb changes what the liaison may do.
 * `withdraw` removes its label only after the comment, so a failed comment leaves the row still asking, and a failure between steps is resumed, not repeated.
 * `re-ask` is held to the watcher's own rules, so a brief that would send no alert is refused before it is written.
 * No verb closes a row, answers for the chairman or removes another label, and a waiting condition is data, not a comment, so `reroute` keeps `needs:chairman`.
 */
export const VERBS = Object.freeze(["withdraw", "reroute", "re-ask"]);
/** Why a request is withdrawn, as the comment says it. */
export const WITHDRAW_REASONS = Object.freeze({ stale: "stale", "wrongly-labelled": "wrongly labelled", "already-done": "already done" } as Record<string, string>);
/** The session `reroute` hands the row to. A constant and not an argument: the verb's whole meaning is that this one owns a wrong label, scope or done-when. */
export const REROUTE_TO = "product-manager";

/**
 * An attribution, a sentence of what is being done, then his words quoted.
 * @param verb the verb's past-tense name, as the comment's first line gives it
 * @param said the chairman's message and what it says
 * @param said.ref the Telegram message reference
 * @param said.at when the chairman wrote the message
 * @param said.words his words, quoted in the comment
 * @param lines the sentence or sentences of what is being done
 */
function commentOf(verb: string, { ref, at, words }: Said, lines: string[]): string {
  return [attribution(verb, ref), "", ...lines, "", `Telegram message ${ref}, ${at}, as the chairman wrote it:`, "", quoted(words)].join("\n");
}

/**
 * A brief, then the attribution line.
 * @param body the new brief, as the chairman's text gives it
 * @param said the chairman's message the brief answers
 * @param said.ref the Telegram message reference
 */
function reaskComment(body: string, { ref }: Said): string {
  return `${body.trimEnd()}\n\n${attribution("Re-asked", ref)}`;
}

/** The three plans. Each builds its writes from what was said, and knows nothing of the ledger or the row's labels. */
const PLANS: Record<string, PlanBuilder> = {
  withdraw: (said) => {
    const why = WITHDRAW_REASONS[said.reason as string];
    const body = commentOf("Withdrawn", said, [`\`${NEEDS_CHAIRMAN}\` is taken off because it is ${why}, as the chairman said:`]);
    return {
      steps: (github) => [["comment", () => github.comment(said.row, body)], ["remove-label", () => github.removeLabel(said.row, NEEDS_CHAIRMAN)]],
      extra: { reason: said.reason },
    };
  },
  reroute: (said, rerouteLabel) => {
    const body = commentOf("Rerouted", said, [`The chairman says something on this row is wrong. \`${rerouteLabel}\` is set so the ${REROUTE_TO} rules on it:`]);
    return {
      steps: (github) => [["comment", () => github.comment(said.row, body)], ["set-answer", () => github.addLabel(said.row, rerouteLabel)]],
      extra: { to: REROUTE_TO },
    };
  },
  "re-ask": (said) => ({ steps: (github) => [["comment", () => github.comment(said.row, reaskComment(said.text, said))]], extra: {} }),
};

/** What each verb is called once it is done, in the words of its comment's first line. */
const VERB_DONE = Object.freeze({ withdraw: "Withdrawn", reroute: "Rerouted", "re-ask": "Re-asked" } as Record<string, string>);

/**
 * Returns the exit code.
 * @param argv the command-line arguments after the script name
 * @param dependencies the runCommand dependencies to override, such as `now` and `rerouteLabel`
 */
export function main(argv: string[], dependencies: CorrectMainDependencies = {}): Promise<number> {
  return runCommand({
    name: "chairman:correct", argv, deps: dependencies, options: { as: { type: "string" }, reason: { type: "string" } },
    perform: async ({ values, row, ref, text, ledger, github }) => createCorrector({
      ledger, github, now: dependencies.now ?? Date.now, rerouteLabel: dependencies.rerouteLabel ?? await vocabularyRerouteLabel(),
    }).correct({ row, ref, as: String(values.as), reason: values.reason, text }),
  });
}

/** The label that wakes the product manager, from the vocabulary: imported when asked, as `reply-cli.ts` does `host-config.ts`, so this file loads outside a configured host */
async function vocabularyRerouteLabel(): Promise<string> {
  const { ANSWER_PREFIX } = await import("../../project/project-vocabulary.ts");
  return `${ANSWER_PREFIX}${REROUTE_TO}`;
}

/**
 * `rerouteLabel` is the label that wakes the product manager: the vocabulary's answer prefix and `REROUTE_TO`, an INPUT and not a literal here, as `answers.ts`'s
 *   `answerLabel` is, because `project-vocabulary.test.ts` refuses a copy in code.
 * A started correction is finished whether or not its label is still there, since `withdraw`'s second step is what removes it.
 * Its `correct` never throws for a refusal or a failed write: both come back as values.
 * @param options the ledger, GitHub writer, clock and reroute label the corrector uses
 * @param options.ledger the record of what was already written
 * @param options.github the writer for comments and labels on rows
 * @param options.now the clock, in epoch milliseconds
 * @param options.rerouteLabel the label that wakes the product manager
 */
export function createCorrector({ ledger, github, now, rerouteLabel }: CorrectorDependencies) {
  return {
    correct: (correction: CorrectionRequest): Promise<Outcome> => correctRow({ ledger, github, now, rerouteLabel }, correction),
  };
}

async function correctRow(corrector: CorrectorDependencies, correction: CorrectionRequest): Promise<Outcome> {
  const checked = checkCorrection(corrector, correction);
  if ("outcome" in checked) return checked;
  const { row, ref, as, reason, text } = correction;
  const plan = PLANS[as]({ ref, at: checked.at, words: checked.words ?? "", text, reason, row }, corrector.rerouteLabel);
  const job = { direction: as, request: requestKey(row.repo, row.number), ref, extra: plan.extra };
  return carryOutPlan(corrector, { row, job, steps: plan.steps(corrector.github), verb: VERB_DONE[as] });
}

function checkCorrection({ ledger, now }: CorrectorDependencies, { row, ref, as, reason, text }: CorrectionRequest): Outcome | AcceptedMessage {
  const refused = verbProblem({ as, reason });
  if (refused !== null) return { outcome: "refused", say: refused };
  const checked = checkMessage(ledger.read(), { ref, text: as === "re-ask" ? null : text });
  if (!checked.ok) return { outcome: "refused", say: checked.why };
  const unsendable = as === "re-ask" ? briefProblem({ row, brief: text, now: now() }) : null;
  if (unsendable !== null) return { outcome: "refused", say: `${unsendable}; the brief was not written` };
  return checked;
}

function verbProblem({ as, reason = "" }: VerbInput): string | null {
  if (!VERBS.includes(as)) return `${JSON.stringify(as)} is not one of ${VERBS.join(", ")}; those are the only corrections, and nothing was written`;
  if (as === "withdraw" && !Object.hasOwn(WITHDRAW_REASONS, reason)) return `withdraw needs --reason=${Object.keys(WITHDRAW_REASONS).join("|")}; nothing was written`;
  return null;
}

async function carryOutPlan({ ledger, github }: CorrectorDependencies, { row, job, steps, verb }: PlannedCorrection): Promise<Outcome> {
  const done = stepsDone(ledger.read(), job);
  if (steps.every(([name]) => done.has(name))) return alreadyDone({ row, verb });
  const read = await readRowOrRefuse(github, row);
  if ("refusal" in read) return { outcome: "refused", say: read.refusal };
  if (done.size === 0 && !read.labels.includes(NEEDS_CHAIRMAN)) return { outcome: "refused", say: `${row.repo}#${row.number} is not asking the chairman anything now (${read.labels.join(", ") || "no labels"}); nothing was written` };
  return finished({ row, step: await carryOut({ ledger, job, steps, done }), verb });
}

/**
 * Why the watcher would send no alert for this brief, or null when it would.
 * @param options the row and the brief
 * @param options.row the row the brief would be written on
 * @param options.brief the brief text
 * @param options.now the clock, in epoch milliseconds
 */
function briefProblem({ row, brief, now }: BriefCheck): string | null {
  const comments = [{ body: brief, createdAt: new Date(now).toISOString(), authorAssociation: "MEMBER" }];
  const { event, problem } = requestEvent({ repo: row.repo, row: { number: row.number, title: "", url: "", comments }, now });
  return event === null || problem !== null ? (problem ?? "the brief is not one the watcher reads") : null;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main(process.argv.slice(2));
}
