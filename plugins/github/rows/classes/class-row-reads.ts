import type { LabelledRead, RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";
import type { ClosedClassRowRead, ClosedRowTitled, CommitLoginRead, LabelledOpenRow, LabelledRowRead, MergedPullRead } from "../../../../src/plugins/contracts/code-host-rows-classes.types.ts";

/** What `gh` is asked to keep of each row: the raw `issues` listing carries every body, which no caller of this file reads. */
const CLOSED_ROW_PROJECTION = "[.[] | {number, state, closed_at, title, pull_request: (.pull_request != null), labels: [.labels[].name]}]";
const TITLED_ROW_PROJECTION = "[.[] | {number, state, pull_request: (.pull_request != null), title, labels: [.labels[].name]}]";
const COMMIT_LOGIN_PROJECTION = '.[] | [.sha, (.author.login // "")] | @tsv';
const LABELLED_ROW_SELECT = "number title state closedAt";
const MERGED_PULL_SELECT = "number title body author{login}";

/**
 * The newest-updated closed rows of `repo`, `perPage` of them, as the issues endpoint lists them (pull requests included); `extra` narrows the listing.
 * @param repo the repository, as owner/name
 * @param perPage how many rows one listing takes
 * @param request the arguments that narrow the listing, and the projection
 * @param request.extra the arguments that narrow the listing
 * @param request.projection the `jq` filter that keeps what each row carries
 */
const closedListingArgs = (repo: string, perPage: number, { extra, projection }: { extra: readonly string[]; projection: string }): string[] =>
  ["api", "--method", "GET", `repos/${repo}/issues`, "-f", "state=closed", "-f", "sort=updated", "-f", "direction=desc", "-f", `per_page=${perPage}`, ...extra, "--jq", projection];

const isStrings = (labels: unknown[]): string[] => labels.filter((label): label is string => typeof label === "string");

/**
 * The closed rows of a class label, or of every label when none is named, read through `run`. One entry that is not a row (no number, no labels) makes the whole answer null, not a listing with that entry dropped.
 * @param request the repository, the class label, how many rows to take and the runner
 * @param request.repo the repository, as owner/name
 * @param request.classLabel the class label, or null for any label
 * @param request.perPage how many rows one listing takes
 * @param request.run runs a `gh` call and returns its text
 */
export function closedClassRowsOf({ repo, classLabel, perPage, run }: { repo: string; classLabel: string | null; perPage: number; run: RowsRun }): ClosedClassRowRead[] | null {
  const text = run(closedListingArgs(repo, perPage, { extra: classLabel === null ? [] : ["-f", `labels=${classLabel}`], projection: CLOSED_ROW_PROJECTION }));
  const entries = jsonOrNull(text);
  if (!Array.isArray(entries)) return null;
  if (entries.some((entry) => typeof entry?.number !== "number" || !Array.isArray(entry.labels))) return null;
  return entries.filter((entry) => entry.pull_request !== true && entry.state === "closed").map((entry) => {
    const closedAt = Date.parse(entry.closed_at);
    return { number: entry.number, title: entry.title, closedAt: Number.isFinite(closedAt) ? closedAt : null, labels: isStrings(entry.labels) };
  });
}

/**
 * `text` parsed, or `null` when it is not JSON.
 * @param text the text `gh` printed
 */
function jsonOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export function closedRowsTitledOf({ repo, perPage, run }: { repo: string; perPage: number; run: RowsRun }): ClosedRowTitled[] | null {
  const entries = JSON.parse(run(closedListingArgs(repo, perPage, { extra: [], projection: TITLED_ROW_PROJECTION })));
  if (!Array.isArray(entries)) return null;
  return entries.filter((entry) => entry?.state === "closed" && entry.pull_request !== true && typeof entry.number === "number" && typeof entry.title === "string" && Array.isArray(entry.labels))
    .map((entry) => ({ number: entry.number, title: entry.title, labels: isStrings(entry.labels) }));
}

/**
 * The rows of `label` in both states, the open ones first, through the plugin's own read of rows by label (`read`). A read that is not a list THROWS there.
 * @param read the plugin's own read of rows by label
 * @param request the label, the repository and the runner
 * @param request.repo the repository, as owner/name
 * @param request.label the label the rows carry
 * @param request.run runs a `gh` call and returns its text
 */
export function labelledRowsOf(read: (ask: LabelledRead) => any[], { repo, label, run }: { repo: string; label: string; run: RowsRun }): LabelledRowRead[] {
  const asked = { label, select: LABELLED_ROW_SELECT, repo, run };
  return [...read({ ...asked, state: "OPEN" }), ...read({ ...asked, state: "CLOSED" })]
    .map((row) => ({ number: row.number, title: row.title, state: row.state, closedAt: row.closedAt ?? null }));
}

export function mainCommitLoginsSince({ repo, since, run }: { repo: string; since: Date; run: RowsRun }): CommitLoginRead[] {
  const raw = run(["api", "--paginate", `repos/${repo}/commits?sha=main&since=${since.toISOString()}&per_page=100`, "--jq", COMMIT_LOGIN_PROJECTION]);
  return raw.split("\n").filter(Boolean).map((line) => {
    const [sha, login] = line.split("\t");
    return { sha, login: login || null };
  });
}

/**
 * The merged pull requests since a day, through the plugin's own read of merged pull requests (`read`): a window longer than `maxPages` pages THROWS there, it is never cut.
 * @param read the plugin's own read of merged pull requests
 * @param request the repository, the start of the window, its page limit and the runner
 * @param request.repo the repository, as owner/name
 * @param request.since the start of the window
 * @param request.maxPages the most pages the window may take
 * @param request.run runs a `gh` call and returns its text
 */
export function mergedPullsSince(read: (request: { repo: string; select: string; run: RowsRun; window: { since: string; maxPages: number } }) => Record<string, unknown>[],
  { repo, since, maxPages, run }: { repo: string; since: Date; maxPages: number; run: RowsRun }): MergedPullRead[] {
  const merged = read({ repo, select: MERGED_PULL_SELECT, run, window: { since: since.toISOString().slice(0, 10), maxPages } }) as unknown as { number: number; author: { login?: string } | null; title: string; body: string }[];
  return merged.map((pull) => ({ number: pull.number, author: pull.author?.login ?? null, title: pull.title, body: pull.body ?? "" }));
}

/**
 * The flags that narrow a listing to one label. This listing is search-backed (`gh issue list --label`) and is kept as the nightly firing always sent it: moving it to a connection is separate work, and the walk that holds other readers to a connection does not count it as a regression.
 * @param label the label the listing is narrowed to
 */
const labelFlags = (label: string): string[] => ["--label", label];

export function openRowsCarryingLabel({ repo, label, limit, run }: { repo: string; label: string; limit: number; run: RowsRun }): LabelledOpenRow[] {
  return JSON.parse(run(["issue", "list", "--repo", repo, "--state", "open", ...labelFlags(label), "--json", "number,comments", "--limit", String(limit)]));
}
