/** Writes what a merged pull request of a blocker found to a file under the ticket's folder, cut to the size of a plan file. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { MergedFindings } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import { BLOCKERS_DIR } from "../brief-text/brief-ticket-text.ts";
import { PLAN_FILE_BYTES } from "../pool-settle/pool-outcome.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import type { FindingsSave } from "./findings-file.types.ts";

/** The most a findings file holds, as a plan file's: a pull request body past it is cut, and the file says so. */
const FINDINGS_FILE_BYTES = PLAN_FILE_BYTES;

/**
 * `owner/repo` of a pull request's address, or the address when it is not one. PURE.
 * @param url the pull request's address
 */
const repositoryOfPull = (url: string): string => /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(url)?.[1] ?? url;

/**
 * Save what a pull request found under the ticket's folder, capped at 1 MB with the cap said in the file. Returns the path.
 * @param where the ticket, the blocker and the pull request that was read
 * @param where.ctx the pool's context
 * @param where.key the ticket's key
 * @param where.blocker the blocker's key
 * @param where.url the pull request's address
 * @param where.found what the pull request found
 */
export function saveFindings({ ctx: context, key, blocker, url, found }: FindingsSave): string {
  const directory = join(ticketDirectory(context.settings, key), BLOCKERS_DIR);
  mkdirSync(directory, { recursive: true });
  const path = join(directory, `${blocker}-${repositoryOfPull(url).replace("/", "-")}-${found.number}.md`);
  const text = findingsMarkdown(blocker, url, found);
  const note = "\n(cut: the rest of this pull request's findings do not fit in 1 MB)\n";
  writeFileSync(path, Buffer.byteLength(text) > FINDINGS_FILE_BYTES ? `${Buffer.from(text).subarray(0, FINDINGS_FILE_BYTES - note.length).toString("utf8")}${note}` : text);
  return path;
}

/**
 * The findings file's text: the pull request's title and address, its body, the markdown files that could not be read, and each section it added. The unread files come before the sections, so the cut cannot remove them. PURE.
 * @param blocker the blocker's key
 * @param url the pull request's address
 * @param found what the pull request found
 */
function findingsMarkdown(blocker: string, url: string, found: MergedFindings): string {
  const sections = found.sections.map(({ file, heading, text }) => `### \`${file}\`: ${heading.replace(/^#+\s*/, "")}\n\n${text}`).join("\n\n");
  return `# What ${blocker}'s pull request found

${found.title} (#${found.number})

${url}

## The pull request's body

${found.body.trim() || "(no body)"}

${unreadMarkdown(found.unread)}## The sections it added

${sections || (found.unread === undefined ? "(it added no markdown section)" : "(no section could be read)")}
`;
}

/** What the findings file says of `unread`, the markdown files the host gave no text of, or nothing when it gave every one. PURE. */
function unreadMarkdown(unread: MergedFindings["unread"]): string {
  if (unread === undefined) return "";
  return `## Markdown files that could not be read

GitHub left out the text of these files. They may hold findings: read them in the repository.

${unread.map((file) => `- ${file}`).join("\n")}

`;
}
