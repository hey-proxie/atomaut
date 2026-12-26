import type { emptyCanaryState } from "../../org-health/fleet-build-readings.ts";

/** A pull request as the chain-wait fixtures hand it over: any fields the gate reads. */
export type PullRequestFixture = Record<string, unknown>;

/** The inputs of one tick of the chain-wait entry point, as these tests make them. */
export type ChainWaitTickInput = {
  prs: PullRequestFixture[];
  stateDir: string;
  minutes: number;
  state?: ReturnType<typeof emptyCanaryState>;
};
