// @ts-check
/**
 * `atomaut guidance proposals`, `accept <id>` and `reject <id>`: what an owner does with a proposed decision.
 */
import { resolve } from "node:path";

import { acceptProposal } from "./accept.ts";
import type { GuidanceAsked } from "./guidance.types.ts";
import type { GuidanceCommand } from "./interview.types.ts";
import { dropProposal, KEPT_DAYS, proposalsIn } from "./proposal-store.ts";
import type { Accepted, Proposal } from "./proposals.types.ts";

/**
 * Says each proposal waiting. `host` names the state directory, read as of `now`, and `say` takes each line.
 */
export async function sayProposals({ host, now, say }: GuidanceCommand): Promise<number> {
  const proposals = await proposalsIn(host().stateDir, now());
  for (const proposal of proposals) say(proposalText(proposal));
  say(proposals.length === 0 ? "No proposed decision is waiting." : `atomaut guidance accept <id> or reject <id>. One not accepted is deleted after ${KEPT_DAYS} days.`);
  return 0;
}

/**
 * One proposal as the list says it. PURE. Says its `id`, `repo`, `question`, `answer` and `sources`, what it `supersedes` and what it `adds` to.
 */
function proposalText({ id, repo, question, answer, sources, supersedes, adds }: Proposal): string {
  const lines = [`${id}  (${repo})`, `  Question: ${question}`, `  Answer: ${answer}`, `  From: ${sources.join(", ")}`];
  if (supersedes.length > 0) lines.push(`  Replaces: ${supersedes.join(", ")}`);
  if (adds !== undefined) lines.push(`  Repeats ${adds}: accepting adds this source to it.`);
  return lines.join("\n");
}

/**
 * Accepts or rejects the proposal the command names; throws when there is none of that id.
 * @param asked the action, the id, and the owner's scope and review date
 * @param command where it runs and what it reads
 * @returns the exit status
 */
export async function decideProposal(asked: GuidanceAsked, command: GuidanceCommand): Promise<number> {
  const { stateDir, clones } = command.host();
  const waiting = await proposalsIn(stateDir, command.now());
  const proposal = waiting.find(({ id }) => id === asked.id);
  if (proposal === undefined) throw new Error(`no proposed decision ${asked.id} is waiting: \`atomaut guidance proposals\` lists them`);
  if (asked.action === "accept") await acceptInto(asked, command, { proposal, clone: clones[proposal.repo] });
  else command.say(`Rejected ${proposal.id}.`);
  await dropProposal(stateDir, proposal.id);
  return 0;
}

/**
 * Writes the proposal into the checkout `--repo` names, else the host file's clone of its repository. The action `asked` for, run from `cwd`: `say` takes what was written of the `proposal`, into `clone` unless `--repo` names a checkout.
 */
async function acceptInto(asked: GuidanceAsked, { cwd, say }: GuidanceCommand, { proposal, clone }: Accepted): Promise<void> {
  const root = asked.repo === undefined ? clone : resolve(cwd, asked.repo);
  if (root === undefined) throw new Error(`the host file names no clone of ${proposal.repo}: name its checkout with --repo`);
  if (asked.reviewBy !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(asked.reviewBy)) throw new Error("--review-by is not a YYYY-MM-DD date");
  const path = await acceptProposal(proposal, { root, paths: asked.paths, labels: asked.labels, reviewBy: asked.reviewBy });
  say(`Wrote ${path} in ${root}. Nothing is committed: read it, then commit and push it. Runs read it from origin's default branch.`);
}
