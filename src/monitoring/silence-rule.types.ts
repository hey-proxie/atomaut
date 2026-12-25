/** The alerting rule of a host that sends no numbers, as its provisioning file writes it. */
export interface Rule {
  noDataState: string;
  execErrState: string;
  labels: Record<string, string>;
  annotations: { summary: string };
  data: { model: { expr?: string; conditions?: { evaluator: { type: string; params: number[] } }[] } }[];
}

/** The part of the alerting file the rule test reads: its groups, and the rules of each. */
export type RuleGroupsFile = { groups: { rules: Rule[] }[] };
