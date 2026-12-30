/** A state change written to an issue: the labels in one edit, then the board Status. */

import type { ItemRef, StateChange, TicketState } from "../../../../src/ticket-port/port.types.ts";
import type { IssueNode, LabelEdits, Repository, StateEdit, StateTables, Vocab } from "../adapter.types.ts";
import { labelOfFlag } from "./flags.ts";
import { readNode } from "./issue-read.ts";
import { labelsOf, STATUS_OF, statusOf } from "./states.ts";

export function wasStateChanged(repository: Repository, target: ItemRef, change: StateChange): boolean {
  const node = readNode(repository, target.id);
  if (node === null) throw new Error(`changeState: could not read ${target.scope}#${target.id}, so nothing was written`);
  const edit = editOf(repository.vocab, node, change);
  if (edit.add.size === 0 && edit.remove.size === 0 && edit.status === null) return false;
  writeEdit(repository, target, edit);
  return true;
}

/** What `change` writes to the issue `node`, leaving out what the issue already has, in the project's `vocab`. */
function editOf(vocab: Vocab, node: IssueNode, change: StateChange): StateEdit {
  const have = new Set(labelsOf(node));
  const byState = stateLabelEdits(vocab.tables, have, change.state);
  const edit: StateEdit = { add: new Set(byState.add), remove: new Set(byState.remove), status: change.state === undefined ? null : statusToWrite(node, vocab.board.number, change.state) };
  const addFlags = change.addFlags ?? [];
  for (const flag of addFlags) if (!have.has(labelOfFlag(flag, vocab.labels))) edit.add.add(labelOfFlag(flag, vocab.labels));
  const removeFlags = change.removeFlags ?? [];
  for (const flag of removeFlags) if (have.has(labelOfFlag(flag, vocab.labels)) && !edit.add.has(labelOfFlag(flag, vocab.labels))) edit.remove.add(labelOfFlag(flag, vocab.labels));
  return edit;
}

/** The state labels a change to `state` adds and removes, in the `tables`' words and given the labels `have`: none for no state. */
function stateLabelEdits(tables: StateTables, have: ReadonlySet<string>, state: TicketState | undefined): LabelEdits {
  if (state === undefined) return { add: [], remove: [] };
  const want = tables.stateLabel[state];
  return { add: want === undefined || have.has(want) ? [] : [want], remove: tables.stateOfLabel.keys().filter((label) => label !== want && have.has(label)).toArray() };
}

/** The board Status a change to `state` moves the issue `node` to on board `boardNumber`, or `null` when the state has no Status or the issue is on it already. */
function statusToWrite(node: IssueNode, boardNumber: number, state: TicketState): string | null {
  const named = STATUS_OF[state];
  return named === null || statusOf(node, boardNumber) === named ? null : named;
}

/**
 * Writes `edit` for `target` in `repository`: the labels in one edit, then the board Status. The labels are what the gate claims on, so they land first.
 * @param repository the repository the item is in
 * @param target the item to write
 * @param edit the labels to add and remove, and the Status to move to
 */
function writeEdit(repository: Repository, target: ItemRef, edit: StateEdit): void {
  if (edit.add.size > 0 || edit.remove.size > 0) editLabels(repository, target, edit);
  if (edit.status !== null) repository.moveStatus(target.id, edit.status);
}

/** Edits the labels of `target` in `repository` by the labels `edit` adds and removes. */
function editLabels(repository: Repository, target: ItemRef, edit: StateEdit): void {
  const arguments_ = ["issue", "edit", String(target.id), "--repo", target.scope];
  if (edit.add.size > 0) arguments_.push("--add-label", [...edit.add].join(","));
  if (edit.remove.size > 0) arguments_.push("--remove-label", [...edit.remove].join(","));
  repository.run(arguments_);
}
