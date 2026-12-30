/**
 * The waits of a row: the ones a record places in time, the approved draft's and the reviews'.
 */
import type { TraceEvent } from "../../store.ts";
import type { Wait, waterfall } from "../../waterfall/waterfall.ts";
import { GATE, laneOf } from "./lanes.ts";
import type { WaitSegment } from "./row-model.types.ts";
import type { LabelCloser } from "./waits.types.ts";

const APPROVED = "APPROVED";

/**
 * The waits a RECORD places in time: an order deferred for a busy seat, and each label put on and taken off.
 * @param events the row's events, in time order
 * @param now the reading's time, which closes a label still on
 */
export function recordedWaits(events: TraceEvent[], now: number): WaitSegment[] {
  const deferrals = events.filter((event) => event.kind === "deferral").map((event) => ({
    lane: laneOf(event.session) ?? GATE, from: event.startedAt ?? event.at, to: event.completedAt ?? event.at, source: "deferral-log", inferred: false, evidence: [event.id],
    text: `order ${event.causeKey} deferred for busy ${event.session} (${event.how})` }));
  return [...deferrals, ...labelWaits(events, now)];
}

/**
 * The waits of the labels: each one runs from the label's put to its take off, or to the reading when it is still on.
 * @param events the row's events, in time order
 * @param now the reading's time, which closes a label still on
 */
function labelWaits(events: TraceEvent[], now: number): WaitSegment[] {
  const on: Map<string, TraceEvent> = new Map();
  const labels: WaitSegment[] = [];
  const close: LabelCloser = (put, to) => {
    labels.push({ lane: GATE, from: put.at, to, source: "label", inferred: false, evidence: [put.id], text: `label ${put.name} on (put on by ${put.actor ?? null})` });
  };
  const labelEvents = events.filter((one) => one.source === "github" && (one.kind === "labeled" || one.kind === "unlabeled") && one.name);
  for (const event of labelEvents) pairLabelEvent(event, on, close);
  for (const put of on.values()) close(put, now);
  return labels;
}

/** `event` put into `on` when it puts a label on, or `close`d against the event that did when it takes one off. */
function pairLabelEvent(event: TraceEvent, on: Map<string, TraceEvent>, close: LabelCloser) {
  const key = `${event.row ?? ""}/${event.pr ?? ""}\t${event.name}`;
  const put = on.get(key);
  if (!put && event.kind === "labeled") on.set(key, event);
  else if (put && event.kind === "unlabeled") {
    close(put, event.at);
    on.delete(key);
  }
}

/**
 * A draft approved and not yet marked ready, INFERRED as the waterfall infers it (`approvedDraftSource`): it waits on the session the ledger's orders about it went to. The words and the
 * evidence are the waterfall's own, read back from its waits, so the page can never say a different thing about it; the PLACE is the approval to the ready mark.
 * @param events the row's events, in time order
 * @param wf the waterfall of the row, whose approved-draft waits are read back
 */
export function approvedDraftWaits(events: TraceEvent[], wf: ReturnType<typeof waterfall>): WaitSegment[] {
  const waits = wf.phases.flatMap((phase) => phase.waits).filter((wait) => wait.source === "approved-draft");
  const pulls = [...new Set(events.flatMap((event) => (event.source === "github" && typeof event.pr === "number" ? [event.pr] : [])))];
  return pulls.flatMap((pr) => approvedDraftWait(pr, events, waits));
}

function approvedDraftWait(pr: number, events: TraceEvent[], waits: Wait[]): WaitSegment[] {
  const approval = events.find((event) => event.kind === "reviewed" && event.pr === pr && event.state === APPROVED);
  const ready = events.find((event) => event.kind === "ready_for_review" && event.pr === pr);
  if (!approval || !ready || approval.at >= ready.at) return [];
  const named = waits.find((wait) => wait.label.startsWith(`approved draft #${pr} `));
  const sessions = events.filter((event) => event.kind === "wake" && event.pr === pr && event.at >= approval.at && event.at <= ready.at).map((event) => event.session);
  const lane = sessions.map(laneOf).find((one) => one !== null) ?? GATE;
  return [{ lane, from: approval.at, to: ready.at, source: "approved-draft", inferred: true, evidence: named?.evidence ?? [], text: named?.label ?? `approved draft #${pr} not yet marked ready` }];
}

/**
 * The waterfall's review runs: a push or ready mark to the review after it, on the reviewer's lane.
 * @param wf the waterfall of the row
 * @param pulls the pull request numbers the row's events name, in the order they first appear
 */
export function reviewWaits(wf: ReturnType<typeof waterfall>, pulls: number[]): WaitSegment[] {
  const review = wf.phases.find((phase) => phase.phase === "review");
  return (review?.runs ?? []).map((run) => {
    const pr = Number(/^#(\d+) /.exec(run.label)?.[1] ?? pulls[0]);
    return { lane: `reviewer-${pr}`, from: run.from, to: run.end, source: "review", inferred: false, evidence: [], text: `waiting for a review: ${run.label}${run.state === "open" ? " (still open)" : ""}` };
  });
}
