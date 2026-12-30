/** The `Roadmap` field of rows and their parents, in one aliased request. */

import type { RoadmapNode } from "../../../../src/plugins/contracts/code-host-rows/answer-shapes.types.ts";
import { presentFields } from "../../present-fields.ts";
import type { RoadmapFactsArguments } from "../board-rows.types.ts";

const ROADMAP_FIELD = "Roadmap";
const ROADMAP_ITEMS_ASKED = 20;
const ROADMAP_ISSUE_FIELDS = `number repository { nameWithOwner } projectItems(first: ${ROADMAP_ITEMS_ASKED}) { totalCount nodes {
  project { number owner { ... on Organization { login } ... on User { login } } }
  value: fieldValueByName(name: "${ROADMAP_FIELD}") { ... on ProjectV2ItemFieldSingleSelectValue { name } ... on ProjectV2ItemFieldTextValue { text } } } }`;

/**
 * The `Roadmap` facts of the rows `numbers` in ONE aliased request: each row's project items and its parent's and grandparent's. Answers the response's `data.repository`, an object keyed `r<number>`. THROWS when the read
 * is refused, is not JSON, or has no repository in it.
 *
 * @param input the arguments of the read
 * @param input.repo the repository as `owner/name`
 * @param input.numbers the numbers of the rows to read
 * @param input.run the runner that asks gh for the answer
 */
export function roadmapFactsOf({ repo, numbers, run }: RoadmapFactsArguments): Record<string, RoadmapNode> {
  const [owner, name] = repo.split("/", 2);
  const aliases = numbers.map((number) => `r${number}: issue(number: ${number}) { ...F parent { ...F parent { ...F } } }`).join("\n");
  const query = `fragment F on Issue { ${ROADMAP_ISSUE_FIELDS} }\nquery($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {\n${aliases}\n} }`;
  const answer = JSON.parse(run(["api", "graphql", "-f", `query=${query}`, "-f", `owner=${owner}`, "-f", `name=${name}`]))?.data?.repository;
  if (typeof answer !== "object" || answer === null || Array.isArray(answer)) throw new Error("roadmap read: no repository in the answer");
  return Object.fromEntries(Object.entries<RoadmapNode>(answer).map(([alias, node]) => [alias, presentedRoadmapNode(node)]));
}

/** `node` and each parent it names, presented: a row under nothing names no parent. */
function presentedRoadmapNode(node: RoadmapNode): RoadmapNode {
  const presented = presentFields<RoadmapNode>(node);
  return presented?.parent === undefined ? presented : { ...presented, parent: presentedRoadmapNode(presented.parent) };
}
