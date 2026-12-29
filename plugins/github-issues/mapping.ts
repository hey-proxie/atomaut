// @ts-check
/**
 * Nothing here does I/O: every function is pure and reads only what it is given.
 */
import type { TicketLabel } from "../../src/plugins/contracts/tracker-records.types.ts";
import type { WorkflowState } from "./index.types.ts";
import type { StateStatus } from "./mapping.types.ts";

/** The state of an open issue with no state label. */
const BACKLOG: WorkflowState = Object.freeze({ name: "Backlog", type: "backlog", position: 0 });
/** The state of a completed issue. */
export const DONE: WorkflowState = Object.freeze({ name: "Done", type: "completed", position: 5 });
const CANCELED: WorkflowState = Object.freeze({ name: "Canceled", type: "canceled", position: 6 });
const DUPLICATE: WorkflowState = Object.freeze({ name: "Duplicate", type: "duplicate", position: 7 });

/** The workflow, in order. Backlog is the open issue with no state label; the last three are the closed ones, told apart by GitHub's `state_reason`. */
export const WORKFLOW: readonly WorkflowState[] = Object.freeze([
  BACKLOG,
  { name: "Todo", type: "unstarted", position: 1 },
  { name: "Planned", type: "unstarted", position: 2 },
  { name: "In Progress", type: "started", position: 3 },
  { name: "In Review", type: "started", position: 4 },
  DONE,
  CANCELED,
  DUPLICATE,
].map((state) => Object.freeze(state)));

/** The open state an issue with no state label is in. */
export const UNLABELED_STATE = BACKLOG.name;
const STATE_LABEL = /^state:\s*(.+)$/i;
const PRIORITY_LABEL = /^priority:\s*(.+)$/i;
const GROUPED_LABEL = /^([^:]+):\s+(.+)$/;
/** The number of each priority a `priority:` label may name, 1 being the most urgent, as Linear numbers them. */
const PRIORITY_NUMBERS: Readonly<Record<string, number>> = Object.freeze({ urgent: 1, high: 2, medium: 3, low: 4 });
/** The closed state each of GitHub's `state_reason` values means; any other reason, or none, is Done. */
const CLOSED_BY_REASON: Readonly<Record<string, WorkflowState>> = Object.freeze({ not_planned: CANCELED, duplicate: DUPLICATE });

/** The workflow state named `name`, whatever its case, or undefined for a name the workflow lacks. */
export const stateNamed = (name: string): WorkflowState | undefined => WORKFLOW.find((state) => state.name.toLowerCase() === name.trim().toLowerCase());

/** The state types of a closed issue: a ticket in one of them is finished. */
const FINISHED_TYPES: ReadonlySet<string> = new Set(["completed", "canceled", "duplicate"]);

/**
 * Whether a state type is one an open issue is in: every type but the finished ones. An absent type is not open.
 * @param type the state type, or undefined when there is none
 */
export const isOpenType = (type: string | undefined): boolean => type !== undefined && !FINISHED_TYPES.has(type);

/**
 * Whether a state is one an open issue is in: every state before the closed ones.
 * @param state the workflow state to check
 */
export const isOpenState = (state: WorkflowState): boolean => isOpenType(state.type);

/** The label that puts an open issue in `state`, or null for Backlog, which is the absence of one. */
export const labelOfState = (state: WorkflowState): string | null => (state.name === UNLABELED_STATE ? null : `state: ${state.name}`);

/**
 * Whether a label is one this plugin keeps a state in.
 * @param label the label's name
 */
export const isStateLabel = (label: string): boolean => STATE_LABEL.test(label);

/**
 * The workflow state of an issue, from GitHub's `state` and `state_reason` and its labels' names. An open issue is in the latest state any of its state labels names, and in Backlog with
 * none it knows; a closed one is Canceled (`not_planned`), Duplicate (`duplicate`) or Done. GitHub Issues has no workflow states, so a state lives in a label and in the issue's open or closed state.
 * @param status the issue's GitHub state and state reason
 * @param labels the names of the issue's labels
 */
export function stateOf(status: StateStatus, labels: readonly string[]): WorkflowState {
  const reason = status.state_reason;
  if (status.state !== "open") return CLOSED_BY_REASON[reason ?? ""] ?? DONE;
  const named = labels.flatMap((label) => {
    const state = stateNamed(STATE_LABEL.exec(label)?.[1] ?? "");
    return state !== undefined && isOpenState(state) ? [state] : [];
  });
  let latest = BACKLOG;
  for (const state of named) if (state.position > latest.position) latest = state;
  return latest;
}

/**
 * The priority an issue's labels give it, the most urgent of its `priority:` labels, or 0 for none. GitHub Issues has no priorities, so one lives in a `priority:` label.
 * @param labels the names of the issue's labels
 */
export function priorityOf(labels: readonly string[]): number {
  const numbers = labels.flatMap((label) => {
    const number = PRIORITY_NUMBERS[(PRIORITY_LABEL.exec(label)?.[1] ?? "").trim().toLowerCase()];
    return number === undefined ? [] : [number];
  });
  return numbers.length === 0 ? 0 : Math.min(...numbers);
}

/**
 * An issue's labels as the board shows them, each with its group: every label but the state and priority ones, which the plugin reads as the state and the priority. GitHub Issues has no label groups, so a group is the part of a label before `: `.
 * @param labels the names of the issue's labels
 */
export function ticketLabelsOf(labels: readonly string[]): TicketLabel[] {
  return labels.filter((label) => !STATE_LABEL.test(label) && !PRIORITY_LABEL.test(label)).map((label) => {
    const grouped = GROUPED_LABEL.exec(label);
    return Object.freeze(grouped === null ? { name: label, group: null } : { name: grouped[2].trim(), group: grouped[1].trim() });
  });
}

/**
 * The key of an issue: `<prefix>-<number>`, the shape every tracker key has, so a folder or a branch can be named by it.
 * @param prefix the key's prefix, such as `GH`
 * @param number the issue number
 */
export const keyOf = (prefix: string, number: number): string => `${prefix}-${number}`;

/**
 * The issue number a key names, or null for a string that is not `<prefix>-<number>` of this prefix, in any case.
 * @param prefix the key's prefix
 * @param key the key to read
 */
export function numberOf(prefix: string, key: string): number | null {
  const match = /^([A-Za-z][A-Za-z0-9]*)-(\d+)$/.exec(key.trim());
  return match === null || match[1].toUpperCase() !== prefix.toUpperCase() ? null : Number(match[2]);
}

/**
 * The branch a ticket's pull request is made on: its key in lower case, which a title edit does not change.
 * @param prefix the key's prefix
 * @param number the issue number
 */
export const branchOf = (prefix: string, number: number): string => `${prefix.toLowerCase()}-${number}`;

/**
 * The issue number at the end of an issue's API address (`.../issues/12`), as GitHub gives a parent's `parent_issue_url`, or null.
 * @param url the issue's API address, or empty when there is none
 */
export function numberInUrl(url: string): number | null {
  const match = /\/issues\/(\d+)$/.exec(url);
  return match === null ? null : Number(match[1]);
}
