import { queueFor, runFor } from "../../../test/run-detail/run-detail-runs.ts";
import { queueOf, type State } from "../../../test/run-detail/run-detail-stand.ts";
import type { RunEntry } from "../../runs/index.types.ts";
import { statusWordOf } from "../run-detail-model.ts";
import { boardOf, drawnBoardOf } from "./board.ts";
import { calloutOf } from "./callout.ts";
import { readyPullOf } from "./merge-row.ts";

const calloutFor = (state: State) => calloutOf(runFor(state), queueFor(state), boardOf(runFor(state), queueFor(state)));
const parkedRun = () => ({ ...runFor("running"), working: { reason: "waits", at: Date.now(), waiting: true, waits: [{ kind: "ticket", key: "A11-229", until: "done" }], waitText: "Waiting on ticket A11-229 (In Progress)" } }) as unknown as RunEntry;

describe("the callout of a run whose pull request is approved and not merging (A11-291)", () => {
  const PULL = "https://github.com/a11ign/plugin/pull/10";
  const REASON = "a11ign/plugin has no merge flow: auto-merge is not allowed, no .github/workflows/auto-arm.yml";
  const stuck = () => ({ ...runFor("awaiting"), outcome: { kind: "ready-pr", prs: [{ repo: "plugin", url: PULL }] }, pullHeads: { [PULL]: { head: "91cfe96d0a1b", approved: true, review: "approved", red: [], pending: [], unmergedSince: 1, notMerging: REASON } } }) as unknown as RunEntry;

  it("is titled Approved, not merging and says why, on the Awaiting board, which draws no icon", () => {
    const entry = stuck();
    const queue = queueOf([entry as never]);
    expect(boardOf(entry, queue)).toBe("awaiting");
    const callout = calloutOf(entry, queue, "awaiting");
    expect(callout.title).toBe("Approved, not merging");
    expect(callout.paragraphs[0]).toBe(`Approved, not merging: a11ign/plugin #10 at 91cfe96d, ${REASON}`);
    expect(statusWordOf(entry, queue)).toBe("Approved, not merging");
  });

  it("leaves the title of a draft that is Awaiting review as it was", () => {
    const entry = runFor("awaiting");
    expect(calloutOf(entry, queueFor("awaiting"), "awaiting").title).toBe("Draft pull request. Waiting for you to approve.");
  });
});

describe("the callout of a run whose block is being re-reviewed (HEY-277)", () => {
  const PULL = "https://github.com/a11ign/plugin/pull/10";

  it("is titled Awaiting review, not as a draft, and says the reviewer is looking again, with the question beneath", () => {
    const entry = { ...runFor("awaiting"), outcome: { kind: "needs-human", reason: "The round ended with no reply." }, review: [{ repo: "plugin", url: PULL }], outcomeBlocks: { [PULL]: "91cfe96d0a1b" }, rereviewing: [PULL] } as unknown as RunEntry;
    const queue = queueOf([entry as never]);
    const callout = calloutOf(entry, queue, boardOf(entry, queue));
    expect(callout.title).toBe("Awaiting review");
    expect(callout.paragraphs).toEqual(["The reviewer is looking again at a11ign/plugin #10 at `91cfe96d`", "The round ended with no reply."]);
  });
});

describe("the callout of a run Awaiting review that is not a draft (HEY-377)", () => {
  const PULL = "https://github.com/a11ign/plugin/pull/10";
  const head = { head: "58848c34d0a1", approved: false, review: "none", red: [] as string[], pending: [] as string[] };

  const calloutFor = (outcome: object, pull: object, fields: object = {}) => {
    const entry = { ...runFor("awaiting"), ...fields, outcome, pullHeads: { [PULL]: pull } } as unknown as RunEntry;
    const queue = queueOf([entry as never]);
    expect(boardOf(entry, queue)).toBe("awaiting");
    return calloutOf(entry, queue, "awaiting");
  };

  it("titles a ready pull request with no review yet Awaiting review, with its review wait beneath", () => {
    const callout = calloutFor({ kind: "ready-pr", prs: [{ repo: "plugin", url: PULL }] }, head);
    expect(callout.title).toBe("Awaiting review");
    expect(callout.paragraphs).toEqual(["review: none yet at 58848c34"]);
  });

  it("titles a reviewed pull request with a red check Awaiting review, with the check beneath", () => {
    const callout = calloutFor({ kind: "reviewed", prs: [{ repo: "plugin", url: PULL }] }, { ...head, approved: true, review: "approved", red: ["gate"] });
    expect(callout.title).toBe("Awaiting review");
    expect(callout.paragraphs).toEqual(["checks red: gate"]);
  });

  it("titles a needs-human run whose pull request was answered Awaiting review", () => {
    const answered = { review: [{ repo: "plugin", url: PULL }], outcomeHeads: { [PULL]: "91cfe96d0a1b" } };
    expect(calloutFor({ kind: "needs-human", reason: "Which one?" }, head, answered).title).toBe("Awaiting review");
  });
});

describe("the callout of a run parked on a wait (A11-272)", () => {

  it("is titled Waiting, not Working, and says what it waits on and until when", () => {
    const entry = parkedRun();
    const queue = queueOf([entry as never]);
    const callout = calloutOf(entry, queue, boardOf(entry, queue));
    expect(callout.title).toBe("Waiting");
    expect(callout.paragraphs[0]).toMatch(/^Waiting on ticket A11-229 \(In Progress\), until \d\d:\d\d$/);
    expect(statusWordOf(entry, queue)).toBe("Waiting");
  });

  it("draws the header with the Queued board's still ring and quiet colour, not the turning spinner, and a run at work keeps the spinner", () => {
    const entry = parkedRun();
    const queue = queueOf([entry as never]);
    expect(drawnBoardOf(entry, queue, "running")).toBe("queued");
    expect(drawnBoardOf(runFor("running"), queueFor("running"), "running")).toBe("running");
    expect(drawnBoardOf(runFor("done"), queueFor("done"), "done")).toBe("done");
  });

  it("is still titled Working for a run at work", () => {
    expect(calloutOf(runFor("running"), queueFor("running"), "running").title).toBe("Working");
  });

  it("names the wait cycle a queued ticket is in, as a paragraph of its callout", () => {
    const files = ["lab:middleware/runtime/main.py"];
    const parked = { ...parkedRun(), ticket: { key: "A11-231" }, paths: files } as unknown as RunEntry;
    const held = { ...runFor("queued"), ticket: { key: "A11-229" }, paths: files, blockers: undefined } as unknown as RunEntry;
    const queue = queueOf([parked as never, held as never]);
    expect(calloutOf(held, queue, "queued").paragraphs).toContain("in a wait cycle: A11-229 → A11-231 → A11-229");
  });
});

describe("the callout says the backend's own words", () => {

  it("says what a running worker is waiting on (workingNote), under the board's title", () => {
    expect(calloutFor("running")).toEqual({ title: "Working", paragraphs: ["Waiting for fleet:patch --apply to finish on a11y-worker-11. The remaining steps start when it does."], help: null });
  });

  it("says what a waiting agent's dialog says (promptNote), then the board's help line", () => {
    expect(calloutFor("needs")).toEqual({ title: "Needs you", paragraphs: ["Off the escalation list: Waiting on a person: Do you want to overwrite fleet.ts?"], help: "The agent is waiting on a dialog in its session. Talk to it opens that session in herdr." });
  });

  it("says what a run handed back, then the board's other help line", () => {
    expect(calloutFor("handback")).toEqual({ title: "Needs you", paragraphs: ["Off the escalation list: Two plans disagree about who owns the retry: which one should win?"], help: "Talk to it opens this run's own session in herdr, with everything it knew." });
  });

  it("says what a blocked run waits on (waitNote)", () => {
    expect(calloutFor("blocked")).toEqual({ title: "Blocked", paragraphs: ["Waits on A11-183: both touch fleet.ts; still held: it is at work"], help: null });
  });

  it("says nothing of a queued run that waits on nothing, rather than the board's example", () => {
    expect(calloutFor("queued")).toEqual({ title: "Queued", paragraphs: [], help: null });
  });

  it("says the reason a run failed", () => {
    expect(calloutFor("failed")).toEqual({ title: "Failed", paragraphs: ["The worker's session ended with an error: out of memory"], help: null });
  });

  it("says what completed a Completed run (completedLine)", () => {
    expect(calloutFor("done").paragraphs).toEqual(["completed: a11ign/lab #149, a11ign/a11ign #5801 merged"]);
  });

  it("says the pool's review line of a Ready to merge run's pull request, with the board's title", () => {
    expect(calloutFor("ready")).toEqual({ title: "Approved. Waiting for you to merge.", paragraphs: ["a11ign/lab #150: approved at 1f6009d"], help: null });
  });

  it("says nothing of a draft awaiting approval or a cancelled run that the backend has no words for", () => {
    expect(calloutFor("awaiting")).toEqual({ title: "Draft pull request. Waiting for you to approve.", paragraphs: [], help: null });
    expect(calloutFor("cancelled")).toEqual({ title: "Cancelled", paragraphs: [], help: null });
  });

  it("adds the question a worker asked as a second paragraph", () => {
    const entry = { ...runFor("handback"), handedBack: "the board stopped answering its review" } as RunEntry;
    expect(calloutOf(entry, queueFor("handback"), "handback").paragraphs).toEqual(["Off the escalation list: the board stopped answering its review", "Off the escalation list: Two plans disagree about who owns the retry: which one should win?"]);
  });

  it("adds a declined safety prompt beside what a running worker is doing", () => {
    const entry = { ...runFor("running"), declined: { command: "rm -rf /" } } as RunEntry;
    expect(calloutOf(entry, queueFor("running"), "running").paragraphs).toEqual(["Waiting for fleet:patch --apply to finish on a11y-worker-11. The remaining steps start when it does.", "A safety prompt was declined automatically: rm -rf /"]);
  });

  it("opens the Ready board's first open pull request, and none when it has none or its address is not http", () => {
    expect(readyPullOf(runFor("ready"))).toEqual({ href: "https://github.com/a11ign/lab/pull/150", label: "Open #150 on GitHub" });
    expect(readyPullOf(runFor("running"))).toBeNull();
    const unsafe = { ...runFor("ready"), outcome: { kind: "reviewed", prs: [{ repo: "a11ign/lab", url: "javascript:alert(1)" }] } } as RunEntry;
    expect(readyPullOf(unsafe)).toBeNull();
  });
});
