/** The words and files of a proposal (HEY-642): what was tried and why, what it showed, what it does not show, what it cost and how it is undone. PURE. */
import type { Comparison } from "../../ticket-eval/verdict.types.ts";
import type { Proposal } from "./propose.types.ts";

export const LIMITATIONS = [
  "The problem's figures are associations, not causes.",
  "Only the worker's brief is exercised: the evaluation says nothing of the reviewer, the hooks or a skill.",
  "Each use of the holdout set wears it, and a change can come to fit it.",
  "Added text can argue with a rule already in the brief, which only a person reading it can catch.",
];

/** `proposal.md`: the hypothesis, evidence, paired results, limitations, costs and rollback of `proposal`, judged by `comparison`, null when no trial ran. */
export function proposalText(proposal: Proposal, comparison: Comparison | null): string {
  return [...triedText(proposal), ...shownText(proposal, comparison)].join("\n");
}

/** What was tried and why: the `id`, `problem`, `hypothesis`, `mode`, `verdict`, `reason`, `evidence`, `base`, `path`, `writer` and `candidate` of a proposal. */
function triedText({ id, problem, hypothesis, mode, verdict, reason, evidence, base, path, writer, candidate }: Proposal): string[] {
  const passage = writer === "model" ? "one passage a model wrote, with the hypothesis," : "one passage";
  return [
    `# Proposal ${id}: ${problem.label}`,
    `\nVerdict: **${verdict}** (${reason}), ${mode} run.${mode === "live" ? "" : " A simulated run measures nothing."}`,
    `\n## Hypothesis\n\n${hypothesis || "None was given."}`,
    `\n## Evidence\n\n\`${problem.fingerprint}\` in ${problem.tickets} tickets of the ranked period. Tickets on record that showed it, none of which is a case here: ${evidence.join(", ")}.`,
    `\n## Change\n\n${candidate === null ? `No patch was made to \`${path}\` at ${base}.` : `\`patch.diff\` adds ${passage} to \`${path}\` at ${base}.`}`,
  ];
}

/** What it showed on its `cases`, what it does not show, what it cost (`costUsd`) and how it is undone, judged by `comparison`. */
function shownText({ cases, costUsd }: Proposal, comparison: Comparison | null): string[] {
  return [
    `\n## Paired results\n\n${pairedText(comparison, cases.length)}`,
    `\n## Limitations\n\n${LIMITATIONS.map((line) => `- ${line}`).join("\n")}`,
    `\n## Costs\n\n${costUsd === null ? "Unknown: a trial or the model did not say what it cost." : `$${costUsd.toFixed(2)}`}`,
    `\n## Rollback\n\nNothing was changed outside this folder. Once the change is merged, revert its one commit with GitHub's Revert button, whose line the board counts as a rollback.\n`,
  ];
}

function pairedText(comparison: Comparison | null, cases: number): string {
  if (comparison === null) return `No trial ran. Holdout cases free of the evidence: ${cases}.`;
  const rows = comparison.pairs.map(({ case: name, baseline, candidate }) => `| ${name} | ${share(baseline.quality)} | ${share(candidate.quality)} |`);
  return ["| case | unchanged | with the passage |", "| --- | --- | --- |", ...rows, "", `\`report.md\` holds the whole comparison. Inconclusive cases: ${comparison.unpaired.length}.`].join("\n");
}

const share = (quality: number): string => `${Math.round(quality * 100)}%`;
