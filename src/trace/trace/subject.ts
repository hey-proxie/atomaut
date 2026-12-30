/**
 * What a number is about: the rows and pull requests it names, read from GitHub.
 */

import { presentFields } from "../../lib/received.ts";
import { everyItemShaped, isShaped } from "../../lib/shaped.ts";
import { rowsClosedBy } from "../../readings/wakes-per-row.ts";
import { ghApi } from "../github-reads/github-budget.ts";
import type { IssueReply } from "../github-reads/github-events.types.ts";
import { LIST_MAX_PAGES,pagedList } from "../github-reads/github-merged-reads/listings.ts";
import type { CrossReference, GhApiReader, GhFailure,PullsClosingRead, RowSubjects } from "./subject.types.ts";

/**
 * What `number` is about, by `gh api` on the REST pool: when it is a pull request, the rows it closes; when it is a row, itself; and in both cases every pull request
 * that closes one of those rows. A call that fails THROWS: an empty answer from a failed call would print a trace that silently lacks the standing leads' turns.
 * `gh` is `gh api <args>` parsed; a parameter so a test can hand it a fixture.
 * @param number the row or pull request number
 * @param rowRepository the repository of the rows, as owner/name
 * @param gh the reader of gh api answers
 */
export function resolveSubject(number: number, rowRepository: string, gh: GhApiReader = ghApi): RowSubjects {
  const pull = askPull(number, rowRepository, gh);
  const rows = pull ? rowsClosedBy(pull.body ?? "", rowRepository) : [number];
  const prs = new Set(pull ? [number] : []);
  const closing = rows.flatMap((row) => pullsClosing({ row, rowRepo: rowRepository, gh }));
  for (const found of closing) prs.add(found);
  return { rows, prs: [...prs] };
}

/**
 * The pull requests of `rowRepo` whose body closes `row`, from the row's own timeline: a pull request that names a row leaves a `cross-referenced` event on it, carrying the pull request
 * and its body. This is the row's timeline, a REST list on the `core` pool, where the search API (30 calls a minute per user) is not used. A mention that closes nothing, or closes another
 * repository's row, is not a link, and a pull request of another repository is not read under `rowRepo`.
 * @param asked the row, the repository it lives in, and the gh reader
 * @param asked.row the row whose timeline is read
 * @param asked.rowRepo the repository of the row, as owner/name
 * @param asked.gh the reader of gh api answers
 */
function pullsClosing({ row, rowRepo, gh }: PullsClosingRead): number[] {
  const { items, reached } = pagedList({ gh, path: `repos/${rowRepo}/issues/${row}/timeline` });
  if (!reached) throw new Error(`gh api repos/${rowRepo}/issues/${row}/timeline: more than ${LIST_MAX_PAGES} pages; refusing to name the pull requests of a row on part of its timeline`);
  const sources = everyItemShaped<CrossReference>(items, `the timeline of ${rowRepo}#${row}`).flatMap((event) => closingSourceOf(event, rowRepo));
  return sources.filter((issue) => rowsClosedBy(issue.body ?? "", rowRepo).includes(row)).map((issue) => issue.number);
}

/**
 * The pull request of `rowRepo` a timeline event names, in an array of one, or none when the event names none.
 * @param event one event of the row's timeline
 * @param rowRepository the repository of the row, as owner/name
 */
function closingSourceOf(event: CrossReference, rowRepository: string) {
  const issue = event.event === "cross-referenced" ? event.source?.issue : undefined;
  return issue?.pull_request && String(issue.repository_url).endsWith(`/repos/${rowRepository}`) ? [issue] : [];
}

/**
 * The pull request numbered `number`, or `null` on a 404 (it is a row); any other failure throws.
 * @param number the number asked about
 * @param rowRepository the repository of the rows, as owner/name
 * @param gh the reader of gh api answers
 */
function askPull(number: number, rowRepository: string, gh: GhApiReader) {
  try {
    const reply = gh([`repos/${rowRepository}/pulls/${number}`]);
    return isShaped<IssueReply>(reply) ? presentFields<IssueReply>(reply) : null;
  } catch (error) {
    if (!/404|Not Found/.test(String((error as GhFailure).stderr ?? error))) throw error;
    return null;
  }
}
