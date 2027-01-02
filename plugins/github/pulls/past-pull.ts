/**
 * The two reads of the ticket eval's capture: a past pull request, and the commits that name its ticket. Every call is a GET.
 */
import type { NamingCommit, PastComment, PastPull } from "../../../src/plugins/contracts/code-host-rows-plumbing.types.ts";
import type { NamingArguments, PastComparison, PastPullArguments, PastPullRecord, PastRecord, SearchedCommits } from "./past-pull.types.ts";

const DIFF_TYPE = "Accept: application/vnd.github.v3.diff";

/** Every page of the listing at `path`, read through `run`, as one list. */
const everyPage = ({ run }: PastPullArguments, path: string): PastRecord[] => (JSON.parse(run(["api", "--paginate", "--slurp", path])) as PastRecord[][]).flat();

/**
 * Pull request `number` of `repo`, as `pastPullOf` of the rows answers it.
 * @param read the pull request to read, and the runner that makes the reads
 */
export function pastPullOf(read: PastPullArguments): PastPull {
  const path = `repos/${read.repo}/pulls/${read.number}`;
  const pull = JSON.parse(read.run(["api", path])) as PastPullRecord;
  const compared = JSON.parse(read.run(["api", `repos/${read.repo}/compare/${pull.base.sha}...${pull.head.sha}?per_page=1`])) as PastComparison;
  return {
    createdAt: String(pull.created_at),
    mergedAt: pull.merged_at ?? null,
    startSha: compared.merge_base_commit?.sha ?? null,
    diff: read.run(["api", "-H", DIFF_TYPE, path]),
    comments: commentsOf(read),
  };
}

/** The reviews, inline comments and conversation of the pull request `read` names, those with no words left out. */
function commentsOf(read: PastPullArguments): PastComment[] {
  const { repo, number } = read;
  return [`pulls/${number}/reviews`, `pulls/${number}/comments`, `issues/${number}/comments`]
    .flatMap((path) => everyPage(read, `repos/${repo}/${path}`))
    .filter(({ body }) => (body ?? "") !== "")
    .map((found) => ({ author: found.user?.login ?? "", at: found.created_at ?? found.submitted_at ?? "", path: found.path ?? null, body: String(found.body) }));
}

/**
 * The commits of `repo` whose message holds `text`, as `commitsNamingOf` of the rows answers them.
 * @param read what is searched, and the runner that makes the read
 * @param read.repo the repository searched
 * @param read.text the words a message holds
 * @param read.run the runner the command goes through
 */
export function commitsNamingOf({ repo, text, run }: NamingArguments): NamingCommit[] {
  const found = JSON.parse(run(["api", "-X", "GET", "search/commits", "-f", `q=repo:${repo} "${text}"`, "-f", "per_page=100"])) as SearchedCommits;
  return found.items.map(({ sha, commit }) => ({ sha, at: commit.committer.date, message: commit.message }));
}
