/**
 * THE PUBLISH PROTOCOL: the brief a publish run is given, and the reading of the outcome it writes. It is a leaf on purpose: these helpers must not reach `worker-files.ts` or `pool-outcome.ts`, and `plugins/handed-to-plugins/publishing-helpers-reach.test.ts` fails if they do.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { PUBLISHED_FILE } from "../../plugins/contracts/publisher.ts";
import { OUTCOME_FILE, outcomeExamples } from "../ticket-source/outcome.ts";
import { MISSING_SKILL, WORKER_STALLING_COMMANDS } from "./brief-common.ts";
import { instructionText } from "./instruction-text.ts";
import type { PublishedLinksFile, PublishResult, PublishRun } from "./publish-protocol.types.ts";

/**
 * A publish run's brief, as markdown: post the pull requests a person chose with this machine's instruction, and write down the messages it
 * posted. `run` is the host file's `tickets.publish.run`, with the pull requests, one per line, and the run's folder filled in.
 * @param given what the brief is made for
 * @param given.dir the run's folder, where the messages file and the outcome go
 * @param given.prs the pull requests the person chose
 * @param given.run the host's publish instruction, with the pull requests and the folder filled in
 */
export function publishBriefText({ dir: directory, prs, run }: PublishRun): string {
  const urls = prs.map(({ url }) => url);
  return `${publishHeadingText(urls)}\n\n${publishInstructionsText(urls, directory, run)}\n\n${publishFilesText(directory)}`;
}

function publishHeadingText(urls: readonly string[]): string {
  return `# Publish ${urls.length} pull request${urls.length === 1 ? "" : "s"}

You are an unattended publisher. A person chose these pull requests on the board and pressed Publish. Nobody will answer a question.

${urls.map((url) => `- ${url}`).join("\n")}`;
}

function publishInstructionsText(urls: readonly string[], directory: string, run: string): string {
  return `## What to do

${instructionText(run, { prs: urls.join("\n"), dir: directory })}

Post each pull request once. Change no code, and open, edit or merge no pull request.

${MISSING_SKILL}

${WORKER_STALLING_COMMANDS}`;
}

function publishFilesText(directory: string): string {
  return `## The files you write

Write \`${directory}/${PUBLISHED_FILE}\` once the messages are posted, with the web address of each message you posted:

\`\`\`json
{ "links": ["<message url>"] }
\`\`\`

${publishOutcomeText(directory)}`;
}

function publishOutcomeText(directory: string): string {
  return `Then write \`${directory}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

\`\`\`json
${outcomeExamples(["published"])}
{ "kind": "needs-human", "reason": "<why the messages could not be posted, which the board shows as the run's failure>" }
\`\`\`
`;
}

/**
 * How a publish run ended, from its outcome file's text and the links file in `dir` beside it, which this reads: the messages it posted, or why
 * it failed. A `published` outcome needs the links file, a list of web addresses, which may be empty.
 * @param outcomeText the text of the outcome file
 * @param directory the run's folder, where the links file is
 */
export function publishResult(outcomeText: string, directory: string): PublishResult {
  const outcome = outcomeOf(outcomeText);
  if (outcome === null || typeof outcome !== "object") return { failure: `its outcome file could not be read: ${outcomeText.slice(0, 200)}` };
  if (outcome.kind === "needs-human") return { failure: String(outcome.reason ?? "it handed the run back") };
  if (outcome.kind !== "published") return { failure: `it wrote the outcome ${JSON.stringify(outcome.kind)}, which a publish run cannot end on` };
  const path = join(directory, PUBLISHED_FILE);
  const links = linksOf(path);
  if (links !== null) return { links };
  return { failure: `it wrote published, but ${path} does not hold { "links": ["https://..."] }` };
}

function outcomeOf(outcomeText: string): Record<string, unknown> | null {
  try {
    return JSON.parse(outcomeText) as Record<string, unknown> | null;
  } catch {
    return null;
  }
}

function linksOf(path: string): readonly string[] | null {
  try {
    const links = (JSON.parse(readFileSync(path, "utf8")) as PublishedLinksFile).links;
    return Array.isArray(links) && links.every((link) => typeof link === "string" && /^https:\/\/\S+$/.test(link)) ? links : null;
  } catch {
    return null;
  }
}
