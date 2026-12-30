/**
 * The open rows carrying one label, and the ready rows with their bodies.
 */
import { READY_LABEL } from "../../claims/claim-labels.ts";
import type { SelectedRow } from "../../plugins/contracts/code-host-rows/answer-shapes.types.ts";
import { readRowsByLabel } from "../../ticket-port/rows-by-label.ts";
import { asListJson } from "../../ticket-port/rows-since.ts";
import type { ReadyRowWithBody } from "../index.types.ts";
import { trackerRepository } from "./audit-scope.ts";
import type { CheckedRowEntry, LabelledRowsRead, NamedLabelEntry, UncheckedRowEntry } from "./labelled-row-reads.types.ts";
import { ghRun } from "./page-walk.ts";

/**
 * Every open row carrying `ready`, with its body, which `fetchIssues` does not carry.
 * The read is a connection, so GitHub filters by label server-side, and `readRowsByLabel` refuses a population it cannot hold whole.
 * An entry with no `body` string throws: an empty body is a real fact (every section missing), while an absent key means the question was asked wrong, and reading it as empty would report a row unclaimable on a field nobody read.
 */
export function fetchReadyRowsWithBodies(): ReadyRowWithBody[] {
  const parsed = readLabelledRows({ what: "open ready rows with bodies", label: READY_LABEL, select: "number title body labels(first:50){nodes{name}}" })
    .map(asListJson);
  return parsed.map((entry: unknown, index: number) => readyRowWithBodyOf(entry, index));
}

/**
 * One entry of the ready-rows read as a row with its body, refused by its index when a field is missing.
 * @param entry the entry as the read returned it
 * @param index the entry's position in the read
 */
function readyRowWithBodyOf(entry: unknown, index: number): ReadyRowWithBody {
  const object = (entry as UncheckedRowEntry);
  if (!isReadyRowEntry(object)) {
    throw new Error(`ready-label-audit: ready row entry ${index} is missing number/title/labels/body -- `
      + `refusing to guess. Got: ${JSON.stringify(entry).slice(0, 300)}`);
  }
  const labels = labelNamesOf(object.number, object.labels);
  return { number: object.number, title: object.title, labels, body: object.body };
}

function isReadyRowEntry(candidate: UncheckedRowEntry): candidate is CheckedRowEntry {
  return typeof candidate.number === "number"
    && typeof candidate.title === "string" && Array.isArray(candidate.labels) && typeof candidate.body === "string";
}

/**
 * The name of each label of a ready row, refused when a label has none.
 * @param number the row's issue number, named in the refusal
 * @param labels the labels as read
 */
function labelNamesOf(number: number, labels: unknown[]): string[] {
  return labels.map((label: unknown) => {
    const name = (label as NamedLabelEntry)?.name;
    if (typeof name !== "string") {
      throw new TypeError(`ready-label-audit: issue #${number} has a label with no name -- refusing to `
        + `guess. Got: ${JSON.stringify(label)}`);
    }
    return name;
  });
}

/**
 * The open rows of the tracker carrying `label`, thrown as this file's refusal when they cannot be read.
 * @param given the label to read and the field selection
 * @param given.what names the read in a refusal
 * @param given.label the label the rows carry
 * @param given.select the GraphQL selection of each row
 */
export function readLabelledRows({ what, label, select }: LabelledRowsRead): SelectedRow[] {
  try {
    return readRowsByLabel({ label, state: "OPEN", select, repo: trackerRepository(), run: ghRun() });
  } catch (error) {
    throw new Error(`ready-label-audit: could not list ${what} from ${trackerRepository()} -- refusing to guess. ${(error as Error).message}`, { cause: error });
  }
}
