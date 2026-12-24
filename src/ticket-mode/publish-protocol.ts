/**
 * THE PUBLISH PROTOCOL: the brief a publish run is given, and the reading of the outcome it writes. It is a leaf on purpose: these helpers must not reach `worker-files.ts` or `pool-outcome.ts`, and `plugins/publishing-helpers-reach.test.ts` fails if they do.
 */
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { PUBLISHED_FILE } from "../plugins/contracts/publisher.ts";
import { MISSING_SKILL, STALLING_COMMANDS } from "./brief-common.ts";
import { instructionText } from "./instruction-text.ts";
import { OUTCOME_FILE, outcomeExamples } from "./outcome.ts";
import type { PullRequest } from "./queue/queue-entries-and-outcomes.ts";

/**
 * A publish run's brief, as markdown: post the pull requests a person chose with this machine's instruction, and write down the messages it
 * posted. `run` is the host file's `tickets.publish.run`, with the pull requests, one per line, and the run's folder filled in.
 * @param given what the brief is made for
 * @param given.dir the run's folder, where the messages file and the outcome go
 * @param given.prs the pull requests the person chose
 * @param given.run the host's publish instruction, with the pull requests and the folder filled in
 */
export function publishBriefText({ dir, prs, run }: { dir: string; prs: readonly PullRequest[]; run: string }): string {
  const urls = prs.map(({ url }) => url);
  return `# Publish ${urls.length} pull request${urls.length === 1 ? "" : "s"}

You are an unattended publisher. A person chose these pull requests on the board and pressed Publish. Nobody will answer a question.

${urls.map((url) => `- ${url}`).join("\n")}

## What to do

${instructionText(run, { prs: urls.join("\n"), dir })}

Post each pull request once. Change no code, and open, edit or merge no pull request.

${MISSING_SKILL}

${STALLING_COMMANDS}

## The files you write

Write \`${dir}/${PUBLISHED_FILE}\` once the messages are posted, with the web address of each message you posted:

\`\`\`json
{ "links": ["<message url>"] }
\`\`\`

Then write \`${dir}/${OUTCOME_FILE}\` as the last thing you do, with exactly one of:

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
 * @param dir the run's folder, where the links file is
 */
export function publishResult(outcomeText: string, dir: string): Readonly<{ links: readonly string[] } | { failure: string }> {
  let outcome: Record<string, unknown> | null = null;
  try {
    outcome = JSON.parse(outcomeText) as Record<string, unknown> | null;
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // reported below
  }
  if (outcome === null || typeof outcome !== "object") return { failure: `its outcome file could not be read: ${outcomeText.slice(0, 200)}` };
  if (outcome.kind === "needs-human") return { failure: String(outcome.reason ?? "it handed the run back") };
  if (outcome.kind !== "published") return { failure: `it wrote the outcome ${JSON.stringify(outcome.kind)}, which a publish run cannot end on` };
  const path = join(dir, PUBLISHED_FILE);
  try {
    const links = (JSON.parse(readFileSync(path, "utf8")) as { links?: unknown }).links;
    if (Array.isArray(links) && links.every((link) => typeof link === "string" && /^https:\/\/\S+$/.test(link))) return { links };
  } catch {
    // eslint-disable-next-line clean-code-book/ai-no-inline-comments -- an empty catch gives its reason (no-empty)
    // falls through to the refusal below
  }
  return { failure: `it wrote published, but ${path} does not hold { "links": ["https://..."] }` };
}
