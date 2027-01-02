/** The fields of a run that the runs made from it carry on. */
import type { Entry } from "./queue-entry.types.ts";

/**
 * The fields a review round carries from the run it continues, its `continues` (HEY-225), the ticket text it was briefed with, its paths, pull request files, partial declaration and what its pull requests declared, merged plan steps, the open step it is stacked on (`stepBase`, A11-557), the plan's step count, the After-merge lines listed and posted, the heads its red checks and the merge queue's removals were answered at, when its CI count began and what its next round is told of the ticket's CI spend (A11-261), and the next step a conflict round holds back (A11-286), and the `fallbacks` the board took (A11-490), and the rounds started on each finding (`findingRounds`, HEY-83): only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
export const carriedFields = (fields: Pick<Entry, "competition" | "continues" | "findingRounds" | "fallbacks" | "outcomeRun" | "brokenBlockers" | "regionPaths" | "overlapStack" | "pushed" | "conflictRounds" | "conflictBase" | "blockAsked" | "opened" | "autoAnswer" | "capPlans" | "freeRounds" | "standoff" | "plannedWith" | "paths" | "stepPaths" | "plannedRepo" | "projectRepo" | "hasNoProjectRepo" | "pullFiles" | "partial" | "declared" | "partialOverruled" | "steps" | "stepBase" | "planSteps" | "afterMerge" | "afterMergePosted" | "afterMergePassedOver" | "stackBase" | "checkHeads" | "queueHeads" | "briefedAgainst" | "boardRecords" | "ciSince" | "ciTold" | "afterRound">) => ({ ...carriedPlanFields(fields), ...carriedStepFields(fields), ...carriedTailFields(fields), ...(fields.competition && { competition: fields.competition }) });

/**
 * The first thirteen fields a review round carries: the ticket text it was briefed with, the board's own entries in it, its paths, pull request files, the partial declaration and what its pull requests declared, and the merged plan steps. Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedPlanFields(fields: Pick<Entry, "briefedAgainst" | "boardRecords" | "paths" | "stepPaths" | "plannedRepo" | "projectRepo" | "hasNoProjectRepo" | "pullFiles" | "partial" | "declared" | "partialOverruled" | "steps" | "stepBase" | "planSteps">) {
  const { briefedAgainst, boardRecords, paths, stepPaths, plannedRepo, projectRepo, hasNoProjectRepo, pullFiles, partial, declared, partialOverruled, steps, stepBase, planSteps } = fields;
  return {
    ...(briefedAgainst && { briefedAgainst }), ...(boardRecords && { boardRecords }), ...(paths && { paths }), ...(stepPaths && { stepPaths }), ...(plannedRepo !== undefined && { plannedRepo }), ...(projectRepo !== undefined && { projectRepo }), ...(hasNoProjectRepo && { hasNoProjectRepo }), ...(pullFiles && { pullFiles }),
    ...(partial !== undefined && { partial }), ...(declared && { declared }), ...(partialOverruled && { partialOverruled }), ...(steps && { steps }), ...(stepBase && { stepBase }), ...(planSteps !== undefined && { planSteps }),
  };
}

/**
 * The next twelve fields a review round carries: the After-merge lines listed and posted, the heads its red checks and the merge queue's removals were answered at, when its CI count began and what its next round is told of the ticket's CI spend (A11-261), the plan it was written with and its round caps. Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedStepFields(fields: Pick<Entry, "afterMerge" | "afterMergePosted" | "afterMergePassedOver" | "stackBase" | "checkHeads" | "queueHeads" | "ciSince" | "ciTold" | "afterRound" | "standoff" | "plannedWith" | "capPlans" | "freeRounds">) {
  const { afterMerge, afterMergePosted, afterMergePassedOver, stackBase, checkHeads, queueHeads, ciSince, ciTold, afterRound, standoff, plannedWith, capPlans, freeRounds } = fields;
  return {
    ...(afterMerge && { afterMerge }), ...(afterMergePosted && { afterMergePosted }), ...(afterMergePassedOver && { afterMergePassedOver }), ...(stackBase && { stackBase }), ...(checkHeads && { checkHeads }), ...(queueHeads && { queueHeads }),
    ...(ciSince !== undefined && { ciSince }), ...(ciTold && { ciTold }), ...(afterRound && { afterRound }), ...(standoff && { standoff }), ...(plannedWith && { plannedWith }),
    ...(capPlans !== undefined && { capPlans }), ...(freeRounds !== undefined && { freeRounds }),
  };
}

/**
 * The last fields a review round carries: the next step a conflict round holds back (A11-286), its outcome record and the steps it broke on, the region and overlap stacks, the `fallbacks` the board took (A11-490), the rounds started on each finding (`findingRounds`, HEY-83) and its `continues` (HEY-225). Only those the run has set. PURE.
 * @param fields the run's fields, as the entry holds them
 */
function carriedTailFields(fields: Pick<Entry, "continues" | "blockAsked" | "opened" | "outcomeRun" | "brokenBlockers" | "regionPaths" | "overlapStack" | "pushed" | "conflictRounds" | "conflictBase" | "fallbacks" | "findingRounds" | "autoAnswer">) {
  const { autoAnswer, continues, blockAsked, opened, outcomeRun, brokenBlockers, regionPaths, overlapStack, pushed, conflictRounds, conflictBase, fallbacks, findingRounds } = fields;
  return {
    ...(blockAsked && { blockAsked }), ...(opened && { opened }),
    ...(outcomeRun && { outcomeRun }), ...(brokenBlockers && { brokenBlockers }), ...(regionPaths && { regionPaths }), ...(overlapStack && { overlapStack }), ...(pushed && { pushed }), ...(conflictRounds && { conflictRounds }), ...(conflictBase && { conflictBase }),
    ...(fallbacks && { fallbacks }), ...(findingRounds && { findingRounds }), ...(continues && { continues }),
    ...(autoAnswer?.pull && { autoAnswer }),
  };
}
