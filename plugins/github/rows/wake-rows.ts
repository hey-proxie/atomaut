/** Each operation THROWS when `gh` refuses, unless its name says `null`: a read that could not be made is never an empty answer. */
import type { LabelEvent, MarkedComment, TierFacts } from "../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { LabelName, RefusedRunFailure, RepositoryRowArguments, RowsRunners } from "./index.types.ts";
import { presentedRows } from "./present-row.ts";
import type { FirstCommentArguments, HomeRowCloseArguments, IssueStateAndLabels, RestArgumentsRead, RowFilingArguments, RowLabelEventArguments, RowMarkerArguments, RowStateArguments, TitleAndComments, WakeRunners } from "./wake-rows.types.ts";

/**
 * The title and the comments of row `number` of `repo`; a missing list of comments is an empty one.
 * @param args the row to read: its repository, number and runner
 * @param args.repo the repository, as owner/name
 * @param args.number the row's number
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function titleAndCommentsOf({ repo, number, run }: RepositoryRowArguments): TitleAndComments {
  const read = JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "title,comments"]));
  return { title: String(read.title ?? ""), comments: Array.isArray(read.comments) ? presentedRows(read.comments) : [] };
}

/**
 * The names of the labels on row `number` of `repo`, or `null` when the answer carries no list of labels.
 * @param args the row to read: its repository, number and runner
 * @param args.repo the repository, as owner/name
 * @param args.number the row's number
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function labelNamesOfRow({ repo, number, run }: RepositoryRowArguments): string[] | null {
  const labels = JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "labels"]))?.labels;
  return Array.isArray(labels) ? labels.map((label: LabelName) => label?.name) : null;
}

/**
 * GitHub's word for the state of row `number` of `repo`, or of the repository the call is aimed at when `repo` is absent.
 * @param args the row to read: its number, optional repository and runner
 * @param args.number the row's number
 * @param args.repo the repository, as owner/name, or none for the one the call is aimed at
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function rowStateOf({ number, repo, run }: RowStateArguments): string {
  const repositoryArguments = repo === undefined ? [] : ["--repo", repo];
  const read = JSON.parse(run(["issue", "view", String(number), ...repositoryArguments, "--json", "state"]));
  return String(read.state);
}

/**
 * The labels, body and title of row `number` of `repo`.
 * @param args the row to read: its repository, number and runner
 * @param args.repo the repository, as owner/name
 * @param args.number the row's number
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function labelsBodyTitleOf({ repo, number, run }: RepositoryRowArguments): TierFacts {
  const read = JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "labels,body,title"]));
  return { labels: (read.labels as LabelName[]).map((label) => label.name), body: String(read.body ?? ""), title: String(read.title ?? "") };
}

/**
 * Closes row `number` of the repository the call is aimed at, leaving `comment` on it.
 * @param args the row to close: its number, the comment and runner
 * @param args.number the row's number
 * @param args.comment the comment left on the row
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function closeHomeRowWithComment({ number, comment, run }: HomeRowCloseArguments): void {
  run(["issue", "close", String(number), "--comment", comment]);
}

/**
 * Files a row carrying every one of `labels` and answers what `gh` printed.
 * @param args the row to file: its title, body, labels and runner
 * @param args.title the row's title
 * @param args.body the row's body
 * @param args.labels the labels the row carries
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function fileRowWithLabels({ title, body, labels, run }: RowFilingArguments): string {
  return run(["issue", "create", "--title", title, "--body", body, ...labels.flatMap((label) => ["--label", label])]);
}

/**
 * The last event that put `label` on row `number` or took it off, or `null` when it never had one.
 * @param args the row and label to read: its number, the label and runner
 * @param args.number the row's number
 * @param args.label the label whose events are read
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function lastLabelEventOf({ number, label, run }: RowLabelEventArguments): LabelEvent | null {
  const events = run(["api", "--paginate", `repos/{owner}/{repo}/issues/${number}/events`, "--jq",
    `.[] | select(.label.name == ${JSON.stringify(label)}) | [.event, .actor.login, .created_at] | @json`]);
  const last = events.split("\n").filter((line) => line.trim() !== "").map((line) => JSON.parse(line)).pop();
  return last === undefined ? null : { event: String(last[0]), at: Date.parse(last[2]), by: String(last[1]) };
}

/**
 * Every comment on row `number` as `{ id, login, at, marked }`, `marked` being "carries `marker`".
 * @param args the row to read: its number, the marker and runner
 * @param args.number the row's number
 * @param args.marker the text a marked comment carries
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function markedCommentsOf({ number, marker, run }: RowMarkerArguments): MarkedComment[] {
  const lines = run(["api", "--paginate", `repos/{owner}/{repo}/issues/${number}/comments`, "--jq",
    `.[] | [.id, .user.login, .created_at, (.body | contains(${JSON.stringify(marker)}))] | @json`]);
  return lines.split("\n").filter((line) => line.trim() !== "").map((line) => {
    const [id, login, at, marked] = JSON.parse(line);
    return { id, login, at: Date.parse(at), marked };
  });
}

/**
 * Whether pull request `number` of `repo` sits in the merge queue: one GraphQL read of its `mergeQueueEntry` (`gh pr view --json` has no such field).
 * @param args the pull request to read: its repository, number and runner
 * @param args.repo the repository, as owner/name
 * @param args.number the pull request's number
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function isPullQueued({ repo, number, run }: RepositoryRowArguments): boolean {
  const [owner, name] = repo.split("/", 2);
  const query = `{repository(owner:${JSON.stringify(owner)},name:${JSON.stringify(name)}){pullRequest(number:${number}){mergeQueueEntry{position}}}}`;
  return run(["api", "graphql", "-f", `query=${query}`, "--jq", ".data.repository.pullRequest.mergeQueueEntry != null"]).trim() === "true";
}

/**
 * `open`, `closed` (a merged pull request is closed too) or `null` for any other word, read through REST so the lookup spends the CORE pool.
 * @param args the pull request to read: its repository, number and runner
 * @param args.repo the repository, as owner/name
 * @param args.number the pull request's number
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function pullStateWordOf({ repo, number, run }: RepositoryRowArguments): "open" | "closed" | null {
  const state = run(["api", `repos/${repo}/pulls/${number}`, "--jq", ".state"]).trim();
  return state === "open" || state === "closed" ? state : null;
}

/**
 * Whether issue or pull request `number` of `repo` is open, and its labels, from GitHub's REST issue read (which answers for both and spends the CORE pool). A reference that does not exist (HTTP 404) is `null`: the
 * caller reads it as closed and held by nobody. Any other refusal THROWS.
 * @param args the reference to read: its repository, number and runner
 * @param args.repo the repository, as owner/name
 * @param args.number the issue's or pull request's number
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function issueStateAndLabelsOf({ repo, number, run }: RepositoryRowArguments): IssueStateAndLabels | null {
  try {
    const read = JSON.parse(run(["api", `repos/${repo}/issues/${number}`, "--jq", "{state, labels: [.labels[].name]}"]));
    return { open: read.state === "open", labels: read.labels as string[] };
  } catch (error) {
    if (/HTTP 404|Not Found/.test(String((error as RefusedRunFailure | undefined)?.stderr ?? (error as RefusedRunFailure | undefined)?.message))) return null;
    throw error;
  }
}

/**
 * When the first comment of row `number` of `repo` whose body starts with `prefix` was made, as GitHub gives it, or `null` when none was.
 * @param args the row to read: its repository, number, prefix, page size and runner
 * @param args.repo the repository, as owner/name
 * @param args.number the row's number
 * @param args.prefix the text a comment's body starts with
 * @param args.pageSize how many comments one page asks for
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function firstCommentTimeStartingWith({ repo, number, prefix, pageSize, run }: FirstCommentArguments): string | null {
  const out = run(["api", "--paginate", `repos/${repo}/issues/${number}/comments?per_page=${pageSize}`, "--jq", `.[] | select(.body | startswith("${prefix}")) | .created_at`]);
  return out.split("\n").find(Boolean) ?? null;
}

/**
 * The answer of `gh api <args>`, parsed as JSON: the REST read a reader that has not moved (the trace's) builds the arguments of.
 * @param request the read: its arguments and runner
 * @param request.args the arguments after `gh api`
 * @param request.run runs `gh` with the arguments and answers what it printed
 */
export function readRestJson({ args, run }: RestArgumentsRead): unknown {
  return JSON.parse(run(["api", ...args]));
}

/** The operations wake reaches without a runner of its own. */
export const wakeRows = {
  titleAndCommentsOf, labelNamesOfRow, rowStateOf, labelsBodyTitleOf, closeHomeRowWithComment, fileRowWithLabels, lastLabelEventOf, markedCommentsOf, isPullQueued, pullStateWordOf, issueStateAndLabelsOf,
  firstCommentTimeStartingWith, readRestJson,
};

/**
 * `gh` as the process's own account, cut at the bound the caller names: the plugin's runner for a caller that hands one on to a reader that has not moved. Absent, the operation is refused.
 * @param runners the runners this code host was built with
 */
export function wakeRunnersOf(runners: RowsRunners): WakeRunners {
  return {
    ownRunWithin: (timeoutMs, options) => {
      if (runners.within === undefined) throw new Error("this code host's rows were built with no runner of their own, so a runner with a bound cannot be made");
      return runners.within(timeoutMs, options);
    },
  };
}
