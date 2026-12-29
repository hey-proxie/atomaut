/**
 * Which tracker rows a figure counts: the meta, out-of-release, unclassified and ready rows.
 *
 * claim-labels.ts is a leaf module with no imports of its own, which keeps this file out of an import cycle.
 */

import { READY_LABEL } from "../claims/claim-labels.ts";
import { OUT_OF_RELEASE_LABEL } from "../project/project-vocabulary.ts";
import type { LabelledRow, MilestonedRow } from "./row-selection.types.ts";

/** A row that is not work: a container, or a process row. Left out of the count, and the document prints the exclusion.
 *
 * Counting such a row would inflate the total for ever, since it never closes and can never be worked.
 * A count that silently drops rows cannot be checked, so the exclusion is printed beside the figure.
 */
export const META_LABEL = "meta";

/** Real work, deliberately not in this release. Carried INSTEAD of a milestone, never alongside one.
 *
 * Every open row carries a milestone or this label, and a row with neither is a tracker defect that
 * `unclassified()` reports. The footnote beside the total names how many rows are in this state, so the
 * two figures reconcile by construction rather than by a reader working it out.
 *
 * @param list the rows to test, as issues() returns them
 */
export function outOfRelease<Row extends LabelledRow>(list: Row[]) {
  return list.filter((i) => labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

/** Open rows carrying NEITHER a milestone nor `out-of-release`, the state the rule forbids.
 *
 * They are reported rather than absorbed: such a row counts in the total and in no milestone figure, so
 * tolerating it would rebuild the disagreement this pair of functions exists to end.
 * @param list the open rows to test
 */
export function unclassified<Row extends MilestonedRow>(list: Row[]) {
  return list.filter((i) => !i.milestone && !labelsOf(i).includes(OUT_OF_RELEASE_LABEL));
}

function labelsOf(i: LabelledRow) {
  return i.labelNames ?? i.labels?.map((label) => label.name) ?? [];
}

/**
 * The rows that are PICKABLE: ready, and not yet claimed by anyone.
 *
 * The work gate needs the same question to decide whether an idle engineer has anything to be woken for,
 * and two copies could disagree about whether the organisation has work. The label comes from
 * claim-labels.ts, so a rename follows by construction. labelsOf reads both payload shapes, because the
 * rows here come from a query that returns labels[].name.
 *
 * @param list the rows to filter, as issues() returns them
 */
export function readyRows<Row extends LabelledRow>(list: Row[]) {
  return list.filter((i) => labelsOf(i).includes(READY_LABEL));
}

/**
 * The rows the document counts. issues() stays complete, since a meta row still needs its state resolved.
 *
 * @param list the rows to filter
 */
export function countable<Row extends LabelledRow>(list: Row[]) {
  return list.filter((i) => !labelsOf(i).includes(META_LABEL));
}
