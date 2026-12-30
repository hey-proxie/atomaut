/** Trackers that keep each ticket's state, to complete it or move it and back, and record what they were asked. */

import type { TicketSource } from "../../../../plugins/contracts/tracker.types.ts";
import { endedOn } from "../run-setup-fixture.test.support.ts";
import { source, ticket } from "../run-setup-fixture/default-tracker.test.support.ts";
import type { DoneControl, RestoreControl, StateMove, TicketTextUpdate, TrackerCall } from "./state-tracker.test.support.types.ts";

/**
 * The run of NBF-1 ended on `outcome`, with its ticket held In Progress as the board holds a worked ticket.
 * @param outcome the outcome file the run ends with
 * @param made the tracker the run is read through, with its recorded calls
 * @param extra further options for the run's setup
 */
export const doneRun = (outcome: Record<string, unknown>, made: ReturnType<typeof doneTracker>, extra: Record<string, unknown> = {}) =>
  endedOn(outcome, { max: 1, keys: ["NBF-1"], tickets: { workingState: "In Progress" }, options: { source: made.tracker, ...extra } });

/**
 * A tracker that holds NBF-1 in `In Progress` and completes it, updates its text and reads it back, recording each call. `control` holds, refuses or
 * answers each call: `hold` keeps `complete` open, `refuse` throws from it, and `note` is the tracker's answer when it cannot complete the ticket.
 * @param title the ticket's title as the tracker holds it
 */
export function doneTracker(title = "Old title") {
  const { tracker: base, current } = stateTracker();
  const calls: TrackerCall[] = [];
  const control: DoneControl = { hold: null, refuse: null, note: null, refuseUpdate: false, title };
  const tracker: TicketSource = { ...base,
    read: async (key) => ({ ...ticket(key), title: control.title, description: "Old description" }),
    complete: completeDoneOf(current, calls, control),
    updateTicketText: updateTicketTextOf(calls, control) };
  return { tracker, current, calls, control };
}

function completeDoneOf(current: Map<string, string>, calls: TrackerCall[], control: DoneControl) {
  return async (key: string, comment: string) => {
    calls.push({ op: "complete", args: [key, comment] });
    if (control.hold !== null) await control.hold;
    if (control.refuse !== null) throw new Error(control.refuse);
    if (control.note !== null) return control.note;
    current.set(key, "Done");
    return null;
  };
}

function updateTicketTextOf(calls: TrackerCall[], control: DoneControl) {
  return async (key: string, text: TicketTextUpdate) => {
    calls.push({ op: "updateTicketText", args: [key, text] });
    if (control.refuseUpdate) throw new Error("Linear refused the update");
    Object.assign(control, { title: text.title ?? control.title });
  };
}

/**
 * A tracker that keeps each ticket's state by name, as Linear does: a ticket still in Todo moves to the working state, and a restore moves it back
 * only while it is still there. `control.refuseRestore` is the message a restore is refused with, while it is set, and `control.hold` keeps a restore
 * waiting until it resolves.
 */
export function stateTracker() {
  const current = new Map([["NBF-1", "Todo"]]);
  const control: RestoreControl = { refuseRestore: null, hold: null };
  const tracker: TicketSource = { ...source,
    moveToWorkingState: moveToWorkingOf(current),
    restoreState: restoreStateOf(current, control) };
  return { tracker, current, control };
}

function moveToWorkingOf(current: Map<string, string>) {
  return async (key: string, state: string) => {
    const from = current.get(key) ?? "Todo";
    if (from !== "Todo") return { moved: null, note: null };
    current.set(key, state);
    return { moved: { from, to: state }, note: null };
  };
}

function restoreStateOf(current: Map<string, string>, control: RestoreControl) {
  return async (key: string, move: StateMove) => {
    if (control.hold !== null) await control.hold;
    if (control.refuseRestore !== null) throw new Error(control.refuseRestore);
    if (current.get(key) === move.to) current.set(key, move.from);
    return null;
  };
}
