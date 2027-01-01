/**
 * Onboard's offer of the guidance interview (HEY-638): at a terminal with no profile, on a machine's first set up, for the repositories that have no `.atomaut/`, with No as the answer enter gives.
 */
import { join } from "node:path";

import { messageOf } from "../../lib/attempt.ts";
import { GUIDANCE_FOLDER } from "../../ticket-mode/guidance/git-source.ts";
import { runInterview } from "../../ticket-mode/guidance/interview.ts";
import { PromptCancelledError } from "../prompts/prompts.ts";
import type { Clone, OfferedRepositories } from "./guidance-offer.types.ts";
import type { Session } from "./run-inputs.types.ts";

/**
 * Asks whether to run the interview, and runs it for each repository chosen. A cancelled or failed interview is said and does not stop onboard.
 * @param offered the host file's clones, the profile the run was given, if any, and whether this is the first set up
 * @param offered.clones the clones by name
 * @param offered.profile `--profile`, which makes the run one nobody is asked in
 * @param offered.isFirstSetUp whether there was no host file: an installation that was set up before is asked nothing new
 * @param dependencies the session's dependencies
 */
export async function offerGuidance({ clones, profile, isFirstSetUp }: OfferedRepositories, dependencies: Session): Promise<void> {
  if (!isFirstSetUp || profile !== undefined || !dependencies.interactive) return;
  const without = Object.entries(clones).filter(([, path]) => dependencies.exists(join(path, ".git")) && !dependencies.exists(join(path, GUIDANCE_FOLDER)));
  if (without.length > 0) await offerFor(without, dependencies);
}

/** Puts the offer for the repositories `without` guidance through the session's `dependencies`, saying how it stopped when it did. */
async function offerFor(without: readonly Clone[], dependencies: Session): Promise<void> {
  try {
    if (await isWanted(without, dependencies)) await interviewEach(without, dependencies);
  } catch (error) {
    sayStopped(error, dependencies);
  }
}

async function isWanted(without: readonly Clone[], { prompts }: Session): Promise<boolean> {
  const names = without.map(([name]) => name).join(", ");
  const verb = without.length === 1 ? "prefers" : "prefer";
  return prompts.confirm({ message: `Answer a short interview about what ${names} ${verb}, for planners, workers and reviewers to read? Every question can be skipped.`, initial: false });
}

function sayStopped(error: unknown, { say }: Session): void {
  if (error instanceof PromptCancelledError) say.note("The interview was stopped. `atomaut guidance interview` runs it again.");
  else say.warning(`the guidance interview stopped: ${messageOf(error)}`, "run `atomaut guidance interview` in the repository");
}

/** Runs the interview in each repository picked from `without`, or in the only one, asking through the session's `dependencies`. */
async function interviewEach(without: readonly Clone[], dependencies: Session): Promise<void> {
  const picked = new Set(await pickedFrom(without, dependencies));
  const chosen = without.filter(([name]) => picked.has(name));
  for (const clone of chosen) await interviewIn(clone, dependencies);
}

async function pickedFrom(without: readonly Clone[], { prompts }: Session): Promise<string[]> {
  if (without.length === 1) return [without[0][0]];
  const choices = without.map(([name]) => ({ value: name, label: name }));
  return prompts.pickMany({ message: "Which repositories?", choices, ticked: [], filter: false, required: false });
}

async function interviewIn([name, root]: Clone, { prompts, say }: Session): Promise<void> {
  say.note(`\n${name} (${root})`);
  await runInterview({ root, prompts, say: (line) => { say.note(line); } });
}
