/** The parts of a workflow `ci-end-run.test.ts` reads. */
export interface EndRunJob {
  needs?: string | string[];
  if?: string;
  steps?: { run?: string }[];
}

export interface EndRunWorkflow {
  jobs: Record<string, EndRunJob>;
}
