// @ts-check
/**
 * The lines a card carries of a plan's steps: a step or a pass queued, or running.
 */
import { pullLabel } from "../../pull-label.ts";
import type { ViewEntry } from "../../view-types-and-filters.ts";
import { blockerClearedHead } from "../../waits/blocker-cleared.ts";
import type { RunPass, StepFields, StepOnCard } from "../plan-steps.types.ts";
import { repeatingStepOf } from "./declaration.ts";

/**
 * The line a run queued for the next step carries, `step 1 of 9 merged; step 2 queued`, or null for a run that is no later step. After a step that cleared a `needs-human` blocker it names the merged pull
 * requests instead, `the blocker cleared: a11ign/agent-org #1885 merged; step 2 of 2 queued` (A11-258). PURE.
 * @param merged the steps of the plan's record, in order
 */
export const stepQueuedLine = (merged: readonly StepOnCard[]): string | null => stepLine(merged, "queued");

/**
 * The same line once the run has started, `step 1 of 9 merged; step 2 running`. PURE.
 * @param merged the steps of the plan's record, in order
 */
export const stepRunningLine = (merged: readonly StepOnCard[]): string | null => stepLine(merged, "running");

/** What a step the board counted says of it: the declaration named no step (A11-173). */
const COUNTED_WORDS = "counted by the board: the Partial line named no step";

/** What a card says of a step queued, or running, while the pull request of the step before it, `last`, is still in review (A11-557): it is stacked on it, and that step is open, not merged. `counted` is what the card adds of a step the board counted, and `state` says whether it is queued or running. PURE. */
const stackedStepLine = (last: StepOnCard, counted: string, state: "queued" | "running"): string =>
  `Stacked on step ${last.step} (${(last.prs ?? []).map(pullNumberOf).join(", ")}); step ${last.step} of ${last.of} is open${counted}; step ${last.step + 1} ${state}`;

function stepLine(merged: readonly StepOnCard[], state: "queued" | "running"): string | null {
  const last = merged.at(-1);
  if (last === undefined) return null;
  const counted = last.counted ? ` (${COUNTED_WORDS})` : "";
  if (last.open === true) return stackedStepLine(last, counted, state);
  if (last.cleared === true && last.prs !== undefined && last.prs.length > 0) return `${blockerClearedHead(last.prs.map(pullLabel).join(", "))}${counted}; step ${last.step + 1} of ${last.of} ${state}`;
  return `step ${last.step} of ${last.of} merged${counted}; step ${last.step + 1} ${state}`;
}

/** The line that `run`, a queued or running pass, carries in its `state`, `step 3 repeats: pass 3 queued` (HEY-301), or null for a run that is no pass. PURE. */
export function passLine(run: Pick<StepFields, "partial" | "continues">, state: "queued" | "running"): string | null {
  const pass = passOfRun(run);
  return pass === null ? null : `step ${pass.step} repeats: pass ${pass.pass} ${state}`;
}

/** The line that `run`, queued or running as a further part of a step (HEY-353), carries in its `state`, `part of step 4 of 4 merged (#15); step 4 queued again`, read off what it `continues`, or null for any other run. PURE. */
export function partLine({ continues }: Pick<ViewEntry, "continues">, state: "queued" | "running"): string | null {
  if (continues?.part === undefined) return null;
  const { prs, part: { step, of } } = continues;
  const lead = prs.length > 1 ? `${prs.length} parts` : "part";
  return `${lead} of step ${step} of ${of} merged (${prs.map(pullNumberOf).join(", ")}); step ${step} ${state} again`;
}

/**
 * The pass of a repeating step a run is (HEY-301), or null when it is none: the one its `partial` names, or else, for a run that declared none, the one the board queued it for (the `remains` of `continues`). A run whose `partial` names something else has
 * moved on from the loop. PURE.
 */
export function passOfRun({ partial, continues }: Pick<StepFields, "partial" | "continues">): RunPass | null {
  const words = partial ?? continues?.remains;
  const pass = words === undefined ? null : repeatingStepOf(words);
  return words === undefined || pass === null ? null : { ...pass, words };
}

/** The number of a pull request, with its hash, as a card names it (`#811`), read off its web address `url`; the address itself when it is no pull request's. PURE. */
export function pullNumberOf(url: string): string {
  const found = /\/pull\/(\d+)\/?$/.exec(url);
  return found === null ? url : `#${found[1]}`;
}
