/**
 * The questions a row's own fields answer: its state labels, and its `Roadmap` value against the one its epic holds on the same Project.
 */

import { STATE_LABELS, stateLabelFindings } from "../claims/claim-labels.ts";
import { QUESTIONS } from "./board-truth-shapes.ts";
import type { BoardFacts, BoardRow, Finding, RoadmapItem, RoadmapNode } from "./board-truth-shapes.types.ts";
import type { RoadmapEpicValue } from "./row-field-questions.types.ts";
import { finding } from "./row-readings.ts";

/**
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.now the clock, in epoch ms
 */
export function stateLabels({ openRows, now }: BoardFacts): Finding[] {
  const byNumber = new Map(openRows.map((row) => [row.number, row]));
  return stateLabelFindings(openRows, { now }).map((f) => finding((byNumber.get(f.number) as BoardRow), { question: QUESTIONS.STATE_LABEL, field: "labels",
    detail: f.kind === "NONE" ? `carries none of ${STATE_LABELS.join(", ")}` : `carries ${f.labels.join(" and ")}: keep the one that is true` }));
}

/**
 * A ROW UNDER A ROADMAP EPIC CARRIES ITS EPIC'S `Roadmap` VALUE. `row-file` enforces it at filing and cannot see a row boarded by hand, linked as a sub-issue afterwards, or
 * whose epic's value changed; this is the net under it. The comparison is PER PROJECT, because the field is the Project's: a row is held to the value its epic has on a Project THE ROW IS BOARDED TO,
 * so an epic that has one on Project 2 and none on Project 1 asks nothing of a row on Project 1. A row boarded to no
 * Project at all, or not to the epic's, has no item to read and is NOT JUDGED here: that is a different disagreement (a row off the board), and calling it a missing value would be a guess.
 * @param facts the board's facts
 * @param facts.openRows the open rows
 * @param facts.roadmaps each open row's roadmap node, `null` when they were not read
 */
export function roadmapMismatches({ openRows, roadmaps }: BoardFacts): Finding[] {
  if (!roadmaps) return [];
  return openRows.flatMap((row) => {
    const node = roadmaps[row.number];
    if (!node) return [];
    return node.items.flatMap((item) => roadmapMismatchOf(row, node, item));
  });
}

function roadmapMismatchOf(row: BoardRow, node: RoadmapNode, item: RoadmapItem): Finding[] {
  const held = epicValueOn(node, item.project);
  if (!held || held.value === item.value) return [];
  const via = held.epic === node.parent ? "" : ` (through ${node.parent?.ref})`;
  const own = item.value === null || item.value === "" ? "no `Roadmap` value" : `\`Roadmap\` \`${item.value}\``;
  return [finding(row, { question: QUESTIONS.ROADMAP, field: `\`Roadmap\` on project ${item.project}`,
    detail: `${own}, and its epic ${held.epic.ref}${via} has \`${held.value}\`: \`gh project item-edit\` it to \`${held.value}\`` })];
}

/**
 * The epic whose value a row is held to: its parent's on a Project, else its parent's parent's (two levels, as the backfill was).
 * @param node the row's roadmap node
 * @param project the Project, as `owner/number`
 */
function epicValueOn(node: RoadmapNode, project: string): RoadmapEpicValue | null {
  for (const epic of [node.parent, node.parent?.parent ?? null]) {
    const value = epic?.items.find((item) => item.project === project)?.value;
    if (epic && value) return { epic, value };
  }
  return null;
}

/**
 * ABSENCE IS NOT PROOF: a row the read has no entry for was not judged, so the question is UNREAD, never "agrees". `undefined` is a caller that does not ask.
 * @param facts the board's facts
 * @param facts.roadmaps each open row's roadmap node, `null` when they were not read, `undefined` when they were not asked
 * @param facts.openRows the open rows
 */
export const isRoadmapsRead = ({ roadmaps, openRows }: BoardFacts): boolean => roadmaps === undefined || (roadmaps !== null && openRows.every((row) => roadmaps[row.number] !== undefined));
