// @ts-check
/**
 * Stage 2 and the proofs of stage 3 (HEY-675): each batch judged by a session of its own, and what would close a note checked by the board.
 */
import { judgementsIn } from "./answers.ts";
import { batchFile } from "./batch-file.ts";
import { inTurn } from "./in-turn.ts";
import { judgePrompt } from "./prompts.ts";
import { checkProof, UNASKED } from "./proof.ts";
import type { Judged, RunContext } from "./run.types.ts";
import type { Judgement, Note } from "./triage.types.ts";

/**
 * Batch `at` judged and its proofs checked. A session that gave no list judges none of it, so its notes stay waiting.
 * @param context the run
 * @param context.ask what the run is asked
 * @param context.seams how it reaches sessions and the code
 * @param context.budget its dollars
 * @param context.folder the folder the sessions read
 * @param batch the batch's notes
 * @param at its place among the batches, from 0
 */
export async function judgeBatch({ ask, seams, budget, folder }: RunContext, batch: readonly Note[], at: number): Promise<Judged> {
  const ids = batch.map(({ id }) => id);
  const prompt = judgePrompt(ask.goal, batchFile(at), ask.repositories.map(({ slug }) => slug));
  const reply = await budget.spend((maxUsd) => seams.judge(prompt, folder, maxUsd));
  const answer = judgementsIn(reply.text, ids);
  if (answer === null) return { verdicts: [], unjudged: ids, failures: [`${batchFile(at)}: ${reply.error ?? "the session answered no list"}`] };
  const byId = new Map(answer.judgements.map((each) => [each.id, each]));
  const proofs = { repositories: ask.repositories, seams, mergedBefore: ask.mergedBefore };
  const verdicts = await inTurn(ids, (id) => checkProof(proofs, byId.get(id) ?? unanswered(id)));
  const unasked = verdicts.filter(({ refused }) => refused?.startsWith(UNASKED) === true).length;
  return { verdicts, unjudged: [], failures: faultsOf(batchFile(at), { "entries of the answer were refused": answer.refused, "notes got no verdict": ids.length - byId.size, "proofs could not be checked, as the code host gave no answer": unasked }) };
}

/** What a batch's `file` says went wrong with an answer that was a list: each of `counts` that is not nothing, in its words. */
const faultsOf = (file: string, counts: Readonly<Record<string, number>>): string[] =>
  Object.entries(counts).flatMap(([words, count]) => (count === 0 ? [] : `${file}: ${count} ${words}`));

const unanswered = (id: string): Judgement => ({ id, verdict: "unsure", impact: "The session gave no verdict on it.", importance: "medium" });
