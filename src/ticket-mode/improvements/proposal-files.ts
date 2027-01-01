/** The files of a proposal's folder (HEY-642): what the attempt was tried with, and what came of it. */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { compareResults } from "../../ticket-eval/compare-results.ts";
import { renderMarkdown } from "../../ticket-eval/report.ts";
import { proposalText } from "./proposal-text.ts";
import type { Judged, Proposal } from "./propose.types.ts";

/** Keeps what the attempt is tried with in `folder`: `planText`, the text of the plan, and the `diff`. */
export function keepTried(folder: string, planText: string, diff: string): void {
  writeFileSync(join(folder, "plan.json"), planText);
  writeFileSync(join(folder, "patch.diff"), diff);
}

/** Keeps `proposal` in `folder`, with the results of `outcome` judged by `plan` when trials ran. */
export function keepProposal(folder: string, proposal: Proposal, { outcome, plan }: Judged): void {
  const comparison = outcome.results === undefined ? null : compareResults(outcome.results, plan);
  if (comparison !== null) {
    writeFileSync(join(folder, "results.json"), `${JSON.stringify(outcome.results, null, 2)}\n`);
    writeFileSync(join(folder, "report.md"), renderMarkdown(comparison));
  }
  writeFileSync(join(folder, "proposal.json"), `${JSON.stringify(proposal, null, 2)}\n`);
  writeFileSync(join(folder, "proposal.md"), proposalText(proposal, comparison));
}
