// @ts-check
/**
 * The one note each pull request of a finished run shows after the sweeps of restacks, follows and stack merges, and the conflict round they start.
 */

import type { PoolContext } from "../../pool/pool-context.types.ts";
import { update } from "../../pool/pool-state.ts";
import { startStackConflictRound } from "../../pool-watch/feedback-watch/feedback-rounds.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import { recordRetargets } from "../../queue/queue-transitions.ts";
import { isRestackProblemNote } from "../../stacked-pulls/stack-restack.ts";
import { sweepFollows, sweepRestacks } from "../restack-notes.ts";
import { sweepStackMerges } from "../stack-merge-notes.ts";
import type { DecidedNotes, DecisionRecording, NoteDecisionRequest, NotesRecording, StackFacts, SweepNotes } from "./retarget-notes.types.ts";

/**
 * The notes of a finished run decided and recorded, and the conflict round its feedback starts. The sweeps wait on GitHub without holding the loop (A11-282), and a person's Respond, Retry or Remove may have landed meanwhile, so `entry` is the run as it is now.
 * @param context the pool's context
 * @param entry the finished run
 * @param where the sweeps' inputs and the notes recorded before
 * @param where.urls the run's open pull requests
 * @param where.found the stack members found for the run
 * @param where.bases the notes the base sweep decided
 * @param where.previous the notes recorded before
 * @param where.sayCannotRestack says once that the code host cannot restack
 */
export async function decideAndRecordNotes(context: PoolContext, entry: Entry, { urls, found, bases, previous, sayCannotRestack }: DecisionRecording): Promise<void> {
  const decision = await decideNotes(context, entry, { urls, found, bases, sayCannotRestack });
  recordNotes(context, entry, { notes: decision.notes, previous });
  if (decision.feedback.length > 0) startStackConflictRound(context, entry.ticket.key, { feedback: decision.feedback.join("\n"), on: decision.conflicts });
}

/**
 * The notes a run's pull requests show, after the sweeps of their restacks, follows and stack merges, in that order. Each sweep leaves out what the one before it decided, and the round a conflict starts is the one those sweeps found.
 * @param context the pool's context
 * @param entry the finished run
 * @param where the sweeps' inputs
 * @param where.urls the run's open pull requests
 * @param where.found the stack members found for the run
 * @param where.bases the notes the base sweep decided
 * @param where.sayCannotRestack says once that the code host cannot restack
 */
async function decideNotes(context: PoolContext, entry: Entry, { urls, found, bases, sayCannotRestack }: NoteDecisionRequest): Promise<DecidedNotes> {
  const facts: StackFacts = new Map();
  const restacks = await sweepRestacks(context, entry, { urls, bases, facts, found, sayCannotRestack });
  const decided = new Set([...Object.keys(bases), ...restacks.moved]);
  const follows = await sweepFollows(context, entry, { urls, members: found, skip: decided, facts });
  const merges = await sweepStackMerges(context, entry, { urls, skip: new Set([...decided, ...follows.moved]), facts });
  return {
    notes: noteOf(urls, { bases, restacks: restacks.notes, follows: follows.notes, merges }),
    feedback: [...restacks.feedback, ...follows.feedback],
    conflicts: { ...restacks.conflicts, ...follows.conflicts },
  };
}

/**
 * Records the notes a run's pull requests show, when they changed from `previous`.
 * @param context the pool's context
 * @param entry the finished run
 * @param where the notes and the notes recorded before
 * @param where.notes the notes now
 * @param where.previous the notes recorded before
 */
function recordNotes(context: PoolContext, entry: Entry, { notes, previous }: NotesRecording): void {
  const next = Object.keys(notes).length === 0 ? undefined : notes;
  if (JSON.stringify(next ?? {}) !== JSON.stringify(previous)) update(context, (queue) => recordRetargets(queue, entry.ticket.key, next));
}

/** The one note each of `urls` shows, in the order of what it needs first: its base (`bases`), a restack that conflicts or was refused (`restacks`), a follow that did (`follows`), its stack merge (`merges`), then that it was restacked. PURE.
 * @param urls the run's open pull requests
 * @param where the notes each sweep decided
 * @param where.bases the notes of the base sweep
 * @param where.restacks the notes of the restack sweep
 * @param where.follows the notes of the follow sweep
 * @param where.merges the notes of the stack merge sweep
 */
function noteOf(urls: readonly string[], { bases, restacks, follows, merges }: SweepNotes): Record<string, string> {
  const notes: Record<string, string> = { ...bases };
  for (const url of urls) {
    const note = noteFor(url, { bases, restacks, follows, merges });
    if (note !== undefined) notes[url] = note;
  }
  return notes;
}

function noteFor(url: string, { bases, restacks, follows, merges }: SweepNotes): string | undefined {
  const restack = restacks[url];
  return bases[url] ?? (restack !== undefined && isRestackProblemNote(restack) ? restack : undefined) ?? follows[url] ?? merges[url] ?? restack;
}
