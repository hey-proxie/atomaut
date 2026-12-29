import { runActions } from "../../../src/ticket-mode/board-view/pull-status-and-notes/run-actions.ts";
import { queueFor, runFor } from "../../test/run-detail/run-detail-runs.ts";
import type { RunEntry } from "../runs/index.types.ts";
import { headerActionsOf, terminalHrefOf, timesOf } from "./run-detail-model.ts";

function expectRunActionsAsVerbs(state: Parameters<typeof runFor>[0]): void {
  const entry = runFor(state);
  const queue = queueFor(state);
  expect(headerActionsOf(entry, queue).map(({ verb }) => verb), state).toEqual(runActions(entry, queue.publish, queue.entries));
}

describe("the header", () => {
  it("is the verbs runActions returns, in its order, with the board's words and the backend's titles", () => {
    for (const state of ["running", "queued", "blocked", "needs", "handback", "awaiting", "ready", "done", "failed", "cancelled"] as const) expectRunActionsAsVerbs(state);
  });


  it("names Stop and Dismiss as the boards do, and colours them", () => {
    const actions = headerActionsOf(runFor("running"), queueFor("running"));
    expect(actions).toEqual([{ verb: "stop", label: "Stop", title: "Stop run", tone: "danger" }]);
    const finished = headerActionsOf(runFor("failed"), queueFor("failed"));
    expect(finished.map(({ label, tone }) => [label, tone])).toEqual([["Retry", "default"], ["Talk to it", "default"], ["Dismiss", "muted"]]);
    expect(finished.at(-1)?.title).toMatch(/^Take this run off the board/);
  });

  it("says Not started and Queued for a run on the queue, and Running or Ran with when it started otherwise", () => {
    expect(timesOf(runFor("queued"), Date.now())).toEqual({ timing: "Not started", started: "Queued 2 min ago" });
    expect(timesOf(runFor("running"), Date.now())).toEqual({ timing: "Running 52m", started: "Started 52 min ago" });
    expect(timesOf(runFor("ready"), Date.now())).toEqual({ timing: "Ran 14m", started: "Started 20 min ago" });
  });

  it("has a terminal link only for a run whose actions offer no talk verb, that holds a pane, on a machine that names a terminal", () => {
    const connection = { name: "personal", kind: "ssh" } as const;
    const live = { ...runFor("running"), workspace: "ws-1", pane: "p-1" } as RunEntry;
    const template = "https://worker.example/{workspace}/{pane}";
    const stop = headerActionsOf(live, queueFor("running"));
    expect(terminalHrefOf(live, stop, { terminal: template, connection })).toBe(`/c/personal/terminal?link=${encodeURIComponent("https://worker.example/ws-1/p-1")}`);
    expect(terminalHrefOf(live, stop, { terminal: null, connection })).toBeNull();
    expect(terminalHrefOf(live, stop, { terminal: template, connection: null })).toBeNull();
    expect(terminalHrefOf({ ...live, workspace: undefined, pane: undefined } as RunEntry, stop, { terminal: template, connection })).toBeNull();
    expect(terminalHrefOf({ ...live, pane: undefined } as RunEntry, stop, { terminal: template, connection })).toBeNull();
    const talking = { ...live, talk: true } as RunEntry;
    const talkingActions = headerActionsOf(talking, queueFor("running"));
    expect(terminalHrefOf(talking, talkingActions, { terminal: template, connection })).toBeNull();
  });
});
