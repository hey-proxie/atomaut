/** The Roadmap facts of rows, each with its parents'. */

import type { RoadmapNode } from "../../../contracts/code-host-rows/answer-shapes.types.ts";
import type { FakeRowsWorld } from "../../code-host-rows.ts";
import type { Operations } from "../code-host-board.types.ts";
import { reachOf, rowsOf } from "./board-world.ts";

/** How many project items of a row the code host asks for. */
const ROADMAP_ITEMS_ASKED = 20;

export function roadmapFactsReading(world: FakeRowsWorld): Operations["roadmapFactsOf"] {
  const reach = reachOf(world);
  const board = world.reports.board;
  return ({ repo, numbers }) => {
    reach(repo);
    const known = new Set(rowsOf(world, repo).map((row) => row.number));
    return Object.fromEntries(numbers.filter((number) => known.has(number) || board.roadmaps.has(number)).map((number) => [`r${number}`, roadmapNode(world, number)]));
  };
}

/**
 * The Roadmap node of a row and, nested, its parents'.
 * @param world the world a test seeds
 * @param number the row's number
 */
function roadmapNode(world: FakeRowsWorld, number: number): RoadmapNode {
  const held = world.reports.board.roadmaps.get(number) ?? { items: [], parent: null };
  const asked = held.items.slice(0, ROADMAP_ITEMS_ASKED);
  return { number, repository: { nameWithOwner: ("repo" in held ? held.repo : undefined) ?? world.repo },
    projectItems: { totalCount: held.items.length, nodes: asked.map((item) => ({ project: { number: item.project, owner: { login: item.owner } }, value: item.value === null ? null : { name: item.value } })) },
    ...(held.parent !== null && { parent: roadmapNode(world, held.parent) }) };
}
