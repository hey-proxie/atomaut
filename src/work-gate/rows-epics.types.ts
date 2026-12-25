/** An open epic as the gate reads it: its sub-issue counts, its body, its labels and its blockers. */
export interface OpenEpic {
  number?: number;
  title?: string;
  subIssuesSummary?: { total?: number; };
  body?: string;
  labels?: { name?: string; }[];
  blockedBy?: { nodes?: { number?: number; state?: string; }[]; };
}
