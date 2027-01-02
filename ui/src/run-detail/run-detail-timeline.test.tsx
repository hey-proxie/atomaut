import type { RunEvent, TicketProcessStep } from "../../../src/ticket-mode/queue/run-log.types.ts";
import type { State } from "../../test/run-detail/run-detail-stand.ts";
import { detailStand, RUNS_OF, STATES } from "../../test/run-detail/run-detail-stand.ts";
import type { RunFields } from "../../test/run-detail/run-detail-stand.types.ts";
import type { RunEntry } from "../runs/index.types.ts";
import { pageFor, screen, textOf, within } from "./run-detail-harness.tsx";
import { timelineOf } from "./run-timeline-model.ts";
import type { WakeEvent } from "./run-timeline-model/wake-row.types.ts";
const MINUTE = 60_000;
const NOW = 1000 * MINUTE;
const PULL = "https://github.com/a11ign/lab/pull/150";

const entry = (more: Record<string, unknown> = {}): RunEntry =>
  ({ ticket: { key: "A11-1", title: "t", url: "" }, phase: "running", model: "sonnet", effort: "high", queuedAt: NOW - 60 * MINUTE, ...more }) as unknown as RunEntry;
const rowsOf = (events: readonly RunEvent[], more: Record<string, unknown> = {}) => timelineOf(entry(more), events, NOW);

const refused = (verdict: "not-convinced" | "convinced" | "needs-decision"): RunEvent => ({ at: NOW - MINUTE, kind: "rereview", url: "https://github.com/o/r/pull/7", head: "a1b2c3d4", verdict, reasons: "why" });

const wake = (more: Partial<WakeEvent>): RunEvent => ({ at: NOW - MINUTE, kind: "wake", why: "finished", wait: "fleetJob job-4471", accepted: true, ...more });

const rowOfStep = (step: TicketProcessStep, detail = "") => {
  const [row] = rowsOf([{ at: NOW - MINUTE, kind: "ticket-process", name: "pages", step, detail }]);
  return [row?.text, row?.when, row?.tone];
};

const rowOfWake = (more: Partial<WakeEvent>) => {
  const [row] = rowsOf([wake(more)]);
  return [row?.text, row?.when, row?.tone];
};

describe("the Timeline's rows", () => {
  it("are newest first, each worded from its own event", () => {
    const rows = rowsOf([
      { at: NOW - 50 * MINUTE, kind: "queued", model: "sonnet", effort: "high", planFirst: true },
      { at: NOW - 40 * MINUTE, kind: "planned", link: null },
      { at: NOW - 30 * MINUTE, kind: "started", model: "opus", effort: "max", instance: "agents" },
      { at: NOW - 25 * MINUTE, kind: "pr-opened", url: PULL },
      { at: NOW - 20 * MINUTE, kind: "verdict", url: PULL, head: "1f6009d3a5c0", review: "approved" },
      { at: NOW - 10 * MINUTE, kind: "finished", outcome: "reviewed" },
    ], { phase: "finished", startedAt: NOW - 30 * MINUTE });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Run finished", "after 20m", "grey"],
      ["Approved at 1f6009d", "a11ign/lab #150 · 20 min ago", "green"],
      ["Pull request opened", "a11ign/lab #150 · 25 min ago", "violet"],
      ["Started", "30 min ago · opus/max", "grey"],
      ["Plan written", "40 min ago", "grey"],
      ["Queued", "50 min ago · sonnet/high, plan first", "grey"],
    ]);
  });

  it("word a run the board queued to fill an idle slot as that, and a run a person queued as Queued (A11-559)", () => {
    const rows = rowsOf([
      { at: NOW - 50 * MINUTE, kind: "queued", model: "sonnet", effort: "high", planFirst: false, by: "board", reason: "idle-fill" },
      { at: NOW - 40 * MINUTE, kind: "queued", model: "opus", effort: "high", planFirst: false },
    ], { phase: "queued" });
    expect(rows.map(({ text, when }) => [text, when])).toEqual([["Queued", "40 min ago · opus/high"], ["Queued by the board to fill an idle slot", "50 min ago · sonnet/high"]]);
  });

  it("say why the board queued a run (HEY-324)", () => {
    const rows = rowsOf((["unblocked", "operator", "something-new", "triage"] as const).map((reason, at) => ({ at: NOW - (30 - at) * MINUTE, kind: "queued", model: "opus", effort: "high", planFirst: false, by: "board", reason }) as never), { phase: "queued" });
    expect(rows.map(({ text }) => text)).toEqual(["Queued by the board: triage filed it", "Queued by the board", "Queued by the operator run", "Queued by the board: its blockers are done"]);
  });

  it("word a resume and a talk session that did not happen, amber for a resume only while it is the newest of a run still going (HEY-418)", () => {
    const events: readonly RunEvent[] = [
      { at: NOW - 3 * MINUTE, kind: "talk-dropped", step: "removed" },
      { at: NOW - 2 * MINUTE, kind: "talk-dropped", step: "failed", reason: "herdr refused" },
      { at: NOW - MINUTE, kind: "resumed" },
    ];
    expect(rowsOf(events).map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Working again", "1 min ago", "amber"],
      ["Talk session could not start", "2 min ago · herdr refused", "red"],
      ["Talk session removed before it started", "3 min ago", "grey"],
    ]);
    expect(rowsOf(events, { phase: "finished" })[0]?.tone).toBe("grey");
    expect(rowsOf([...events, { at: NOW, kind: "finished", outcome: "checked" }], { phase: "finished" })[1]?.tone).toBe("grey");
    expect(rowsOf([{ at: NOW - MINUTE, kind: "requeued", why: "cycle-broken" }]).map(({ text, when }) => [text, when])).toEqual([["Queued again", "1 min ago · the planner breaking a wait cycle"]]);
  });

  it("word every other kind of event, and a failed run in red", () => {
    const rows = rowsOf([
      { at: NOW - 9 * MINUTE, kind: "round", cause: "checks", reason: "lint is red" },
      { at: NOW - 8 * MINUTE, kind: "verdict", url: PULL, head: "abcdef0123", review: "changes-requested" },
      { at: NOW - 7 * MINUTE, kind: "needs-you", reason: "Overwrite?" },
      { at: NOW - 6 * MINUTE, kind: "answered", by: "respond" },
      { at: NOW - 5 * MINUTE, kind: "published", link: null },
      { at: NOW - 4 * MINUTE, kind: "merged", url: PULL },
      { at: NOW - 3 * MINUTE, kind: "requeued", why: "next-step" },
      { at: NOW - 2 * MINUTE, kind: "dismissed" },
      { at: NOW - 1 * MINUTE, kind: "removed" },
      { at: NOW - 30_000, kind: "finished", outcome: "crashed", reason: "out of memory" },
    ], { phase: "finished" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Run failed", "just now", "red"],
      ["Removed", "1 min ago", "grey"],
      ["Dismissed", "2 min ago", "grey"],
      ["Queued again", "3 min ago · the next plan step", "grey"],
      ["Pull request merged", "a11ign/lab #150 · 4 min ago", "violet"],
      ["Published", "5 min ago", "violet"],
      ["Answered", "6 min ago · Respond", "grey"],
      ["Waiting on a person", "7 min ago", "amber"],
      ["Changes requested at abcdef0", "a11ign/lab #150 · 8 min ago", "amber"],
      ["Fixing red checks", "9 min ago · lint is red", "amber"],
    ]);
  });

  it("HEY-225: word the requeue of what remains of a merged partial run", () => {
    const rows = rowsOf([{ at: NOW - 2 * MINUTE, kind: "requeued", why: "continue" }], { phase: "queued" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([["Queued again", "2 min ago · what remains of a merged partial run", "grey"]]);
  });

  it("HEY-82: a refused re-review that asks for a decision reads as one, not as an approval the door refused", () => {
    expect((["needs-decision", "convinced", "not-convinced"] as const).map((verdict) => rowsOf([refused(verdict)])[0]?.text)).toEqual(["rereview: needs a decision", "rereview: convinced, but the door refused it", "rereview: still not convinced"]);
  });

  it("say what a person typed into the run's terminal (HEY-5)", () => {
    const rows = rowsOf([{ at: NOW - 3 * MINUTE, kind: "pane-input", by: "person", sent: "text \"continue\"" }]);
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([["Typed into its terminal", "3 min ago · text \"continue\"", "grey"]]);
  });

  it("show the newest Started of a run still going in amber, and say a rebuilt event is from the run's times", () => {
    const going = timelineOf(entry({ startedAt: NOW - 52 * MINUTE }), [], NOW);
    expect(going.map(({ text, tone }) => [text, tone])).toEqual([["Started", "amber"], ["Queued", "grey"]]);
    expect(going[0]?.when).toContain("from the run's times");
    expect(timelineOf(entry({ startedAt: NOW - 52 * MINUTE, planned: true }), [], NOW)[0]?.when).toBe("52 min ago · sonnet/high, unattended plan · from the run's times");
  });

  it("end a run that asked a person in the Handed back board's words, in amber", () => {
    const rows = rowsOf([{ at: NOW - 3 * MINUTE, kind: "started", model: "sonnet", effort: "high", instance: null }, { at: NOW - 30_000, kind: "finished", outcome: "needs-human", reason: "which plan?" }], { phase: "finished" });
    expect(rows[0]).toEqual({ text: "Handed back to a person", when: "just now", tone: "amber" });
  });

  it("end a canceled ticket's run in the Cancelled board's words, and draw nothing for a run with no event", () => {
    const events: RunEvent[] = [{ at: NOW - 3 * MINUTE, kind: "started", model: "sonnet", effort: "high", instance: null }, { at: NOW - 30_000, kind: "finished", outcome: "stopped" }];
    expect(rowsOf(events, { phase: "finished", trackerState: "canceled" })[0]?.text).toBe("Ticket canceled in the tracker");
    expect(rowsOf(events, { phase: "finished" })[0]?.text).toBe("Run finished");
    expect(timelineOf({ ticket: { key: "A11-1" }, phase: "running" } as unknown as RunEntry, [], NOW)).toEqual([]);
  });
});

/** The words of each board's Timeline, newest first: the first and the last row. */
const BOARD_ROWS: Readonly<Record<Exclude<State, "loading" | "missing">, readonly [string, string]>> = {
  running: ["Started", "Started"], queued: ["Queued", "Queued"], blocked: ["Queued", "Queued"], needs: ["Waiting on a person", "Started"], handback: ["Handed back to a person", "Started"],
  awaiting: ["Pull request opened", "Started"], ready: ["Approved at 1f6009d", "Started"], done: ["Pull request merged", "Started"], failed: ["Run failed", "Started"], cancelled: ["Ticket canceled in the tracker", "Started"],
};

describe("the Timeline's round-cap rows", () => {
  it("word what the board did at the round cap (A11-343): the planner's round, its Decision, the wait on a ticket, and the round that follows", () => {
    const rows = rowsOf([
      { at: NOW - 6 * MINUTE, kind: "round", cause: "cap-planner", reason: "capture is red" },
      { at: NOW - 5 * MINUTE, kind: "cap", step: "decided", detail: "answer the comment and say capture is A11-61's" },
      { at: NOW - 4 * MINUTE, kind: "round", cause: "cap-round", reason: "capture is red" },
      { at: NOW - 3 * MINUTE, kind: "cap", step: "waiting", detail: "A11-341: capture stays red until its Auth0 fix merges" },
      { at: NOW - 2 * MINUTE, kind: "cap", step: "resumed", detail: "A11-341 merged its pull request" },
      { at: NOW - 1 * MINUTE, kind: "round", cause: "wait-ended", reason: "A11-341 merged its pull request" },
      { at: NOW - 30_000, kind: "cap", step: "planner", detail: null },
    ]);
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Sent to the planner at the round cap", "just now", "amber"],
      ["Round after the ticket it waited on merged", "1 min ago · A11-341 merged its pull request", "amber"],
      ["The ticket it waited on merged", "2 min ago · A11-341 merged its pull request", "green"],
      ["Planner marked the run as waiting on a ticket", "3 min ago · A11-341: capture stays red until its Auth0 fix merges", "amber"],
      ["One more round, with the planner's Decision", "4 min ago · capture is red", "amber"],
      ["Planner recorded a Decision", "5 min ago · answer the comment and say capture is A11-61's", "amber"],
      ["Planner deciding at the round cap", "6 min ago · capture is red", "amber"],
    ]);
  });
});

describe("the Timeline's dropped-round row", () => {
  it("says a Decisions round went unanswered, in amber, and any other dropped round in grey (HEY-196)", () => {
    const rows = rowsOf([
      { at: NOW - 3 * MINUTE, kind: "round-dropped", cause: "decisions", reason: "use a queue" },
      { at: NOW - 2 * MINUTE, kind: "round-dropped", cause: "feedback", reason: null },
      { at: NOW - 1 * MINUTE, kind: "round-dropped", cause: null, reason: null },
    ]);
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Queued round dropped before it started: its pull requests merged or closed", "1 min ago", "grey"],
      ["Queued round dropped before it started: its pull requests merged or closed", "Feedback round · 2 min ago", "grey"],
      ["Decisions round dropped before it started: the change to the ticket's Decisions went unanswered", "Meeting a change of the ticket's Decisions · use a queue · 3 min ago", "amber"],
    ]);
  });
});

describe("the Timeline's held-decision rows", () => {
  it("say no round could start for a change of the Decisions, in amber, and that it no longer waits, in grey (HEY-348)", () => {
    const rows = rowsOf([
      { at: NOW - 3 * MINUTE, kind: "decision-held", step: "held", reason: "use a queue", why: "HEY-1's workspace is open" },
      { at: NOW - 2 * MINUTE, kind: "decision-held", step: "held", reason: null, why: "HEY-1's workspace is open" },
      { at: NOW - 1 * MINUTE, kind: "decision-held", step: "cleared" },
    ]);
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["The change of the ticket's Decisions no longer waits for a round", "1 min ago", "grey"],
      ["No round could start for a change of the ticket's Decisions", "HEY-1's workspace is open · 2 min ago", "amber"],
      ["No round could start for a change of the ticket's Decisions", "HEY-1's workspace is open · use a queue · 3 min ago", "amber"],
    ]);
  });

  it("leaves the finish before a held decision the run's newest, so a canceled ticket still says so (HEY-348)", () => {
    const rows = rowsOf([
      { at: NOW - 2 * MINUTE, kind: "finished", outcome: "ready-pr" },
      { at: NOW - 1 * MINUTE, kind: "decision-held", step: "held", reason: null, why: "HEY-1's workspace is open" },
    ], { phase: "finished", trackerState: "canceled" });
    expect(rows.at(-1)?.text).toBe("Ticket canceled in the tracker");
  });
});

describe("the Timeline's settled-round row", () => {
  it("says a feedback round ended without a worker when the reviewer approved, with no word of a decision (HEY-363)", () => {
    const rows = rowsOf([{ at: NOW - 3 * MINUTE, kind: "round-dropped", cause: "feedback", reason: "requested changes", approved: [{ url: PULL, head: "8b3d0ba9d1b24e3b5828da68e14db3d2540d87f3" }] }]);
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Feedback round ended without a worker: the reviewer approved the pull request as it stands", "a11ign/lab #150 at 8b3d0ba · requested changes · 3 min ago", "grey"],
    ]);
  });

  it("says a Decisions round ended without a worker, in grey, with the pull request and head the reviewer approved (HEY-325)", () => {
    const rows = rowsOf([{ at: NOW - 3 * MINUTE, kind: "round-dropped", cause: "decisions", reason: "use a queue", approved: [{ url: PULL, head: "8b3d0ba9d1b24e3b5828da68e14db3d2540d87f3" }] }]);
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Decisions round ended without a worker: the reviewer read the decision and approved the pull request as it stands", "a11ign/lab #150 at 8b3d0ba · use a queue · 3 min ago", "grey"],
    ]);
  });
});

describe("the Timeline's base-merge rows", () => {
  it("word each base-merge step of a pull request the board brings up to date, and the step queued again after its conflict round (A11-286)", () => {
    const rows = rowsOf([
      { at: NOW - 6 * MINUTE, kind: "base-merge", url: PULL, base: "main", step: "merging" },
      { at: NOW - 5 * MINUTE, kind: "base-merge", url: PULL, base: "main", step: "behind" },
      { at: NOW - 4 * MINUTE, kind: "base-merge", url: PULL, base: "main", step: "round" },
      { at: NOW - 3 * MINUTE, kind: "base-merge", url: PULL, base: "main", step: "waiting" },
      { at: NOW - 2 * MINUTE, kind: "base-merge", url: PULL, base: "release/2", step: "capped" },
      { at: NOW - 1 * MINUTE, kind: "requeued", why: "conflict-round" },
      { at: NOW - 30_000, kind: "base-merge", url: PULL, base: null, step: "merging" },
    ], { phase: "queued" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["a11ign/lab #150 conflicts with its base: merging its base in", "just now", "violet"],
      ["Queued again", "1 min ago · after its conflict round", "grey"],
      ["a11ign/lab #150 conflicts with release/2: the board's rounds are used up; Respond to review starts another", "2 min ago", "amber"],
      ["a11ign/lab #150 conflicts with main: waits for the running worker", "3 min ago", "amber"],
      ["a11ign/lab #150 conflicts with main: conflict round started", "4 min ago", "amber"],
      ["a11ign/lab #150 is behind main: merging main in", "5 min ago", "violet"],
      ["a11ign/lab #150 conflicts with main: merging main in", "6 min ago", "violet"],
    ]);
  });
});

describe("the Timeline's model-change rows", () => {
  it("word a ticket queued again on another model, and say a run under way takes it from its next round (A11-543)", () => {
    const rows = rowsOf([
      { at: NOW - 2 * MINUTE, kind: "requeued", why: "choice", from: { model: "opus", effort: "medium" }, to: { model: "sonnet", effort: "high" } },
      { at: NOW - 1 * MINUTE, kind: "requeued", why: "choice", from: { model: "sonnet", effort: "high" }, to: { model: "opus", effort: "max" }, next: true },
    ], { phase: "running" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Model changed from sonnet/high to opus/max (from its next round)", "1 min ago", "grey"],
      ["Model changed from opus/medium to sonnet/high", "2 min ago", "grey"],
    ]);
  });
});

describe("the Timeline's cancelled-rerun rows", () => {
  it("word the rerun of a cancelled run that blocked an approved, armed pull request, and a rerun the code host refused (A11-342)", () => {
    const rows = rowsOf([
      { at: NOW - 3 * MINUTE, kind: "cancelled-rerun", url: PULL, head: "8b3d0ba9d1b24e3b5828da68e14db3d2540d87f3", checks: ["gate"], refused: "run 40438392613 cannot be rerun" },
      { at: NOW - 30_000, kind: "cancelled-rerun", url: PULL, head: "8b3d0ba9d1b24e3b5828da68e14db3d2540d87f3", checks: ["gate"] },
    ], { phase: "queued" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["a11ign/lab #150 is blocked behind a cancelled run of gate at 8b3d0ba9: reran it", "just now", "violet"],
      ["a11ign/lab #150 is blocked behind a cancelled run of gate at 8b3d0ba9: could not rerun it (run 40438392613 cannot be rerun)", "3 min ago", "amber"],
    ]);
  });

  it("word the stop, once the head's third cancelled run was read, in amber (A11-403)", () => {
    const rows = rowsOf([
      { at: NOW - 30_000, kind: "cancelled-rerun", url: PULL, head: "2f3f57e1d1b24e3b5828da68e14db3d2540d87f3", checks: ["gate"], stopped: true },
    ], { phase: "queued" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["a11ign/lab #150 is blocked behind a cancelled run of gate at 2f3f57e1: cancelled 3 times, the board has stopped rerunning it; a new push or a rerun clears it", "just now", "amber"],
    ]);
  });
});

describe("the Timeline's tracker-write rows", () => {
  it("word each failed write of the run's result to the tracker, with the error it gave (A11-304)", () => {
    const rows = rowsOf([
      { at: NOW - 3 * MINUTE, kind: "tracker-write", step: "retrying", failures: 1, error: "fetch failed" },
      { at: NOW - 2 * MINUTE, kind: "tracker-write", step: "refused", failures: 2, error: "Linear answered 400: Argument Validation Error" },
      { at: NOW - 1 * MINUTE, kind: "tracker-write", step: "gave-up", failures: 9, error: "fetch failed" },
    ], { phase: "running" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Recording the result in the tracker kept failing", "1 min ago · fetch failed", "red"],
      ["The tracker refused the result", "2 min ago · Linear answered 400: Argument Validation Error", "red"],
      ["Recording the result in the tracker failed, trying again", "3 min ago · fetch failed", "amber"],
    ]);
  });
});

describe("the Timeline's push-check rows", () => {
  it("word the board's own push when a worker handed back on lost push access: that it worked, and git's error when it failed twice (A11-346)", () => {
    const rows = rowsOf([
      { at: NOW - 2 * MINUTE, kind: "push-check", step: "failed", detail: "remote: Permission denied" },
      { at: NOW - 1 * MINUTE, kind: "push-check", step: "passed", detail: "announcement-emulator" },
    ], { phase: "running" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Push access checked by the board: it works", "1 min ago · announcement-emulator", "green"],
      ["Push access checked by the board: the push failed", "2 min ago · remote: Permission denied", "red"],
    ]);
  });
});

describe("the Timeline's wake rows", () => {

  it("say the board woke the worker and why: what it waited on finished or failed, or its wait passed its deadline (HEY-43)", () => {
    expect(rowOfWake({})).toEqual(["The board woke the worker because fleet job job-4471 finished", "1 min ago", "grey"]);
    expect(rowOfWake({ why: "failed", wait: "ciRun a11ign/agent-org#8812" })).toEqual(["The board woke the worker because CI run a11ign/agent-org#8812 failed", "1 min ago", "red"]);
    expect(rowOfWake({ why: "late", pending: "fleet job job-4471" })).toEqual(["The board woke the worker because its wait passed its deadline", "1 min ago · still pending: fleet job job-4471", "amber"]);
    expect(rowOfWake({ why: "late", wait: "background the capture shells" })).toEqual(["The board woke the worker because its wait passed its deadline", "1 min ago", "amber"]);
  });

  it("say a refused prompt woke nobody, with herdr's refusal (HEY-43)", () => {
    expect(rowOfWake({ accepted: false, refusal: "the pane is busy" })).toEqual(["The board's wake prompt was refused", "1 min ago · the pane is busy", "amber"]);
  });

  it("word each item of a wait, and show the wait as written when it holds a kind the page does not know (HEY-43)", () => {
    expect(rowOfWake({ wait: "pullRequest https://github.com/o/r/pull/7; ticket A11-9; session Run doctor" })[0]).toBe("The board woke the worker because pull request https://github.com/o/r/pull/7; ticket A11-9; the person's session: Run doctor finished");
    expect(rowOfWake({ wait: "fleetLease A11-794" })[0]).toBe("The board woke the worker because fleet lease A11-794 finished");
    expect(rowOfWake({ wait: "fleetFree" })[0]).toBe("The board woke the worker because the fleet to be free finished");
    expect(rowOfWake({ wait: "background" })[0]).toBe("The board woke the worker because background work finished");
    expect(rowOfWake({ wait: "fleetJob fj-1; rocket r-1" })[0]).toBe("The board woke the worker because fleetJob fj-1; rocket r-1 finished");
  });
});

describe("the Timeline on Run detail", () => {
  it.each(STATES.filter((state): state is Exclude<State, "loading" | "missing"> => state !== "loading" && state !== "missing"))("%s draws a Timeline of what the board recorded, after the pull requests", async (state) => {
    await pageFor(state);
    const heading = screen.getByRole("heading", { name: "Timeline" });
    const rows = [...within(heading.closest("section") as HTMLElement).getAllByRole("listitem")].map((row) => textOf(row.querySelector(".timeline-text > div")));
    expect([rows[0], rows.at(-1)]).toEqual([...BOARD_ROWS[state]]);
    const headings = [...document.querySelectorAll("h2")].map((each) => textOf(each));
    expect(headings.indexOf("Timeline")).toBeGreaterThan(headings.indexOf("Pull requests"));
    expect(textOf(heading.closest("section"))).not.toContain("from the run's times");
  });

  it("draws the events a run's own times rebuild when the board recorded none, and says so", async () => {
    const run = RUNS_OF.done.runs[0] as RunFields;
    await pageFor("done", detailStand("done", { runs: [run] }));
    const section = screen.getByRole("heading", { name: "Timeline" }).closest("section") as HTMLElement;
    expect(textOf(section)).toContain("from the run's times");
    expect(within(section).getAllByRole("listitem").length).toBeGreaterThan(1);
  });
});

describe("the Timeline's command-stopped rows", () => {
  it("say the board stopped a run's command, which it held, and for how long, in amber (HEY-159)", () => {
    const rows = rowsOf([{ at: NOW - 3 * MINUTE, kind: "command-stopped", command: "ugrep -rli foresay .", pid: 4242, resource: "io", heldMs: 10 * MINUTE, figure: "41.0 GB" }], { phase: "running" });
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Command stopped by the board: ugrep -rli foresay .", "held the host's disk for 10 min while others waited · 3 min ago", "amber"],
    ]);
  });

  it("say a command was stopped for memory, and past what when the event says (HEY-467)", () => {
    const stop = { at: NOW - MINUTE, kind: "command-stopped", command: "sw-full-test", pid: 7, resource: "memory", heldMs: MINUTE, figure: "3.0 GB" } as const;
    const rows = rowsOf([stop, { ...stop, figure: "" }], { phase: "running" });
    expect(rows.map(({ text, tone }) => `${text} ${tone}`)).toEqual(["Command stopped for memory: sw-full-test amber", "Command stopped for memory: sw-full-test amber"]);
    expect(rows.map(({ when }) => when)).toEqual(expect.arrayContaining(["1 min ago", "grew past 3.0 GB · 1 min ago"]));
  });

  it("say CPU for a cpu hold", () => {
    const rows = rowsOf([{ at: NOW - MINUTE, kind: "command-stopped", command: "node burn.js", pid: 7, resource: "cpu", heldMs: 10 * MINUTE, figure: "12.0 CPU min" }], { phase: "running" });
    expect(rows[0]?.when).toBe("held the host's CPU for 10 min while others waited · 1 min ago");
  });
});

describe("the Timeline's ticket process rows", () => {

  it.each([
    ["started", "Process pages started", "grey"],
    ["stopped", "Process pages stopped", "grey"],
    ["ended", "Process pages ended by itself", "grey"],
    ["failed", "Process pages stopped after 4 failed starts", "red"],
    ["limit", "Process pages stopped at its time limit", "amber"],
    ["ticket-ended", "Process pages stopped: the ticket ended", "grey"],
    ["lost", "Process pages lost", "red"],
  ] as const)("say what happened to a process of the ticket: %s (HEY-261)", (step, text, tone) => {
    expect(rowOfStep(step)).toEqual([text, "1 min ago", tone]);
  });

  it("say why before how long ago, when the event says why (HEY-261)", () => {
    expect(rowOfStep("failed", "port 8080 is in use")[1]).toBe("port 8080 is in use · 1 min ago");
  });
});

describe("the Timeline of a run whose ticket request found nothing to file (HEY-555)", () => {
  const ended: RunEvent = { at: NOW - MINUTE, kind: "request-ended", request: "w1", reason: "fixed already\nmore", tickets: [] };

  it("says so in grey with the first line of why, and leaves the newest step of the run as it was", () => {
    const rows = rowsOf([{ at: NOW - 30 * MINUTE, kind: "started", model: "opus", effort: "max", instance: "agents" }, ended]);
    expect(rows.map(({ text, when, tone }) => [text, when, tone])).toEqual([
      ["Asked for a ticket: nothing to file", "1 min ago · fixed already", "grey"],
      ["Started", "30 min ago · opus/max", "amber"],
    ]);
  });
});
