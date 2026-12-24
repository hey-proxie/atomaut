import type { RowsRun as Run, TestsFirstFacts } from "../../../../src/plugins/contracts/code-host-rows.ts";

/**
 * THE FACTS for PR `number` of `repo` closing `rows` (each read in its own repository), or `undefined` when no row names a test file -- never an
 * empty `paths`. `pathsOf` is how a row body names its tests and `isApproval` is how a review body carries the line: both are the guard's, handed
 * in so this file imports nothing. Throws when a read is refused or an answer does not parse.
 * The spawn stays with the guard, which owns the runner, so this file names no `gh`.
 * @param facts what the rule reads: the pull request, the rows it closes and the guard's two readers
 * @param facts.repo the repository the pull request is in
 * @param facts.number the pull request's number
 * @param facts.head the commit the pull request is at
 * @param facts.author who opened the pull request, or null
 * @param facts.rows the rows the pull request closes, each in its own repository
 * @param facts.pathsOf how a row body names its test files
 * @param facts.isApproval how a review body carries the approval line
 * @param run the injected runner that executes `gh`
 */
export function testsFirstReadsOf({ repo, number, head, author, rows, pathsOf, isApproval }: {
  repo: string; number: number; head: string; author: string | null; rows: { repo: string; number: number; }[];
  pathsOf: (rowBody: string) => string[]; isApproval: (reviewBody: string) => boolean;
}, run: Run): TestsFirstFacts | undefined {
  const paths = testPathsNamedBy(rows, pathsOf, run);
  if (paths.length === 0) return undefined;
  const first = firstCommitOf(repo, number, run);
  const firstCommitFiles = jsonArrays(run(["api", `repos/${repo}/commits/${first}`, "--paginate", "--jq", "[.files[]?.filename]"]));
  const changedSinceFirst = filesBetween({ repo, base: first, head, run });
  const approvedBy = approversOf({ repo, number, head, author, paths, isApproval, run });
  return { paths, firstCommitFiles, changedSinceFirst, approvedBy };
}

function testPathsNamedBy(rows: { repo: string; number: number; }[], pathsOf: (rowBody: string) => string[], run: Run): string[] {
  return [...new Set(rows.flatMap((row) =>
    pathsOf(JSON.parse(run(["api", `repos/${row.repo}/issues/${row.number}`])).body ?? "")))];
}

function firstCommitOf(repo: string, number: number, run: Run): string {
  const first = run(["api", `repos/${repo}/pulls/${number}/commits?per_page=1`, "--jq", ".[0].sha"]).trim();
  if (!first) throw new Error("the PR has no first commit to read");
  return first;
}

function jsonArrays(output: string): string[] {
  return output.split("\n").filter(Boolean).flatMap((line) => JSON.parse(line) as string[]);
}

/**
 * Files that differ between `base` and `head`, one array per page of the compare.
 * @param range the two commits compared
 * @param range.repo the repository both commits are in
 * @param range.base the commit the compare starts from
 * @param range.head the commit the compare ends at
 * @param range.run the injected runner that executes `gh`
 */
function filesBetween({ repo, base, head, run }: { repo: string; base: string; head: string; run: Run; }): string[] {
  if (base === head) return [];
  return jsonArrays(run(["api", `repos/${repo}/compare/${base}...${head}`, "--paginate", "--jq", "[.files[]?.filename]"]));
}

/**
 * Who approved WITH the line, not being the author, and with nothing named moved since -- what they read is what will merge.
 * @param pull the pull request whose approvers are read
 * @param pull.repo the repository the pull request is in
 * @param pull.number the pull request's number
 * @param pull.head the commit the pull request is at
 * @param pull.author who opened the pull request, or null
 * @param pull.paths the test files the rows name
 * @param pull.isApproval how a review body carries the approval line
 * @param pull.run the injected runner that executes `gh`
 */
function approversOf({ repo, number, head, author, paths, isApproval, run }: {
  repo: string; number: number; head: string; author: string | null; paths: string[]; isApproval: (body: string) => boolean; run: Run;
}): string[] {
  const reviews = submittedReviewsOf(repo, number, run);
  const approvers = reviews.filter((review) => review.state === "APPROVED" && review.reviewer !== author
    && isApproval(review.body ?? ""));
  const read = approvers.filter((review) =>
    !filesBetween({ repo, base: review.commitId, head, run }).some((file) => paths.includes(file)));
  return [...new Set(read.map((review) => review.reviewer))];
}

function submittedReviewsOf(repo: string, number: number, run: Run): { reviewer: string; state: string; body: string | null; commitId: string; }[] {
  return run(["api", `repos/${repo}/pulls/${number}/reviews`, "--paginate", "--jq",
    ".[] | {reviewer: .user.login, state, body, commitId: .commit_id}"])
    .split("\n").filter(Boolean).map((line) => JSON.parse(line));
}
