// @ts-check
/**
 * One triage run (HEY-675), stages 1 to 4: lay out, judge, check, group. It acts on nothing: the result says what the board would close and file.
 */
import { groupsIn } from "./answers.ts";
import { SharedBudget } from "./budget.ts";
import { acceptedGroups, isGroupable } from "./grouping.ts";
import { inTurn } from "./in-turn.ts";
import { judgeBatch } from "./judging.ts";
import { batchesOf, isSerious } from "./notes.ts";
import { groupingPrompt } from "./prompts.ts";
import { checkDuplicates, isClosingVerdict } from "./proof.ts";
import type { Grouped, RunContext } from "./run.types.ts";
import { lookedAgain } from "./second-look.ts";
import type { Checked, LaidOut, Note, Seams, TriageAsk, TriageResult } from "./triage.types.ts";

/**
 * Run triage over the notes of `ask`. REFUSES, before any session, a run with no stated goal, and one whose judging session would not be kept inside its folder.
 * @param ask the notes, the goal, the repositories and the most the run may spend
 * @param seams how the run reaches sessions, the code host and the code
 */
export async function runTriage(ask: TriageAsk, seams: Seams): Promise<TriageResult> {
  if (ask.goal.trim() === "") throw new Error("no goal stated: a project with no goal gets no triage run");
  const batches = batchesOf(ask.notes);
  const laid = await seams.layOut({ batches, repositories: ask.repositories, merged: ask.merged, openTickets: ask.openTickets });
  return triageThenRemove({ ask, seams, folder: laid.folder, budget: new SharedBudget(ask.maxUsd, batches.length + 1), batches }, laid);
}

/** The run of `context` in its folder, which `remove` takes away however it ends. */
async function triageThenRemove(context: RunContext, { remove }: LaidOut): Promise<TriageResult> {
  try {
    return await triageIn(context);
  } finally {
    await remove();
  }
}

/** Judge, check and group the notes in the laid-out folder of `context`. */
async function triageIn(context: RunContext): Promise<TriageResult> {
  await refuseUnconfined(context);
  const { ask, budget, batches } = context;
  const judged = await inTurn(batches, (batch, at) => judgeBatch(context, batch, at));
  const second = await lookedAgain(context, judged.flatMap(({ verdicts }) => verdicts));
  const closing = closingOf(ask.notes, second.verdicts);
  const verdicts = checkDuplicates(second.verdicts, new Set(closing), new Set(ask.openTickets.map(({ key }) => key)));
  const { proposed, failures } = await grouped(context, verdicts);
  const unjudged = judged.flatMap((each) => each.unjudged);
  return { ...acceptedGroups(proposed, ask.notes, verdicts), verdicts, closing, unjudged, failures: [...judged.flatMap((each) => each.failures), ...failures], usd: budget.spent(), readerTokens: second.tokens };
}

/** REFUSES a run whose judging session in the `folder` of the run is not kept inside it, as `seams` probes it. */
async function refuseUnconfined({ seams, folder }: RunContext): Promise<void> {
  if (!(await seams.isConfined(folder))) throw new Error("the judging session is not kept inside its folder, so no note is handed to it");
}

/** The ids the board would close: of `verdicts`, a proven closing one, which the second reader agreed with where its note among `notes` is serious. */
function closingOf(notes: readonly Note[], verdicts: readonly Checked[]): string[] {
  const serious = new Set(notes.filter(isSerious).map(({ id }) => id));
  return verdicts.filter((each) => isClosingVerdict(each) && (!serious.has(each.id) || each.secondLook?.answer === "agrees")).map(({ id }) => id);
}

/** The groups the grouping session proposes for those of `verdicts` that may become tickets, asked through `seams` with what `budget` has left of the run `ask`; no session when there is none. */
async function grouped({ ask, seams, budget }: RunContext, verdicts: readonly Checked[]): Promise<Grouped> {
  const notes = new Map(ask.notes.map((note) => [note.id, note]));
  const judged = verdicts.map((verdict) => ({ note: notes.get(verdict.id) as Note, verdict })).filter(({ note, verdict }) => isGroupable(note, verdict));
  if (judged.length === 0) return { proposed: [], failures: [] };
  const prompt = groupingPrompt({ goal: ask.goal, notes: judged, openTickets: ask.openTickets });
  const reply = await budget.spend((maxUsd) => seams.group(prompt, maxUsd));
  const proposed = groupsIn(reply.text);
  return proposed === null ? { proposed: [], failures: [`grouping: ${reply.error ?? "the session answered no groups"}`] } : { proposed, failures: [] };
}
