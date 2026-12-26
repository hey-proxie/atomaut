/** The result of one run of the door in the claim tests: its exit status, the `gh` calls it made, and its standard error. */
export interface ClaimDoorRun { status: number | null; calls: string[]; stderr: string }

/** One claim test's door run: the verdict it posts, the instance that posts it, and whether its claim write is made to fail. */
export interface ClaimDoorScenario { verdict: "convinced" | "not-convinced"; instance?: string; failClaim: boolean }

/** The arguments of `runDoor`: a scenario whose claim write may be left out, in which case it is not made to fail. */
export type ClaimDoorRequest = Omit<ClaimDoorScenario, "failClaim"> & { failClaim?: boolean };
