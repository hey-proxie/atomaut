import type { OnboardStepDeps as OnboardStepDependencies } from "../../src/plugins/manifest.ts";

/** Whether a terminal is there for an onboard step, and whether a profile answered it. */
export type StepFlags = { interactive: boolean; answered: boolean };

/** The dependencies an onboard step is given in a test, with the questions it asked recorded. */
export type RecordedStepDependencies = OnboardStepDependencies & { asked: string[] };
