/**
 * Posting the edition as a comment on the report issue: the refusals before it, and whether the day's is already there.
 */

import { gh, HOURS_MS, READ_SET_PATHS, readSetIsNotMain, REPO } from "../board/board-data.ts";
import { editionDay, editionTitle, outsideBoardOn, scheduledRunFindsWorkDone } from "../board/board-discussion.ts";
import { CommandStopError } from "../lib/processes/command-end.ts";
import { rows } from "../plugins/rows.ts";
import type { EditionPostedOptions } from "./edition-posting.types.ts";
import { flag } from "./report-flag.ts";

/** The window a posted edition is looked for in. An edition is one comment per day, and 48 hours reaches back past London's midnight whatever hour the run is. */
const POSTED_LOOKBACK_MS = 48 * HOURS_MS;

export function isReportAlreadyPosted(argv: string[]): boolean {
  const isPost = argv.includes("--post");
  const issueToPost = flag(argv, "--issue");
  const isEditionAlreadyPosted = isPost && issueToPost && scheduledRunFindsWorkDone({ on: outsideBoardOn() }) && editionPosted({ day: editionDay(), issue: issueToPost });
  if (isEditionAlreadyPosted) process.stdout.write(`outside.board: the ${editionDay()} edition is already on issue ${issueToPost}; nothing posted\n`);
  return Boolean(isEditionAlreadyPosted);
}

export function postEdition(argv: string[], body: string): void {
  const dirt = argv.includes("--allow-dirty-read-set") ? null : readSetIsNotMain();
  if (dirt) refuseDirtyPost(dirt);
  const issue = flag(argv, "--issue");
  if (!issue) refuseWithoutIssue();
  rows().commentOnIssue({ repo: REPO, issue, body: postedText(argv, body), run: gh });
  process.stdout.write(`posted to https://github.com/${REPO}/issues/${issue}\n`);
}

function refuseDirtyPost(dirt: string): never {
  throw new CommandStopError("REFUSING to post: the files this report reads out of the working tree are not "
    + "`main`'s, so the edition would quote something nobody has reviewed.\n\n" + dirt
    + "\n\nThe report was NOT posted and no partial edition was published. Commit and merge the read "
    + "set, or pass --allow-dirty-read-set, which posts and says so in the edition itself.\n"
    + "Read set: " + READ_SET_PATHS.join(", "), 3);
}

function refuseWithoutIssue(): never {
  throw new CommandStopError("--post needs --issue=<number>, the board-report issue to comment on. Refusing rather "
    + "than opening a new issue per report: a report per issue is how a board stops being read.", 2);
}

function postedText(argv: string[], body: string): string {
  return argv.includes("--allow-dirty-read-set") && readSetIsNotMain()
    ? body + "\n\n---\n\n**Posted with `--allow-dirty-read-set`.** The files this edition reads out of "
      + "the working tree are not `main`'s, so the gate line and the fleet-hours line above may quote "
      + "something unreviewed. Stated here rather than left for a reader to discover."
    : body;
}

/**
 * Is the day's edition already a comment on the report issue? A failed read answers false: the post that follows uses the same API, so a GitHub that cannot be asked fails there, loudly.
 * A skip on a failed read would publish nothing and call it done.
 * @param given the day, the issue, the render instant and the git-host call
 * @param given.day the edition's day
 * @param given.issue the number of the report issue to look in
 * @param given.now the instant the lookback counts back from
 * @param given.run how the GitHub CLI is called
 */
export function editionPosted({ day, issue, now = new Date(), run = gh }: EditionPostedOptions): boolean {
  const since = new Date(now.getTime() - POSTED_LOOKBACK_MS).toISOString();
  const title = `# ${editionTitle(day)}`;
  try {
    return rows().editionCommentCountOf({ repo: REPO, issue, since, title, run }) > 0;
  } catch {
    return false;
  }
}
