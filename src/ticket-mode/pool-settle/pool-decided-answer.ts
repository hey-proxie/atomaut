// @ts-check
/**
 * A question an accepted project decision has settled, answered from it before the run is parked.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { repositoryOf } from "../board-view/waits-on.ts";
import { hasAgentToTell } from "../decisions/auto-answer.ts";
import { wantedOf } from "../guidance/guidance-text.ts";
import { bareQuestion, decisionFor, hasTicketAnswer, isDecidable } from "../guidance/repeated-question.ts";
import type { Match } from "../guidance/repeated-question.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import type { Entry, Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { HandedBackOutcome } from "./plan-attach.types.ts";
import type { Answered, Settled } from "./pool-auto-answer.types.ts";
import { hasDecisions } from "./pool-decided-answer/decision-repositories.ts";

const reposOf = (entry: Entry): (string | null)[] => [repositoryOf(entry), ...entry.repos];

/**
 * Whether the decisions are to be looked at before this stop is parked: a question a decision may answer, asked for the first time by a run that has an agent to tell, in a repository that keeps decisions.
 * @param context the pool
 * @param entry the run
 * @param outcome how it stopped
 */
export function canAnswerFromDecisions(context: PoolContext, entry: Entry, outcome: Outcome): outcome is HandedBackOutcome {
  if (outcome.kind !== "needs-human" || !isNewQuestion(entry, outcome)) return false;
  return wantedOf({ clones: context.settings.clones, repos: reposOf(entry) }).some((repository) => hasDecisions(context, repository));
}

/**
 * A question the board could read, one a decision may answer, asked for the first time by a run with an agent to tell. The run `entry` stopped with `reason` under `escalation`; `unreadable` marks an outcome the board could not read.
 */
const isNewQuestion = (entry: Entry, { reason, escalation, unreadable }: HandedBackOutcome): boolean =>
  unreadable !== true && isDecidable(escalation) && hasAgentToTell(entry) && entry.autoAnswer?.question !== reason.trim();

/**
 * What the accepted decisions say to the run's question: the answer to send, the park with the files that could not be relied on, or null when no decision is about it. A lookup that fails says so and is null.
 * @param context the pool
 * @param entry the run
 * @param outcome the question it stopped on
 */
export async function answerFromDecisions(context: PoolContext, entry: Entry, outcome: HandedBackOutcome): Promise<Settled | null> {
  const looked = await attemptAsync(() => lookedUp(context, entry, outcome));
  if (looked.ok) return looked.value;
  log(`${entry.ticket.key}: the project decisions could not be read (${messageOf(looked.error)})`);
  return null;
}

async function lookedUp({ settings, now, source }: PoolContext, entry: Entry, { reason }: HandedBackOutcome): Promise<Settled | null> {
  const found = await decisionFor({ clones: settings.clones, repos: reposOf(entry), labels: (entry.ticket.labels ?? []).map(({ name }) => name), today: new Date(now()).toISOString().slice(0, 10),
    question: bareQuestion(reason), about: entry.ticket.description ?? "", log });
  if (found.kind === "unusable") return { unused: found.unused };
  if (found.kind !== "answered") return null;
  const ticket = await source.read(entry.ticket.key);
  return ticket === null || hasTicketAnswer(ticket.description, bareQuestion(reason)) ? null : answeredBy(found.match);
}

/**
 * The decision as the answer the run is sent, marked as automatic with the decision file as its source. PURE. The match's `decision`, the `share` of words the two questions have in common, and the file's `url`.
 */
function answeredBy({ decision, share, url }: Match): Answered {
  const answer = decision.body.replaceAll(/^#{1,6}[ \t]+(.*)$/gm, "$1:");
  const source = { label: `project decision ${decision.id} (${decision.path}, settled on ${decision.source})`, ...(url !== undefined && { url }) };
  return { answered: { answer, confidence: share, sources: [source] }, how: "Answered automatically from an accepted project decision." };
}
