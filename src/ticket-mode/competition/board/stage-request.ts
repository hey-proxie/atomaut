/** What the board asks a stage to build. */
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { attemptAsync } from "../../../lib/attempt.ts";
import { currentStepOf } from "../../board-view/steps/plan-steps.ts";
import { repositoryOf } from "../../board-view/waits-on.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { runChoice } from "../../pool/pool-state.ts";
import { ticketNow } from "../../pool-prepare/pool-prepare/ticket-now.ts";
import { defaultBranchFrom } from "../../pull-opening/pr-base-rule.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { StageRequest } from "../stage.types.ts";

/** The plan step the run `entry` is on, 1 for a ticket with none. PURE. */
export const stepOf = (entry: Entry): number => currentStepOf(entry) ?? 1;

/**
 * What the stage of a run is asked to build, with the ticket's files downloaded into its folder.
 * @param context the pool
 * @param entry the run, which names one repository
 * @param folder the competition's folder
 */
export async function requestOf(context: PoolContext, entry: Entry, folder: string): Promise<StageRequest> {
  const repository = repositoryOf(entry) as string;
  const clone = cloneOf(context, repository);
  const ticket = await ticketNow(context, entry.ticket);
  const files = join(folder, "files");
  await mkdir(files, { recursive: true });
  const { model, effort } = runChoice(context, entry);
  return { version: 1, step: currentStepOf(entry), repository, clone, folder, model, effort, ticket: askedTicket(ticket, currentStepOf(entry)),
    base: await defaultBranchIn(context, clone), attachments: await context.source.download(ticket, files) };
}

function cloneOf({ settings }: PoolContext, repository: string): string {
  const clone = settings.clones[repository];
  if (clone === undefined) throw new Error(`${repository} has no clone on this machine`);
  return clone;
}

function askedTicket({ key, title, description, branch }: Entry["ticket"], step: number | null): StageRequest["ticket"] {
  const only = step === null ? "" : `\n\nBuild step ${step} of the plan only, and nothing of another step.`;
  return { key, title, description: `${description}${only}`, branch };
}

async function defaultBranchIn({ deps }: PoolContext, clone: string): Promise<string> {
  const named = await attemptAsync(() => deps.git(clone, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]));
  return defaultBranchFrom(named.ok ? named.value : null);
}
