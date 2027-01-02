/**
 * What a brief says of a competition: the planner is offered the strategy line, and the ordinary worker is given the winner's patch.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { attempt } from "../../../lib/attempt.ts";
import { jsonOf } from "../../../ticket-eval/fields.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { Result } from "../competition.types.ts";
import { readRecord } from "../record.ts";
import type { Base } from "../stage.types.ts";
import type { Competed, WinnerResult } from "./board.types.ts";
import { BASE_FILE, RECORD_FILE } from "./folder-files.ts";

/** Offered to a planner only while the setting is on. */
export const STRATEGY_RULE = "This board can build a hard ticket twice and publish the better build. It costs at least twice as much, so leave it for work that is ambiguous, high-risk or has failed before, in one repository. To ask for it, give the plan the line `**Strategy:** competitive -- <reason>` on a line of its own. Without that line the ticket is built once.";

/**
 * Whether a planner of the pool `context` is offered the strategy line.
 * @param context the pool
 */
export async function isStrategyOffered(context: PoolContext): Promise<boolean> {
  const settings = await context.deps.competition?.setting();
  return settings?.enabled === true;
}

/**
 * The work brief's section on the competition this run had, or nothing when it had none for the step it is on.
 * @param competed what the run keeps of its competition
 * @param step the plan step the run is on
 */
export async function competitionText(competed: Competed | undefined, step: number): Promise<string> {
  if (competed === undefined || competed.step !== step) return "";
  const result = resultIn(competed.folder);
  if (result?.kind === "winner") return winnerText(competed.folder, result);
  return result?.kind === "person" ? unresolvedText(result.reason) : "";
}

/** The result the record in `folder` holds, or null when it holds none or cannot be read. */
function resultIn(folder: string): Result | null {
  const read = attempt(() => readRecord(join(folder, RECORD_FILE), 0).result);
  return read.ok ? read.value : null;
}

async function winnerText(folder: string, { patch, reason }: WinnerResult): Promise<string> {
  const path = join(folder, BASE_FILE);
  const { sha } = jsonOf(await readFile(path, "utf8"), path) as Base;
  return `## Start from the winning build

Two builds of this ticket competed, and one won (${reason}). Its change is the patch \`${patch}\`, made against commit \`${sha}\`. Winning is not an approval: check the change against the ticket as if it were your own, and correct what is wrong.

If your branch already holds this patch, do not apply it again: carry on from the branch. Otherwise:

${winnerSteps(sha, patch)}

`;
}

/** The commands that bring the patch at `patch`, made on commit `sha`, into the ticket's branch. PURE. */
const winnerSteps = (sha: string, patch: string): string => `Make your worktree as below, commit anything left in it, and then run these in it, in order. The patch is committed on the commit it was made against and merged from there, so nothing merged since is undone:

1. \`git switch --detach ${sha}\`
2. \`git apply --index ${patch}\`
3. \`git commit -m "feat: the winning build"\`
4. \`winner=$(git rev-parse HEAD) && git switch - && git merge --no-edit "$winner"\`
5. \`git fetch origin && git merge --no-edit origin/HEAD\`

Solve a conflict as you would any. Never force-push.`;

const unresolvedText = (reason: string): string => `## An earlier competition of two builds named no winner

${reason}. Use one of its patches only if a Decision on the ticket names it.

`;
