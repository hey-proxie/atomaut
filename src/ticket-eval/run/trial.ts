/**
 * One trial: a fresh folder holding a copy of the task tree, the arm's own brief, the builder, and then the checks. Everything that runs code of the tree runs in the sandbox, and nothing
 * outside it reads the tree the builder left.
 */
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { OUTCOME_FILE } from "../../ticket-mode/ticket-source/outcome.ts";
import type { Trial } from "../results.types.ts";
import { layOut, writeBrief } from "./box.ts";
import { outsideFolder } from "./builders.ts";
import { removeTree } from "./leftovers.ts";
import type { Box, Built, OutcomeKind, RunContext, TrialAsk, Worked } from "./run.types.ts";
import { score } from "./score.ts";

/**
 * Runs one trial and answers its row of the results. Its folder is removed when it ends.
 * @param ask the case, the arm and the dollars it may spend
 * @param context what every trial of the run shares
 */
export async function runTrial(ask: TrialAsk, context: RunContext): Promise<Trial> {
  const box = join(context.work, "trials", nameOfTrial(ask));
  const started = context.host.now();
  try {
    const worked = await work(layOut(box, ask, context), ask, context);
    return rowOf(ask, worked, context.host.now() - started);
  } finally {
    removeTree(box);
    removeTree(outsideFolder(box));
  }
}

const nameOfTrial = ({ ready, armName, trial }: TrialAsk): string => `${ready.input.key}-${armName}-${trial}`;

function rowOf({ ready, armName, trial }: TrialAsk, { judged, built, interventions }: Worked, wallMs: number): Trial {
  return {
    case: ready.input.key, arm: armName, trial, ...judged, taskCommit: ready.commit, interventions, wallMs,
    tokens: built === null ? null : built.tokens, costUsd: built === null ? null : built.costUsd,
  };
}

/** The brief, the builder and then the checks of `ask`, in the trial's folder `place`, with what `context` holds. */
async function work(place: Box, ask: TrialAsk, context: RunContext): Promise<Worked> {
  const refused = await writeBrief(place, ask, context);
  if (refused !== null) return { judged: { outcome: "crashed", reason: refused, checks: {} }, built: null, interventions: null };
  const built = await context.builder({ box: place.box, wall: place.wall, timeoutMs: ask.ready.input.trialMinutes * 60_000, maxUsd: ask.maxUsd });
  keepLog(context, nameOfTrial(ask), built);
  const interventions = interventionsIn(place.ticket);
  if (built.end !== "done") return { judged: { outcome: built.end, reason: built.reason, checks: {} }, built, interventions };
  return { judged: await score(place, ask.ready, context), built, interventions };
}

function keepLog({ logs }: RunContext, name: string, built: Built): void {
  writeFileSync(join(logs, `${name}.json`), `${JSON.stringify(built, null, 2)}\n`, { mode: 0o600 });
}

/** 1 when the builder ended its run asking for a person, by the outcome file in `ticket`, else 0. A link is not followed: the builder wrote this folder. */
function interventionsIn(ticket: string): number {
  const path = join(ticket, OUTCOME_FILE);
  try {
    return lstatSync(path).isFile() && (JSON.parse(readFileSync(path, "utf8")) as OutcomeKind).kind === "needs-human" ? 1 : 0;
  } catch {
    return 0;
  }
}
