/**
 * The words of a draft (HEY-642): its title, body, changeset and Acceptance file. The repository is public, so they hold counts, ticket keys and figures, and no text of a ticket, a review or a
 * lesson, nor the hypothesis, which a model may have written from one. PURE.
 */
import { createHash } from "node:crypto";

import { acceptanceFileForBranch } from "../../../specs/acceptance-file.ts";
import type { Comparison } from "../../../ticket-eval/verdict.types.ts";
import { LIMITATIONS } from "../proposal-text.ts";
import type { Added, Qualified } from "./publish.types.ts";

export const TITLE = "fix(brief): add one passage to the worker's brief against a repeated problem";
/** What holds the brief, which the draft's Acceptance runs. */
export const ACCEPTANCE_COMMAND = "node_modules/.bin/rstest run --config scripts/rstest/rstest.config.ts src/ticket-mode/worker-files/worker-brief.test.ts";

const digest = (text: string, length: number): string => createHash("sha256").update(text).digest("hex").slice(0, length);

/** The start of every branch a draft for the problem `fingerprint` is opened from. */
export const problemBranches = (fingerprint: string): string => `improve/${digest(fingerprint, 8)}-`;

/** The branch of the patch `patchHash` on the problem `fingerprint`: the same for a second try, so it finds the first one's. */
export const branchOf = (fingerprint: string, patchHash: string): string => `${problemBranches(fingerprint)}${patchHash.slice(0, 12)}`;

/** The files the draft opened from `branch` adds: its changeset and its Acceptance file. */
export function addedFiles(branch: string): Added[] {
  const changeset = `---\n"atomaut": patch\n---\n\nThe worker's brief gains one passage, proposed by \`atomaut improve\` against a repeated problem and tried on held-out cases.\n`;
  const acceptance = ["The worker's brief gains one passage, and its tests pass with it.", "", "Acceptance:", "", "```bash", ACCEPTANCE_COMMAND, "```", ""].join("\n");
  return [{ path: `.changeset/${branch.replace("/", "-")}.md`, text: changeset }, { path: acceptanceFileForBranch(branch), text: acceptance }];
}

/** The problem of `fingerprint`, in words. A lesson is named as one and no more: its id holds a repository's name, which may be private. */
const problemName = (fingerprint: string): string => (fingerprint.startsWith("lesson:") ? "a daily lesson" : `\`${fingerprint}\``);

/** The body of the draft of a qualified `proposal`, judged again by `comparison`. */
export function draftBody({ proposal, comparison }: Qualified): string {
  const { problem, evidence, costUsd } = proposal;
  return [
    "Draft-because: an improvement proposal from `atomaut improve`, for a person to read before it is reviewed or merged",
    "Closes: none — an improvement proposal, of no ticket",
    "\n## What changed\n\nOne passage is added to the worker's brief. Nothing is removed or reworded.",
    `\n## Evidence\n\n${problemName(problem.fingerprint)}, in ${problem.tickets} tickets of the ranked period. Tickets on record that showed it, none of which was a case: ${evidence.join(", ")}.`,
    `\n## Results\n\n${resultsText(comparison)}\n\nCost: ${costUsd === null ? "unknown" : `$${costUsd.toFixed(2)}`}.`,
    `\n## Limitations\n\n${LIMITATIONS.map((line) => `- ${line}`).join("\n")}`,
    "\n## Rollback\n\nRevert its one commit with GitHub's Revert button, whose line the board counts as a rollback.\n",
  ].join("\n");
}

function resultsText({ pairs, evidence, totals }: Comparison): string {
  const { baseline, candidate } = totals.quality;
  return `Live trials on ${pairs.length} paired holdout cases: ${evidence.wins} better, ${evidence.losses} worse, sign test p = ${evidence.p.toFixed(4)}. Pass rate ${share(baseline)} unchanged, ${share(candidate)} with the passage.`;
}

const share = (quality: number | null): string => (quality === null ? "unknown" : `${Math.round(quality * 100)}%`);
