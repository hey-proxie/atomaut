/**
 * One pull request's own events.
 */

import { readGithubEvents } from "../github-events.ts";
import type { PullEventsInput } from "./pull-events.types.ts";

/**
 * One pull request's own events, tagged with its repository's short name when it is a keyed repository's (how the store keeps `repo`).
 * @param read the pull request and the repository of the rows
 * @param read.pull the pull request, its number and its repository, as owner/name or its short name
 * @param read.rowRepo the repository of the rows, as owner/name
 * @param read.gh the reader of gh api answers
 */
export function pullEventsOf({ pull, rowRepo, gh }: PullEventsInput) {
  const events = readGithubEvents({ rows: [], prs: [pull.number], repo: pull.repo, gh });
  return pull.repo === rowRepo ? events : events.map((event) => ({ ...event, repo: pull.repo.split("/", 2)[1] }));
}
