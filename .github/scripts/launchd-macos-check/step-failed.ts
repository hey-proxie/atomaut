/**
 * The error a step of the launchd check throws when the step did not hold: its sentence is the verdict when it is the first failure.
 */
export class StepFailed extends Error {}
