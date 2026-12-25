/** The claims Octo STS reads from a job's token, which the policy's three patterns are matched against. */
export type MintClaims = { sub: string; job_workflow_ref: string; event_name: string };
