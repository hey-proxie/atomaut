// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh`, `herdr` and `git` here is answered in this process or an injected seam; nothing imported reaches the real one
/**
 * Pins the teardown of a restored reviewer workspace: one whose label is an instance's and that is not in the registry is ended when its pull request's own repository closes or merges it, and left when open or unreadable.
 * Every clock and listing is injected; the ones the tick would start are answered in this process.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, rmSync, readFileSync, existsSync } from "node:fs";
import { basename, join } from "node:path";
import { answeringProgramsSync } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { endFinishedReviewers, restoredReviewers, tearDownReviewers } from "../../wake/seat-reset.ts";
import { reviewerPathsFrom } from "../../wake/reviewer-tokens-and-checkouts.ts";
import { promptOnScreen, readPromptPanes, panePromptOrdersNow, PROMPT_SCREENS } from "../../wake.ts";
import { panePromptReading } from "../../org-health/overdue-readings.ts";
import { PANE_PROMPT_MINUTES, SIGNALS } from "../../org-health/thresholds.ts";
import { REPO } from "../../project/project-identity.ts";
import type { FakeHerdr, HerdrWorkspace, LiveStatuses, PaneStall, SaidAnswer, TearDownRun } from "./reviewer-restored-by-herdr.types.ts";

const T0 = 1_791_000_000_000;
const RESTORED = "reviewer-agent-org-36";

/**
 * One teardown pass with the seams recorded: `given.states` answers each `repo-key/number` it is asked about, and a missing one is "could not read".
 * @param live the live workspaces, each label mapped to its agent status
 * @param given the options of the pass
 * @param given.states the answer for each `repo-key/number` the pass asks about
 */
function sweep(live: LiveStatuses, { states = { "agent-org/36": "closed" } as Record<string, string | null> } = {}) {
  const asked: string[] = [];
  const closed: string[] = [];
  const removed: string[] = [];
  const lines: Record<string, unknown>[] = [];
  const warns: string[] = [];
  const run = (commandArguments: string[]) => {
    const said = commandArguments.join(" ");
    if (said.endsWith("workspace list")) {
      return JSON.stringify({ result: { workspaces: Object.entries(live).map(([label, agent_status], i) => ({ label, agent_status, workspace_id: `w${i}` })) } });
    }
    if (said.includes("workspace close")) closed.push(said);
    return "{}";
  };
  const got = endFinishedReviewers(Object.entries(live).map(([label, status]) => ({ label, status })), {
    registry: {}, now: T0, run,
    prState: (pr: number, key: string) => { asked.push(`${key}/${pr}`); return states[`${key}/${pr}`] ?? null; },
    removeCheckout: (session: string, pr: number, key: string) => { removed.push(`${session}:${pr}:${key}`); return null; },
    record: (line: object) => { lines.push(line as Record<string, unknown>); }, warn: (line: string) => { warns.push(line); },
  } as never);
  return { got, asked, closed, removed, lines, warns };
}

test("#3458 (positive control) a restored workspace with an EMPTY registry and a MERGED pull request is ended, as a registered one is", () => {
  const { got, asked, closed, removed, lines } = sweep({ ceo: "working", [RESTORED]: "unknown" });
  assert.deepEqual(got.ended, [RESTORED], "this is the assertion that fails on the code before #3458, which walked the registry's keys and nothing else");
  assert.deepEqual(asked, ["agent-org/36"], "asked of the pull request's OWN repository, by key, never the primary's");
  assert.equal(closed.length, 1, "the workspace is closed, by its id");
  assert.match(closed[0], /workspace close w1$/);
  assert.deepEqual(removed, [`${RESTORED}:36:agent-org`], "its checkout goes with it, as an ordinary ending's does");
  assert.deepEqual([lines[0].session, lines[0].pr, lines[0].state, lines[0].workspace, lines[0].checkout], [RESTORED, 36, "closed", "closed", "removed"],
    "the SAME ledger line an ordinary ending writes");
  assert.deepEqual(Object.keys(got.registry), [], "nothing was added to the registry");
});

test("#3458 the same workspace under an OPEN pull request is left, and so is one whose state cannot be read", () => {
  const open = sweep({ ceo: "working", [RESTORED]: "idle" }, { states: { "agent-org/36": "open" } });
  assert.deepEqual([open.asked, open.got.ended, open.closed, open.removed, open.lines], [["agent-org/36"], [], [], [], []],
    "the positive control above shows it WOULD be ended, so this is the state deciding and not a sweep that never fires");
  const unreadable = sweep({ ceo: "working", [RESTORED]: "idle" }, { states: {} });
  assert.deepEqual([unreadable.asked, unreadable.got.ended, unreadable.closed, unreadable.lines], [["agent-org/36"], [], [], []], "a lookup that cannot ask ends nothing");
  assert.match(unreadable.warns.join("\n"), /could not read PR .*leaving "reviewer-agent-org-36" running/);
});

test("#3458 the standing panes and every other name are untouched: `reviewer-2` (retired), `reviewer-1`, a bare `reviewer`, and what is not an instance's shape", () => {
  const live = { ceo: "working", reviewer: "idle", "reviewer-1": "idle", "reviewer-2": "idle", "reviewer-x": "idle", "worker-36": "idle", "reviewer-007": "idle" };
  const everything = new Proxy({}, { get: () => "closed" }) as Record<string, string | null>;
  const { got, asked, closed } = sweep(live, { states: everything });
  assert.deepEqual([got.ended, asked, closed], [[], [], []], "not one of them was even ASKED about, which is the stronger claim than not ending it");
  assert.deepEqual(restoredReviewers(Object.keys(live).map((label) => ({ label })), {}), [], "the sweep's own population is empty for these names");
  assert.deepEqual(restoredReviewers([{ label: RESTORED }, { label: RESTORED }, { label: "reviewer-7" }], { "reviewer-7": {} }), [RESTORED],
    "positive control for the line above: a real instance label is found, once, and a registered one is not the sweep's");
});

test("#3458 a restored workspace that is WORKING is left; one at a prompt (idle, done or unknown) is not a review in progress", () => {
  assert.deepEqual(sweep({ ceo: "working", [RESTORED]: "working" }).got.ended, []);
  for (const status of ["idle", "done", "unknown", "blocked"]) assert.deepEqual(sweep({ ceo: "working", [RESTORED]: status }).got.ended, [RESTORED], status);
});

test("#3458 two workspaces under ONE label are BOTH closed, by id (#3482 reversed #3458's \"left and said\": the label is the instance's, so every workspace under it goes)", () => {
  const closed: string[] = [];
  const warns: string[] = [];
  const run = (commandArguments: string[]) => {
    const said = commandArguments.join(" ");
    if (said.endsWith("workspace list")) {
      return JSON.stringify({ result: { workspaces: [{ label: RESTORED, workspace_id: "wA" }, { label: RESTORED, workspace_id: "wB" }] } });
    }
    if (said.includes("workspace close")) closed.push(said);
    return "{}";
  };
  const got = endFinishedReviewers([{ label: RESTORED, status: "idle" }, { label: RESTORED, status: "unknown" }], {
    registry: {}, now: T0, run, prState: () => "closed", removeCheckout: () => null, record: () => undefined, warn: (line: string) => { warns.push(line); },
  } as never);
  assert.deepEqual([got.ended, closed], [[RESTORED], ["--session org workspace close wA", "--session org workspace close wB"]]);
  assert.match(warns.join("\n"), /held 2 workspaces \(wA, wB\); 2 closed/);
});

function assertTickEntrySweepsTheRestoredReviewer(directory: string): void {
  const tick = runTickOverRestoredReviewer(directory);
  assertOnlyRestoredReviewerClosed(tick);
  assertEndingRecorded(tick);
  assertNoPullRequestAskedWithoutRestored(tick);
}

function runTickOverRestoredReviewer(directory: string): TearDownRun {
  const ledger = join(directory, "wake-ledger");
  const live = { ceo: "working", orchestrator: "working", "reviewer-36": "unknown", "reviewer-2": "idle" };
  const said: string[] = [];
  answeringProgramsSync(stubs(directory, live), () => tearDownReviewers(Object.entries(live).map(([label, status]) => ({ label, status })), ledger, (line) => { said.push(line); }));
  return { directory, ledger, said };
}

/**
 * `herdr` (a fixed listing), `gh` (every pull request is closed) and `git` (every call succeeds), answered here, each call logged in `directory`.
 * @param directory the directory the calls are logged in
 * @param listing the workspaces `herdr` lists, each label mapped to its agent status
 */
function stubs(directory: string, listing: LiveStatuses): StandIn {
  const body = JSON.stringify({ result: { workspaces: Object.entries(listing).map(([label, agent_status], i) => ({ label, agent_status, workspace_id: `w${i}` })) } });
  const answers: Record<string, SaidAnswer> = {
    herdr: (said) => (said.endsWith("workspace list") ? body : "{}"), gh: () => "closed\n", git: () => "" };
  return ({ file, args }) => {
    const name = basename(file);
    if (!Object.hasOwn(answers, name)) return undefined;
    appendFileSync(join(directory, `${name}-calls`), `${args.join(" ")}\n`);
    return { stdout: answers[name]!(args.join(" ")) };
  };
}

function assertOnlyRestoredReviewerClosed({ directory, said }: TearDownRun): void {
  assert.deepEqual(said.filter((line) => line.startsWith("ENDED")), ["ENDED reviewer-36: its pull request is no longer open\n"], said.join(""));
  assert.match(readFileSync(join(directory, "herdr-calls"), "utf8"), /workspace close w2/, "the restored workspace was closed, by its own id");
  assert.doesNotMatch(readFileSync(join(directory, "herdr-calls"), "utf8"), /workspace close w3/, "and `reviewer-2` was not");
  assert.match(readFileSync(join(directory, "gh-calls"), "utf8"), new RegExp(`repos/${REPO}/pulls/36`), "the state was asked of the project's own repository");
}

function assertEndingRecorded({ ledger }: TearDownRun): void {
  const paths = reviewerPathsFrom(ledger);
  const [line] = readFileSync(paths.endings, "utf8").trim().split("\n").map((text) => JSON.parse(text));
  assert.deepEqual([line.session, line.pr, line.state, line.workspace], ["reviewer-36", 36, "closed", "closed"]);
  assert.ok(existsSync(paths.registry), "the registry is written back (still empty)");
}

function assertNoPullRequestAskedWithoutRestored({ directory, ledger, said }: TearDownRun): void {
  rmSync(join(directory, "herdr-calls")); rmSync(join(directory, "gh-calls"));
  answeringProgramsSync(stubs(directory, {}), () => tearDownReviewers([{ label: "ceo", status: "working" }, { label: "reviewer-2", status: "idle" }], ledger, (line) => { said.push(line); }));
  assert.equal(existsSync(join(directory, "gh-calls")), false, "no pull request was asked about");
}

test("#3458 THE TICK'S ENTRY reaches the sweep with an EMPTY registry -- the incident's shape, and the early return that used to hide it", () => {
  assertTickEntrySweepsTheRestoredReviewer(temporaryDirectory("restored-reviewer-3458-"));
});

const MINUTE = 60_000;
/** The wording the row quotes for Codex's picker. NOT a capture (see `PROMPT_SCREENS`): the panes were closed unread. */
const CODEX_PICKER = "Choose working directory to resume this session\n\n  > 1. Use session directory (/home/agent/reviews/reviewer-agent-org-36)\n    2. Use current directory (/home/agent)\n\n  Press enter to continue";
const CLAUDE_TRUST = "Do you trust the files in this folder?\n\n  /home/agent/reviews/reviewer-36\n\n  > 1. Yes, proceed\n    2. No, exit";
/** The screen a healthy idle pane shows, as `herdr --session org pane read w16G:p1 --source visible` returns it. */
const HEALTHY_IDLE = "› Ask Codex to do anything\n\n  GPT-5.6-Luna medium · ~/reviews/reviewer-agent-org-149 · Review agent-org#149\n  ? for shortcuts      ⚠ 1 warning · f2 to view";

test("#3458 a prompt is named by its heading AND a choice: the two stalls are raised, an idle pane and a `git status` that says `working directory clean` are not", () => {
  assert.equal(promptOnScreen(CODEX_PICKER), "Codex's working-directory picker");
  assert.equal(promptOnScreen(CLAUDE_TRUST), "a trust prompt");
  assert.equal(promptOnScreen(HEALTHY_IDLE), null, "a pane that reads as idle with no prompt is not raised");
  assert.equal(promptOnScreen("On branch main\nnothing to commit, working directory clean"), null, "one phrase alone is not a prompt");
  assert.equal(PROMPT_SCREENS.length, 2, "the two named cases; a third is a deliberate addition");
});

test("#3458 the reading: unread is UNKNOWN, a short wait is clear, a wait strictly over the bound is tripped and names the session, the pane and how long", () => {
  const panes = (since: number) => [{ session: RESTORED, pane: "w16N:p1", prompt: "Codex's working-directory picker", since }];
  assert.equal(panePromptReading({ now: T0, panes: null }).status, "unknown", "a refused read is never a clear");
  assert.equal(panePromptReading({ now: T0, panes: [] }).status, "clear");
  assert.equal(PANE_PROMPT_MINUTES, 15, "written out: the chairman's quarter hour (#3448)");
  assert.equal(panePromptReading({ now: T0, panes: panes(T0 - 15 * MINUTE) }).status, "clear", "AT the bound is not over it");
  const tripped = panePromptReading({ now: T0, panes: panes(T0 - 16 * MINUTE) });
  assert.equal(tripped.status, "tripped");
  assert.match(tripped.detail, /reviewer-agent-org-36 \(pane w16N:p1, Codex's working-directory picker, 16 min\)/);
  assert.equal(tripped.discriminator, `${SIGNALS.PANE_AT_PROMPT}@${RESTORED}:w16N:p1`);
});

test("#3458 the read: a working pane is not read at all, a failed read skips that pane only, and a failed LISTING is null rather than []", () => {
  const live = herdr([
    { id: "w1", label: "ceo", status: "working", screen: CODEX_PICKER },
    { id: "w2", label: RESTORED, status: "unknown", screen: CODEX_PICKER },
    { id: "w3", label: "reviewer-agent-org-149", status: "idle", screen: HEALTHY_IDLE },
    { id: "w4", label: "worker-1", status: "idle", screen: new Error("pane gone") },
    { id: "w5", label: "worker-2", status: "idle", screen: CLAUDE_TRUST },
  ]);
  assert.deepEqual(readPromptPanes(live.run), [
    { session: RESTORED, pane: "w2:p1", prompt: "Codex's working-directory picker" },
    { session: "worker-2", pane: "w5:p1", prompt: "a trust prompt" },
  ]);
  assert.deepEqual(live.reads, ["w2:p1", "w3:p1", "w4:p1", "w5:p1"], "the working pane `ceo` was never read");
  assert.equal(readPromptPanes(() => { throw new Error("herdr did not answer"); }), null);
  assert.deepEqual(readPromptPanes(herdr([]).run), [], "an answered, empty org is [] and not null");
});

function assertThePanePromptOrderOverTime(directory: string): void {
  const stall: PaneStall = { directory, ledger: join(directory, "wake-ledger"), log: [], stuck: herdr([{ id: "w2", label: RESTORED, status: "unknown", screen: CODEX_PICKER }]) };
  assertFirstSightingOnlyStartsTheClock(stall);
  assertCeoIsToldOnceOverTheBound(stall);
  assertAnsweredAndUnreadPanes(stall);
}

/**
 * herdr's answers: each workspace has one pane, and a read of that pane returns its screen or throws the error it holds.
 * @param workspaces the workspaces herdr lists, each with its id, label, agent status and screen
 */
function herdr(workspaces: HerdrWorkspace[]): FakeHerdr {
  const reads: string[] = [];
  const run = (commandArguments: string[]) => {
    const said = commandArguments.join(" ");
    if (said.endsWith("workspace list")) return JSON.stringify({ result: { workspaces: workspaces.map((w) => ({ workspace_id: w.id, label: w.label })) } });
    if (said.endsWith("pane list")) return JSON.stringify({ result: { panes: workspaces.map((w) => ({ pane_id: `${w.id}:p1`, workspace_id: w.id, agent_status: w.status })) } });
    const read = /pane read (\S+) --source visible/.exec(said);
    if (read === null) throw new Error(`unexpected herdr call: ${said}`);
    reads.push(read[1]);
    const screen = workspaces.find((w) => `${w.id}:p1` === read[1])?.screen;
    if (Error.isError(screen)) throw screen;
    return String(screen);
  };
  return { run, reads };
}

function assertFirstSightingOnlyStartsTheClock({ directory, ledger, log, stuck }: PaneStall): void {
  assert.deepEqual(panePromptOrdersNow({ ledgerPath: ledger, now: T0, run: stuck.run, log: (line) => { log.push(line); } }), [], "first seen NOW: no age yet");
  assert.deepEqual(readPaneRecord(directory), { [`${RESTORED}/w2:p1`]: T0 });
  assert.deepEqual(panePromptOrdersNow({ ledgerPath: ledger, now: T0 + 15 * MINUTE, run: stuck.run }), [], "at the bound: still not over it");
}

function assertCeoIsToldOnceOverTheBound({ ledger, stuck }: PaneStall): void {
  const orders = panePromptOrdersNow({ ledgerPath: ledger, now: T0 + 16 * MINUTE, run: stuck.run });
  assert.equal(orders.length, 1);
  assert.deepEqual([orders[0].session, orders[0].cause, orders[0].subject], ["ceo", "org-health", SIGNALS.PANE_AT_PROMPT]);
  assert.match(orders[0].prompt, /reviewer-agent-org-36 \(pane w2:p1, Codex's working-directory picker, 16 min\)/);
  assert.match(orders[0].prompt, /pane send-keys/, "the remedy names the act");
  const sameAgain = panePromptOrdersNow({ ledgerPath: ledger, now: T0 + 18 * MINUTE, run: stuck.run });
  assert.equal(sameAgain[0].causeKey, orders[0].causeKey, "one stuck pane is one cause however many ticks it lasts");
}

function assertAnsweredAndUnreadPanes({ directory, ledger, log }: PaneStall): void {
  const answered = herdr([{ id: "w2", label: RESTORED, status: "idle", screen: HEALTHY_IDLE }]);
  assert.deepEqual(panePromptOrdersNow({ ledgerPath: ledger, now: T0 + 20 * MINUTE, run: answered.run }), []);
  assert.deepEqual(readPaneRecord(directory), {}, "the record is rewritten from what THIS tick saw");
  const refused = panePromptOrdersNow({ ledgerPath: ledger, now: T0 + 22 * MINUTE, run: () => { throw new Error("no"); }, log: (line) => { log.push(line); } });
  assert.deepEqual(refused, []);
  assert.match(log.join(""), /pane-stopped-at-a-prompt UNKNOWN -- herdr's panes could not be read; it is not read as clear/);
}

/** The pane record a tick leaves in `directory`: when each stuck pane was first seen, by session and pane. */
function readPaneRecord(directory: string): unknown {
  return JSON.parse(readFileSync(join(directory, "pane-prompts"), "utf8"));
}

test("#3458 THE ORDER: the first sighting starts the clock and raises nothing; sixteen minutes later `ceo` is told once; a pane that answered drops out of the record", () => {
  assertThePanePromptOrderOverTime(temporaryDirectory("pane-prompt-3458-"));
});
