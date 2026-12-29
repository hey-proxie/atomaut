import type { ClosedCommit, ClosedWork } from "../../src/plugins/contracts/code-host/pull-reads.types.ts";
import type { CompareReading, NamedPull, Pull, PullAddressParts, WorkInput, WorkState } from "./closed-work.types.ts";
import type { AsyncGh, Gh } from "./index.types.ts";

/**
 * The most files GitHub's compare lists, on its first page only. A list this long may be cut short, so it is read in part.
 */
export const COMPARE_FILE_CAP = 300;

/** A pull request's address: its repository (`owner/name`) and number. */
const PULL_ADDRESS = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/(\d+)$/;

/** The jq program run on each page of the compare: one line per commit, per file and one for the total, each `<letter> <JSON>`, so no commit message or path is ever split on a separator. */
const COMPARE_PAGE = String.raw`"T \(.total_commits)", (.commits[]? | "C " + ({ sha: .sha, subject: (.commit.message | split("\n")[0]) } | @json)), (.files[]? | "F " + (.filename | @json))`;

/** Whether `value` is non-empty text. */
const isText = (value: unknown): value is string => typeof value === "string" && value !== "";

/**
 * The pull request as `gh pr view` printed it, when it is the pull request numbered `number`, in `state`, and names its base, its branch and its head commit.
 * @param pull the pull request as `gh pr view` printed it
 * @param number the number the pull request must have
 * @param state the state the pull request must be in
 */
const isPullIn = (pull: Pull, number: string, state: WorkState): pull is NamedPull =>
  pull.state === state && pull.number === Number(number) && isText(pull.baseRefName) && isText(pull.headRefName) && isText(pull.headRefOid);

/** The pull request's repository and number when `url` is a pull request's address, else null: the read is not asked. */
const addressOf = (url: string): PullAddressParts | null => {
  const address = PULL_ADDRESS.exec(url);
  return address === null ? null : { repository: address[1], number: address[2] };
};

/** The `gh` arguments that read the pull request at `url`. */
const pullArguments = (url: string): string[] => ["pr", "view", url, "--json", "number,state,baseRefName,headRefName,headRefOid"];

/**
 * The `gh` arguments of the compare of `base` with `head` in `repository`. The head is named by its SHA, not its branch, so the compare still reads after the branch is deleted.
 * @param repository the repository, as `owner/name`
 * @param base the base branch the commits are compared against
 * @param head the head commit's SHA
 */
const compareArguments = (repository: string, base: string, head: string): string[] => ["api", "--paginate", `repos/${repository}/compare/${encodeURI(base)}...${head}?per_page=100`, "--jq", COMPARE_PAGE];

/**
 * WHAT THE CLOSED PULL REQUEST AT `url` STILL HELD, or `null` for "could not ask". A pull request that is open or merged is null, since what it holds is not final or is on its base. A pull request whose compare finds no commit ahead of its base is a
 * {@link ClosedWork} with none, which says "nothing is unique", and is never null. PURE over `gh`.
 */
export function readClosedWork(url: string, gh: Gh): ClosedWork | null {
  try {
    return closedWorkAt(url, gh);
  } catch (error) {
    void error;
    return null;
  }
}

/** What the closed pull request at `url` held, read through `gh`, or null when it is no closed pull request. THROWS for a refused `gh` and for an answer that does not parse. */
function closedWorkAt(url: string, gh: Gh): ClosedWork | null {
  const address = addressOf(url);
  if (address === null) return null;
  const pull = pullIn(gh(pullArguments(url)), address.number, "CLOSED");
  if (pull === null) return null;
  return workIn({ compare: gh(compareArguments(address.repository, pull.baseRefName, pull.headRefOid)), url, number: address.number, pull });
}

/**
 * What the pull request holds, from the text the compare printed, or null when the list is shorter than the compare's own total: a part is no reading of what the pull request held.
 * @param input the arguments of the work: the text the compare printed, the address, the number, and the base branch, branch and head commit of the pull request
 * @param input.compare the text the compare printed, page by page
 * @param input.url the pull request's address
 * @param input.number the pull request's number, as the address gives it
 * @param input.pull the pull request's base branch, its own branch and its head commit
 */
function workIn({ compare, url, number, pull }: WorkInput): ClosedWork | null {
  const compared = readCompare(compare);
  if (!Number.isSafeInteger(compared.total) || compared.commits.length !== compared.total) return null;
  return { number: Number(number), url, base: pull.baseRefName, branch: pull.headRefName, head: pull.headRefOid, commits: compared.commits, files: compared.files, filesComplete: compared.files.length < COMPARE_FILE_CAP };
}

/**
 * The compare's answer, line by line: its commits and files without repeats, and the total it counted. THROWS for a line that is none of the three kinds.
 * A compare with no total line is no reading: an empty answer must never read as "nothing is ahead".
 * @param text the compare's answer, one `<letter> <JSON>` line per commit, file or total
 */
function readCompare(text: string): CompareReading {
  const commits = new Map<string, ClosedCommit>();
  const files = new Set<string>();
  let total = NaN;
  const lines = text.split("\n").filter((each) => each !== "");
  for (const line of lines) {
    if (line.startsWith("T ")) total = Number(line.slice(2));
    else takeCompareLine(line, commits, files);
  }
  return { commits: commits.values().toArray(), files: [...files], total };
}

function takeCompareLine(line: string, commits: Map<string, ClosedCommit>, files: Set<string>): void {
  const body = line.slice(2);
  if (line.startsWith("C ")) {
    const commit: ClosedCommit = JSON.parse(body);
    commits.set(commit.sha, commit);
  } else if (line.startsWith("F ")) files.add(JSON.parse(body));
  else throw new Error(`a line of the compare is none of a total, a commit or a file: ${line}`);
}

/** The pull request `text` is, with its branch names and head, or null when it is not a pull request numbered `number`, in `state`, that names them. */
function pullIn(text: string, number: string, state: WorkState): NamedPull | null {
  const pull: Pull = JSON.parse(text);
  return isPullIn(pull, number, state) ? pull : null;
}

/**
 * {@link readClosedWork} without holding the process still.
 * @param url the closed pull request's address
 * @param gh the asynchronous `gh`, which the read runs through
 */
export const readClosedWorkAsync = (url: string, gh: AsyncGh): Promise<ClosedWork | null> => readWorkAsync(url, gh, "CLOSED");

/**
 * What the pull request at `url` holds over its base, when it is in `state`, without holding the process still; null for "could not ask" and for a pull request in another state.
 * One reading serves both states, so the list written before a close is the list the board would write after it. A refused read or an answer that does not parse is null too, which the caller asks again on, never "it held nothing".
 * @param url the pull request's address
 * @param gh the asynchronous `gh`, which the read runs through
 * @param state the state the pull request must be in
 */
async function readWorkAsync(url: string, gh: AsyncGh, state: WorkState): Promise<ClosedWork | null> {
  try {
    return await workAtAsync(url, gh, state);
  } catch (error) {
    void error;
    return null;
  }
}

/** {@link closedWorkAt} for the pull request at `url` through `gh`, in `state`, without holding the process still. */
async function workAtAsync(url: string, gh: AsyncGh, state: WorkState): Promise<ClosedWork | null> {
  const address = addressOf(url);
  if (address === null) return null;
  const pull = pullIn(await gh(pullArguments(url)), address.number, state);
  if (pull === null) return null;
  return workIn({ compare: await gh(compareArguments(address.repository, pull.baseRefName, pull.headRefOid)), url, number: address.number, pull });
}

/**
 * WHAT THE OPEN PULL REQUEST AT `url` HOLDS that its base does not, read as {@link readClosedWorkAsync} reads a closed one, or `null` for "could not ask": a pull request that is not open is null too. A pull request whose
 * commits are all on its base is a {@link ClosedWork} with none.
 * @param url the open pull request's address
 * @param gh the asynchronous `gh`, which the read runs through
 */
export const readOpenWorkAsync = (url: string, gh: AsyncGh): Promise<ClosedWork | null> => readWorkAsync(url, gh, "OPEN");
