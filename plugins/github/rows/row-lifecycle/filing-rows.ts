/** Each operation throws when `gh` refuses, unless its own comment says otherwise. */
import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { CommandRun, MilestoneRead, RoadmapFieldRead, RoadmapItemRead } from "../../../../src/plugins/contracts/code-host-rows-facts.types.ts";
import type { RepositoryArguments, RepositoryLimitArguments, RepositoryRowArguments } from "../index.types.ts";
import type { AddLabelsToRowInArguments, BlockerRowOfArguments, BlockerRowOfResult, CollectRoadmapPageArguments, FileRowFromArgumentsArguments, RoadmapFieldAnswer, RoadmapFieldOfArguments, RoadmapItemsAnswer, RoadmapItemsOfArguments, RoadmapNodeRead, SetBoardItemOptionArguments } from "./filing-rows.types.ts";
import { PROJECT_ITEMS_PAGE } from "./project-membership.ts";

/**
 * The runner of this code host's program, made of a runner that takes a program and its arguments: `row-file`'s callers are handed one (`defaultRun`, a test's stub) and name no program of their own.
 *
 * @param run the runner that takes a program and its arguments
 */
export function argumentsRunOf(run: CommandRun): RowsRun {
  return (arguments_) => run("gh", arguments_);
}

/**
 * A blocker's state and body, or `null` when it cannot be read: an unreadable blocker is an unknown, never an umbrella.
 *
 * @param input the arguments of the read
 * @param input.number the blocker's number
 * @param input.repo the repository as `owner/name`
 * @param input.run the runner that asks gh for the answer
 */
export function blockerRowOf({ number, repo, run }: BlockerRowOfArguments): BlockerRowOfResult | null {
  try {
    const row = JSON.parse(run(["issue", "view", String(number), "--repo", repo, "--json", "state,body"]));
    return typeof row?.state === "string" ? { state: row.state, body: String(row.body ?? "") } : null;
  } catch {
    return null;
  }
}

/**
 * The newest `limit` open rows of `repo` with their numbers and titles, as the list printed them. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.limit how many rows to list at most
 * @param input.run the runner that asks gh for the answer
 */
export function newestOpenRowsText({ repo, limit, run }: RepositoryLimitArguments): string {
  return run(["issue", "list", "--repo", repo, "--state", "open", "--limit", String(limit), "--json", "number,title"]);
}

/**
 * Sets the single-select option `optionId` of field `fieldId` of project `projectId` on the board item `itemId`.
 *
 * @param input the arguments of the write
 * @param input.itemId the board item's id
 * @param input.projectId the project's id
 * @param input.fieldId the single-select field's id
 * @param input.optionId the option to set
 * @param input.run the runner that asks gh for the answer
 */
export function setBoardItemOption({ itemId, projectId, fieldId, optionId, run }: SetBoardItemOptionArguments): void {
  run(["project", "item-edit", "--id", itemId, "--project-id", projectId, "--field-id", fieldId, "--single-select-option-id", optionId]);
}

/**
 * Files a row from the arguments of `gh issue create`, unchanged, and answers its address, trimmed. THROWS when `gh` refuses.
 *
 * @param input the arguments of the write
 * @param input.argv the arguments of `gh issue create`
 * @param input.run the runner that asks gh for the answer
 */
export function fileRowFromArguments({ argv, run }: FileRowFromArgumentsArguments): string {
  return run(["issue", "create", ...argv]).trim();
}

/**
 * The milestones of `repo` as GitHub lists them. THROWS when the read is refused or is not JSON.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.run the runner that asks gh for the answer
 */
export function milestonesOf({ repo, run }: RepositoryArguments): MilestoneRead[] {
  return JSON.parse(run(["api", `repos/${repo}/milestones`]));
}

/**
 * The titles of the milestones of `repo`, without the blank ones. THROWS when the read is refused.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.run the runner that asks gh for the answer
 */
export function milestoneTitlesOf({ repo, run }: RepositoryArguments): string[] {
  return run(["api", `repos/${repo}/milestones`, "--jq", ".[].title"]).split("\n").map((title) => title.trim()).filter(Boolean);
}

/**
 * Puts every label of `labels` on row `number` of `repo`, in one edit.
 *
 * @param input the arguments of the write
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.labels the labels to add
 * @param input.run the runner that asks gh for the answer
 */
export function addLabelsToRowIn({ repo, number, labels, run }: AddLabelsToRowInArguments): void {
  run(["issue", "edit", String(number), "--repo", repo, ...labels.flatMap((label) => ["--add-label", label])]);
}

/**
 * The body of row `number` of `repo`, as `gh` prints it.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.run the runner that asks gh for the answer
 */
export function bodyTextOfRowIn({ repo, number, run }: RepositoryRowArguments): string {
  return run(["issue", "view", String(number), "--repo", repo, "--json", "body", "--jq", ".body"]);
}

/**
 * The title of the milestone of row `number` of `repo`, as `gh` prints it (an empty line for a row with none).
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.run the runner that asks gh for the answer
 */
export function milestoneTitleOfRow({ repo, number, run }: RepositoryRowArguments): string {
  return run(["issue", "view", String(number), "--repo", repo, "--json", "milestone", "--jq", ".milestone.title // \"\""]);
}

/**
 * Every project item of one row with its value of the single-select field `field`, paged. THROWS on a failed call or an unexpected shape.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.number the row's number
 * @param input.field the single-select field's name
 * @param input.run the runner that asks gh for the answer
 */
export function roadmapItemsOf({ repo, number, field, run }: RoadmapItemsOfArguments): RoadmapItemRead[] {
  const items: RoadmapItemRead[] = [];
  let cursor: string | null = null;
  do {
    cursor = collectRoadmapPage(items, { repo, number, field, after: cursor, run });
  } while (cursor !== null);
  return items;
}

/** Adds the items of the page of row `number`'s project items, read by `run` for the `field` of `repo`, that starts `after` the cursor to `items`, and answers the cursor of the page after it (`null` for the last). THROWS on a failed call or an unexpected shape. */
function collectRoadmapPage(items: RoadmapItemRead[], { repo, number, field, after, run }: CollectRoadmapPageArguments): string | null {
  const [owner, name] = repo.split("/", 2), afterClause = after === null ? "" : `, after: "${after}"`;
  const query = `query { repository(owner: "${owner}", name: "${name}") { issue(number: ${number}) `
    + `{ projectItems(first: ${PROJECT_ITEMS_PAGE}${afterClause}) { pageInfo { hasNextPage endCursor } `
    + `nodes { id project { number owner { ... on Organization { login } ... on User { login } } } fieldValueByName(name: "${field}") `
    + `{ ... on ProjectV2ItemFieldSingleSelectValue { name } } } } } } }`;
  const answered: RoadmapItemsAnswer | null = JSON.parse(run(["api", "graphql", "-f", `query=${query}`]));
  const page = answered?.data?.repository?.issue?.projectItems;
  if (!Array.isArray(page?.nodes)) throw new TypeError(`gh's Project-membership response for ${repo}#${number} did not have the expected shape (is the issue there?)`);
  items.push(...page.nodes.map(roadmapItemOf));
  return page.pageInfo?.hasNextPage === true ? (page.pageInfo.endCursor ?? null) : null;
}

/** One project item `node` as the roadmap reads it. */
function roadmapItemOf(node: RoadmapNodeRead | null): RoadmapItemRead {
  return { id: String(node?.id ?? ""), number: Number(node?.project?.number), owner: String(node?.project?.owner?.login ?? ""),
    value: typeof node?.fieldValueByName?.name === "string" ? node.fieldValueByName.name : null };
}

/**
 * The single-select field `field` of a board, with the ids a write needs and the options the project holds now; `null` when the board has no such field. THROWS when the board cannot be read.
 *
 * @param input the arguments of the read
 * @param input.owner the board's owner
 * @param input.boardNumber the board's number
 * @param input.field the single-select field's name
 * @param input.run the runner that asks gh for the answer
 */
export function roadmapFieldOf({ owner, boardNumber, field, run }: RoadmapFieldOfArguments): RoadmapFieldRead | null {
  const project = `projectV2(number: ${boardNumber}) { id field(name: "${field}") { ... on ProjectV2SingleSelectField { id options { id name } } } }`;
  const query = `query { repositoryOwner(login: "${owner}") { ... on Organization { ${project} } ... on User { ${project} } } }`;
  const answer: RoadmapFieldAnswer | null = JSON.parse(run(["api", "graphql", "-f", `query=${query}`]));
  const board = answer?.data?.repositoryOwner?.projectV2;
  if (typeof board?.id !== "string") throw new TypeError(`could not read ${owner}/projects/${boardNumber}`);
  const { id, options } = board.field ?? {};
  if (typeof id !== "string" || !Array.isArray(options)) return null;
  return { projectId: board.id, fieldId: id, options: options.map((option) => ({ id: String(option.id), name: String(option.name) })) };
}

/** The operations of this file, as the plugin's rows carry them. */
export const filingRows = {
  argumentsRunOf, blockerRowOf, newestOpenRowsText, setBoardItemOption, fileRowFromArguments, milestonesOf, milestoneTitlesOf, addLabelsToRowIn, bodyTextOfRowIn, milestoneTitleOfRow, roadmapItemsOf, roadmapFieldOf,
};
