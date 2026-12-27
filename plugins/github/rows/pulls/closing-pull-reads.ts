import type { DeclaredBuildRow, IssueReadArguments, PullClosingArguments, ReferencedRow, RepositoryName, TypenameRead } from "./closing-pull-reads.types.ts";
import type { BuildRowRead, DeclaredRow, MergedPullClosing, MergedPullRows } from "../../../../src/plugins/contracts/code-host-rows-closing.types.ts";
import { presentFields } from "../../present-fields.ts";

const labelNames = (node: ReferencedRow): string[] => (node.labels?.nodes ?? []).map((label) => label.name);

/**
 * The row as the closing decision weighs it: the last `ReopenedEvent` is the first node of the timeline read. Read with the merge time, it tells a row reopened after the merge apart from one nobody has looked at yet.
 * @param node the row as the read answered it
 */
const declaredOf = (node: ReferencedRow): DeclaredRow => ({ number: node.number, state: node.state, labels: labelNames(node), reopenedAt: node.timelineItems?.nodes?.[0]?.createdAt ?? null });

/**
 * `null` where the title was not returned: "could not read", never "no reading".
 * @param node the row as the read answered it
 */
const buildOf = (node: ReferencedRow): BuildRowRead | null => (typeof node.title === "string" ? { number: node.number, title: node.title, body: node.body ?? "", labels: labelNames(node),
  milestone: node.milestone?.title ?? null, parent: node.parent?.number ?? null } : null);

/** A row as GitHub `answered` it, the fields it has none of left out, or null for a number that is no issue. */
const answeredRowOf = (answered: object | null): ReferencedRow | null => (answered === null ? null : presentFields<ReferencedRow>(answered));

const split = (repository: string): RepositoryName => {
  const [owner, name] = repository.split("/", 2);
  return { owner, name };
};

/**
 * The merge facts of pull request `number` and the rows its closing references name, in one lookup. A pull request that has not merged answers no closing references: the caller refuses it on `merged`.
 * The labels are read in the same lookup as the rows, so stripping the claim needs no second round trip and reads each row's state at the same instant the close decision was made.
 * `headRefName` and `body` are for the path where nothing was closed: they name the row the branch was built for and quote the declaration that closed nothing.
 * A refused `run` or an answer that is not JSON throws, and the caller decides what an unread answer is.
 * @param args the read's arguments
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the read goes through
 */
export function mergedPullClosingOf({ repo, number, run }: PullClosingArguments): MergedPullClosing {
  const { owner, name } = split(repo);
  const query = `{repository(owner:"${owner}",name:"${name}"){pullRequest(number:${number}){`
    + `merged baseRefName mergedAt headRefName body mergeCommit{oid} closingIssuesReferences(first:20){nodes{number state repository{nameWithOwner} `
    + `labels(first:20){nodes{name}} timelineItems(itemTypes:[REOPENED_EVENT],last:1){nodes{`
    + `... on ReopenedEvent{createdAt}}}}}}}}`;
  const pr = JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "--jq", ".data.repository.pullRequest"]));
  const nodes: ReferencedRow[] = pr.merged === true ? pr.closingIssuesReferences.nodes.map((node: object) => presentFields<ReferencedRow>(node)) : [];
  return { merged: pr.merged === true, baseRefName: pr.baseRefName ?? null, mergedAt: pr.mergedAt ?? null, headRefName: pr.headRefName ?? null, body: pr.body ?? "", mergeSha: pr.mergeCommit?.oid ?? null,
    closing: nodes.map((node) => ({ ...declaredOf(node), repo: node.repository?.nameWithOwner ?? null })) };
}

/**
 * {@link mergedPullClosingOf} for the sweep: each referenced row also carries the fields of its build row, off the lookup that already runs. A refused `run` or an answer that is not JSON throws, and the caller decides what an unread answer is.
 * @param args the read's arguments
 * @param args.repo the repository the pull request is in
 * @param args.number the pull request's number
 * @param args.run the `gh` the read goes through
 */
export function closingRowsOfMergedPull({ repo, number, run }: IssueReadArguments): MergedPullRows {
  const { owner, name } = split(repo);
  const query = `{repository(owner:"${owner}",name:"${name}"){pullRequest(number:${number}){`
    + `mergedAt headRefName body mergeCommit{oid} closingIssuesReferences(first:20){nodes{number state `
    + `title body milestone{title} parent{number} `
    + `labels(first:20){nodes{name}} timelineItems(itemTypes:[REOPENED_EVENT],last:1){nodes{`
    + `... on ReopenedEvent{createdAt}}}}}}}}`;
  const pr = JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "--jq", ".data.repository.pullRequest"]));
  const nodes: ReferencedRow[] = pr.closingIssuesReferences.nodes.map((node: object) => presentFields<ReferencedRow>(node));
  return { mergedAt: pr.mergedAt ?? null, headRefName: pr.headRefName ?? null, body: pr.body ?? "", mergeSha: pr.mergeCommit?.oid ?? null, rows: nodes.map((node) => ({ ...declaredOf(node), build: buildOf(node) })) };
}

/**
 * A row a merged pull request declares, in its repository: state, labels and the last reopening. `null` for a number that is no issue there. A refused `run` or an answer that is not JSON throws, and the caller decides what an unread answer is.
 * @param args the read's arguments
 * @param args.repo the repository the row is in
 * @param args.number the row's number
 * @param args.run the `gh` the read goes through
 */
export function declaredRowOf({ repo, number, run }: IssueReadArguments): DeclaredRow | null {
  const { owner, name } = split(repo);
  const query = `{repository(owner:"${owner}",name:"${name}"){issue(number:${number}){number state `
    + `labels(first:20){nodes{name}} timelineItems(itemTypes:[REOPENED_EVENT],last:1){nodes{`
    + `... on ReopenedEvent{createdAt}}}}}}`;
  const issue = answeredRowOf(JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "--jq", ".data.repository.issue"])));
  return issue === null ? null : declaredOf(issue);
}

/**
 * {@link declaredRowOf} with the fields of its build row, for the sweep. A refused `run` or an answer that is not JSON throws, and the caller decides what an unread answer is.
 * @param args the read's arguments
 * @param args.repo the repository the row is in
 * @param args.number the row's number
 * @param args.run the `gh` the read goes through
 */
export function declaredBuildRowOf({ repo, number, run }: IssueReadArguments): DeclaredBuildRow | null {
  const { owner, name } = split(repo);
  const query = `{repository(owner:"${owner}",name:"${name}"){issue(number:${number}){number state title body milestone{title} parent{number} `
    + `labels(first:20){nodes{name}} timelineItems(itemTypes:[REOPENED_EVENT],last:1){nodes{... on ReopenedEvent{createdAt}}}}}}`;
  const issue = answeredRowOf(JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "--jq", ".data.repository.issue"])));
  return issue === null ? null : { row: declaredOf(issue), build: buildOf(issue) };
}

/**
 * Whether `number` is a pull request of `repo`: ONE `issueOrPullRequest` read, which answers `PullRequest` for a pull request's number where `issue(number:)` answers "Could not resolve to an Issue" (A11-539). A number that is
 * neither answers GitHub's NOT_FOUND, which `run` throws, so only a number that IS a pull request answers `true`.
 */
export function isPullRequestNumber({ repo, number, run }: IssueReadArguments): boolean {
  const { owner, name } = split(repo);
  const query = `{repository(owner:"${owner}",name:"${name}"){issueOrPullRequest(number:${number}){__typename}}}`;
  const found: TypenameRead | null = JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "--jq", ".data.repository.issueOrPullRequest"]));
  return found?.__typename === "PullRequest";
}

/**
 * A closed row as a build row: title, Done-when body, labels, milestone and the epic above it. `null` for a number that is no issue there. A refused `run` or an answer that is not JSON throws, and the caller decides what an unread answer is.
 * @param args the read's arguments
 * @param args.repo the repository the row is in
 * @param args.number the row's number
 * @param args.run the `gh` the read goes through
 */
export function buildRowOf({ repo, number, run }: IssueReadArguments): BuildRowRead | null {
  const { owner, name } = split(repo);
  const query = `{repository(owner:"${owner}",name:"${name}"){issue(number:${number}){number title body labels(first:30){nodes{name}} milestone{title} parent{number}}}}`;
  const issue = answeredRowOf(JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "--jq", ".data.repository.issue"])));
  return issue === null ? null : { number: issue.number, title: issue.title as string, body: issue.body ?? "", labels: labelNames(issue), milestone: issue.milestone?.title ?? null, parent: issue.parent?.number ?? null };
}
