/** The claims an Octo STS token request carries, which the policy's patterns are matched against. */
export interface MintClaims {
  sub: string;
  job_workflow_ref: string;
  event_name: string;
}
