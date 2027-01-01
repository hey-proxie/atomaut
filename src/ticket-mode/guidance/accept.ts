// @ts-check
/**
 * Writes an accepted proposal into the owner's checkout. Nothing is committed or pushed, and no file is replaced.
 */
import { appendFile, lstat, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { stringify } from "yaml";

import { attemptAsync } from "../../lib/attempt.ts";
import { decisionOf } from "./decision-file.ts";
import { readDecisions } from "./decisions.ts";
import { folderSourceOf } from "./folder-source.ts";
import { GUIDANCE_FOLDER } from "./git-source.ts";
import type { Acceptance, Proposal } from "./proposals.types.ts";

/** How long an accepted decision is used before it is to be reviewed, unless the owner says. */
const REVIEWED_AFTER_DAYS = 180;

const TITLE_LETTERS = 80;

const DECISIONS = `${GUIDANCE_FOLDER}/decisions`;

/**
 * Puts `proposal` in the checkout: a new decision file, or, for an answer that repeats a decision, its source added to that one.
 * @param proposal what the owner accepts
 * @param acceptance the checkout, and the scope and review date the owner gives
 * @returns the file written, by its path from the root
 */
export async function acceptProposal(proposal: Proposal, acceptance: Acceptance): Promise<string> {
  await refuseLinks(acceptance.root);
  return proposal.adds === undefined ? writeDecision(proposal, acceptance) : addSources(proposal, acceptance.root);
}

/**
 * Refuses a guidance or decisions folder that is not a folder: a link would take the write out of the checkout. `root` is the owner's checkout.
 */
async function refuseLinks(root: string): Promise<void> {
  for (const folder of [GUIDANCE_FOLDER, DECISIONS]) {
    const held = await attemptAsync(() => lstat(join(root, folder)));
    if (held.ok && !held.value.isDirectory()) throw new Error(`${folder} in ${root} is not a folder, so nothing is written there`);
  }
}

async function writeDecision(proposal: Proposal, acceptance: Acceptance): Promise<string> {
  const path = `${DECISIONS}/${proposal.id.toLowerCase()}.md`;
  const text = decisionText(proposal, acceptance);
  decisionOf(path, text);
  await mkdir(join(acceptance.root, DECISIONS), { recursive: true });
  await writeFile(join(acceptance.root, path), text, { flag: "wx" });
  return path;
}

/**
 * The `proposal` as a decision file. PURE. Its scope is the owner's `paths` and `labels`, and it is used until `reviewBy`.
 */
function decisionText(proposal: Proposal, { paths = [], labels = [], reviewBy }: Acceptance): string {
  const { id, question, answer, escalation, sources, date, supersedes } = proposal;
  const scope = { ...(paths.length > 0 && { paths }), ...(labels.length > 0 && { labels }) };
  const fields = { id, title: question.split("\n", 1)[0].slice(0, TITLE_LETTERS), status: "accepted", question, ...(Object.keys(scope).length > 0 && { scope }), ...(escalation !== undefined && { escalation }),
    source: sources[0], "decided-by": "owner", date, "review-by": reviewBy ?? daysAfter(date, REVIEWED_AFTER_DAYS), ...(supersedes.length > 0 && { supersedes }) };
  return `---\n${stringify(fields)}---\n## Decision\n\n${answer.trim()}\n\n## Rationale\n\nThe answer a person gave to this question, on ${sources.join(" and ")}.\n`;
}

const daysAfter = (day: string, days: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

/**
 * Adds the proposal's sources to the decision it repeats, in the checkout. The decision `adds` names is given the `sources` of the answer of `date`, in the checkout at `root`.
 */
async function addSources({ adds, sources, date }: Proposal, root: string): Promise<string> {
  const source = await folderSourceOf(root);
  const { read } = source === null ? { read: [] } : await readDecisions(source);
  const repeated = read.find(({ id }) => id === adds);
  if (repeated === undefined) throw new Error(`${root} has no decision ${adds} to add the source to: bring the checkout up to date, or reject the proposal`);
  await appendFile(join(root, repeated.path), `\n## Also settled in\n\n${sources.map((url) => `- ${url} (${date})`).join("\n")}\n`);
  return repeated.path;
}
