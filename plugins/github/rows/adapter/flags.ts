/** The port's flags and the labels that carry them, both ways. */

import type { RowsHelpers } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { TicketFlag } from "../../../../src/ticket-port/port.types.ts";
import type { IssueNode, Repository, TimelineNode } from "../adapter.types.ts";
import { labelsOf } from "./states.ts";

export const CHAIRMAN_PRIORITY_LABEL = "priority:chairman";
/** The port's own spelling of `lane:<owner>` (ADR 0046 decision 1). The label's prefix is the project's (`LANE_PREFIX`), so the two may differ. */
const LANE_FLAG_PREFIX = "lane:";

/**
 * The newest event adding `label`, whose actor decides `chairman-priority`; `null` when no timeline event shows who added it.
 * @param events the timeline events of the issue
 * @param label the label whose adder is sought
 */
const newestAdder = (events: TimelineNode[], label: string): string | null =>
  events.findLast((event) => event.__typename === "LabeledEvent" && event.label?.name === label)?.actor?.login ?? null;

/**
 * A flag as the label that carries it. `priority`, `hold` and `out-of-release` are spelled the same in both vocabularies, so they are their own label.
 * @param flag the flag to spell as a label
 * @param labels the project's label prefixes
 * @param labels.answerPrefix the prefix of an answer label
 * @param labels.lanePrefix the prefix of a lane label
 */
export function labelOfFlag(flag: TicketFlag, { answerPrefix, lanePrefix }: RowsHelpers["labels"]): string {
  if (flag === "chairman-priority") return CHAIRMAN_PRIORITY_LABEL;
  if (flag.startsWith("answer-owed:")) return `${answerPrefix}${flag.slice("answer-owed:".length)}`;
  if (flag.startsWith(LANE_FLAG_PREFIX)) return `${lanePrefix}${flag.slice(LANE_FLAG_PREFIX.length)}`;
  return flag;
}

export function flagsOf(repository: Repository, node: IssueNode, events: TimelineNode[]): TicketFlag[] {
  const flags = new Set<TicketFlag>();
  for (const label of labelsOf(node)) {
    const flag = carriedFlagOf(repository, label, events);
    if (flag !== null) flags.add(flag);
  }
  return [...flags];
}

/** The flag the label `label` carries in `repository` on an issue with the timeline `events`, or `null`. `chairman-priority` is carried only when a chairman added the label. */
function carriedFlagOf(repository: Repository, label: string, events: TimelineNode[]): TicketFlag | null {
  if (label !== CHAIRMAN_PRIORITY_LABEL) return flagOfLabel(label, repository.vocab.labels);
  const adder = newestAdder(events, label);
  return adder !== null && repository.chairmanLogins.includes(adder) ? "chairman-priority" : null;
}

/**
 * A label as the flag it carries, or `null` for a label that is not one. `chairman-priority` is decided by the caller from WHO added it.
 * @param label the label to read as a flag
 * @param labels the project's label prefixes and its out-of-release label
 * @param labels.answerPrefix the prefix of an answer label
 * @param labels.lanePrefix the prefix of a lane label
 * @param labels.outOfRelease the out-of-release label
 */
export function flagOfLabel(label: string, { answerPrefix, lanePrefix, outOfRelease }: RowsHelpers["labels"]): TicketFlag | null {
  if (label.startsWith(answerPrefix) && label.length > answerPrefix.length) return `answer-owed:${label.slice(answerPrefix.length)}`;
  if (label.startsWith(lanePrefix) && label.length > lanePrefix.length) return `${LANE_FLAG_PREFIX}${label.slice(lanePrefix.length)}`;
  return ["priority", "hold", outOfRelease].includes(label) ? (label as TicketFlag) : null;
}
