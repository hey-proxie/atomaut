/**
 * Nothing here, and nothing in ticket mode, deletes a branch: a closed pull request's branch is kept, and `refs/pull/<n>/head` keeps its commits fetchable even when a person deletes it.
 */
import type { ClosedCommit, ClosedWork } from "../../plugins/contracts/code-host.types.ts";

/** The folder under a ticket's own, `closed-pulls`, that holds one `.md` (the list a person and the brief read) and one `.json` (the record) for each closed pull request. */
export const CLOSED_PULLS_DIR = "closed-pulls";

/** The most files the comment lists: the record's `.md` holds them all. */
export const COMMENT_FILES = 300;

/** What the board kept of a closed pull request: its unique work, or that it had none. A pull request closed without merging can hold work no other branch has, so its unique commits are kept. `posted` is true once the comment is on the ticket. */
export type ClosedWorkRecord =
  | Readonly<{ kind: "unique"; posted?: boolean } & ClosedWork>
  | Readonly<{ kind: "none"; posted?: boolean; number: number; url: string; base: string; branch: string; head: string }>;

const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
const isCommits = (value: unknown): boolean => Array.isArray(value) && value.every((commit: Partial<ClosedCommit> | null) => typeof commit?.sha === "string" && typeof commit.subject === "string");

/** Whether `value` is a record the sweep wrote: of a known kind, naming its pull request, and a unique one with its commits and files. PURE. */
export function isClosedWorkRecord(value: unknown): value is ClosedWorkRecord {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<Record<keyof Extract<ClosedWorkRecord, { kind: "unique" }>, unknown>>;
  if (!Number.isInteger(record.number)) return false;
  if (record.kind === "none") return true;
  return record.kind === "unique" && isCommits(record.commits) && isStrings(record.files) && typeof record.url === "string" && typeof record.branch === "string" && typeof record.base === "string" && typeof record.head === "string";
}

/**
 * The record of a pull request's closed work: unique when its compare found a commit ahead of its base, and none when everything it held is on the base. PURE.
 * @param work the pull request's closed work, as the code host's compare gives it
 */
export const recordOf = (work: ClosedWork): ClosedWorkRecord => (work.commits.length > 0 ? { kind: "unique", ...work }
  : { kind: "none", number: work.number, url: work.url, base: work.base, branch: work.branch, head: work.head });

/**
 * The name a pull request's record files share, safe in a path: `<owner>-<repo>-<number>`. PURE.
 * @param url the pull request's address on the code host
 */
export const recordName = (url: string): string => {
  const named = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/.exec(url);
  return (named === null ? url : `${named[1]}-${named[2]}-${named[3]}`).replace(/[^A-Za-z0-9._-]+/g, "-");
};

/**
 * `owner/repo` of a pull request's address, or null when it is not one. PURE.
 * @param url the pull request's address on the code host
 */
const repositoryOf = (url: string): string | null => /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(url)?.[1] ?? null;

/**
 * The line that fetches a pull request's commits even when its branch is gone: GitHub keeps `refs/pull/<n>/head` for every pull request. PURE.
 * @param work the closed work, for its pull request number and address
 * @param work.number the pull request's number
 * @param work.url the pull request's address on the code host
 */
const fetchLine = ({ number, url }: Pick<ClosedWork, "number" | "url">): string => {
  const repository = repositoryOf(url);
  return `git fetch origin pull/${number}/head${repository === null ? "" : ` (in a clone of ${repository})`}`;
};

const commitLine = ({ sha, subject }: ClosedCommit): string => `- \`${sha}\` ${subject}`;

/**
 * The files, as a list. PURE.
 * @param files the files the pull request changes
 * @param limit the most files to list
 */
const fileLines = (files: readonly string[], limit: number): string[] => [...files.slice(0, limit).map((file) => `- \`${file}\``), ...(files.length > limit ? [`- and ${files.length - limit} more`] : [])];

/**
 * The words that say a list of files is a part, or an empty string for a complete one. PURE.
 * @param work the closed work whose file list may be partial
 */
const partial = (work: ClosedWork): string => (work.filesComplete ? "" : "\n\nThe code host's compare stopped at its file cap, so this list of files is a part of what the pull request changed.");

/**
 * The title of the comment, which is also the heading of the `.md` record. PURE.
 * @param work the closed work, for its pull request number and base branch
 */
export const closedWorkTitle = (work: Pick<ClosedWork, "number" | "base">): string => `Closed pull request #${work.number}: work not on ${work.base}`;

/**
 * The identity of the pull request in the comment and the record: its address, its branch and its head. PURE.
 * @param work the closed work whose address, branch and head it names
 */
const identity = (work: ClosedWork): string => `${work.url}\n\nBranch: \`${work.branch}\` (kept: the board never deletes it)\nHead: \`${work.head}\`\nTo fetch the commits even if the branch is deleted: \`${fetchLine(work)}\``;

/**
 * The comment for a closed pull request whose compare finds nothing ahead of its base. PURE.
 * @param work the closed work with nothing ahead of its base
 */
export const noUniqueWorkComment = (work: ClosedWork): string => `Closed pull request #${work.number}: no unique work, everything it held is on ${work.base}\n\n${work.url}\n\nBranch: \`${work.branch}\` (kept)\nHead: \`${work.head}\`\n`;

/**
 * The comment a record is posted as. PURE.
 * @param record the record to post
 */
export const commentOf = (record: ClosedWorkRecord): string => (record.kind === "unique" ? closedWorkComment(record)
  : noUniqueWorkComment({ ...record, commits: [], files: [], filesComplete: true }));

/**
 * The comment that lists a closed pull request's unique work on its ticket: every commit by its full SHA, then the files, at most {@link COMMENT_FILES}. PURE.
 * @param work the closed pull request's unique work
 */
export function closedWorkComment(work: ClosedWork): string {
  return `${closedWorkTitle(work)}\n\n${identity(work)}\n\n### Commits not on ${work.base} (${work.commits.length})\n\n${work.commits.map(commitLine).join("\n")}\n\n### Files they change (${work.files.length})\n\n${fileLines(work.files, COMMENT_FILES).join("\n")}${partial(work)}\n`;
}

/**
 * The record's `.md`: what a person and the next run's brief read, with every file, whatever the comment cut. PURE.
 * @param record the record to write as the `.md`
 */
export function closedWorkMarkdown(record: ClosedWorkRecord): string {
  if (record.kind === "none") return commentOf(record);
  return `# ${closedWorkTitle(record)}\n\n${identity(record)}\n\n## Commits not on ${record.base} (${record.commits.length})\n\n${record.commits.map(commitLine).join("\n")}\n\n## Files they change (${record.files.length})\n\n${fileLines(record.files, record.files.length).join("\n")}${partial(record)}\n`;
}
