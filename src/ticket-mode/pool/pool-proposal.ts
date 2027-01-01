// @ts-check
/**
 * After a person answers a run, their answer is proposed as a project decision for the repositories that keep decisions. Nothing here fails the answer.
 */
import { attemptAsync } from "../../lib/attempt.ts";
import { repositoryOf } from "../board-view/waits-on.ts";
import { guidanceSourceOf } from "../guidance/git-source.ts";
import { wantedOf } from "../guidance/guidance-text.ts";
import { dropExpired } from "../guidance/proposal-store.ts";
import { proposeDecision } from "../guidance/proposals.ts";
import type { Answering } from "../guidance/proposals.types.ts";
import { bareQuestion } from "../guidance/repeated-question.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { PoolContext } from "./pool-context.types.ts";
import type { Said } from "./pool-proposal.types.ts";
import { log, messageOf } from "./pool-state.ts";

/**
 * Deletes the proposals over their time, beside the pass and not waited for.
 * @param context the pool
 * @param context.settings the host's settings, which name its state directory
 * @param context.now the clock
 */
export function dropExpiredProposals({ settings, now }: PoolContext): void {
  void dropExpired(settings.stateDir, now()).catch((error: unknown) => log(`the expired proposals were not deleted (${messageOf(error)})`));
}

/**
 * Proposes what the person said on the run `entry`, as it was when they answered.
 * @param context the pool
 * @param entry the run they answered
 * @param said the question and their answer
 */
export async function proposeFromAnswer(context: PoolContext, entry: Entry, said: Said): Promise<void> {
  const proposed = await attemptAsync(() => proposeForEach(context, entry, said));
  if (!proposed.ok) log(`${entry.ticket.key}: its answer was not proposed as a project decision (${messageOf(proposed.error)})`);
}

async function proposeForEach(context: PoolContext, entry: Entry, said: Said): Promise<void> {
  const repositories = wantedOf({ clones: context.settings.clones, repos: [repositoryOf(entry), ...entry.repos] });
  for (const repository of repositories) await proposeFor(context, repository, answeringOf(context, entry, said));
}

async function proposeFor({ settings }: PoolContext, repository: string, answering: Omit<Answering, "repo">): Promise<void> {
  const source = await guidanceSourceOf(settings.clones[repository], log);
  const proposed = source === null ? null : await proposeDecision(source, { ...answering, repo: repository });
  if (proposed !== null) log(`${answering.ticket}: its answer is proposed as the project decision ${proposed.id}; see \`atomaut guidance proposals\``);
}

/**
 * The answer as it is proposed. An answer that overrules an automatic one is to a question whose escalation the board does not hold. Takes the state directory from `settings`, the time from `now`, the run's `ticket` and `outcome`, and the `question` and `answer` given.
 */
function answeringOf({ settings, now }: PoolContext, { ticket, outcome }: Entry, { question, answer }: Said): Omit<Answering, "repo"> {
  const at = now();
  const escalation = outcome?.kind === "needs-human" ? outcome.escalation : undefined;
  return { stateDir: settings.stateDir, ticket: ticket.key, url: ticket.url, question: bareQuestion(question), answer: answer.trim(), ...(escalation !== undefined && { escalation }), today: new Date(at).toISOString().slice(0, 10), now: at };
}
