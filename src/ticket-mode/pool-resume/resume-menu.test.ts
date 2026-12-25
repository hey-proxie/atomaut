// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, the tracker, the clock and the restart reads are injected; the pool is driven over fakes and nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { testEach } from "../../lib/test-each.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { paneFixture } from "../fixtures/pane/pane-fixtures.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { herdrName } from "../pool/pool.ts";
import { logOf } from "../queue/run-log.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { readSafetyPrompt } from "../pane-screen/safety-prompt.ts";
import { RESUME_PROMPT } from "./resume-prompt.ts";
import { answerResumeMenu } from "./resume-menu.ts";
import { createdWith, liveRuns, MIN, PANES, T0 } from "./pool-resume-fixture.ts";
import type { BootedMenuOptions, LiveRun } from "./resume-menu.test.types.ts";

const KEY = "NBF-1";
const MENU = paneFixture("resume-menu");
const SELECTOR_ON_FULL = MENU.replace("❯ 1.", "  1.").replace("  2.", "❯ 2.");
const IDLE_PANE = paneFixture("idle");
const UNTIL = new Date(T0 + 60 * MIN).toISOString();
const BUILD_WAIT = { waitingOn: "the build shell", until: UNTIL };
const HEADING = "Resuming the full session uses a lot of your usage limits. Resuming from a summary uses less.";

/** One live run that wrote `outcome`, a wait on its own shell unless another is named, whose host then boots onto `screen`, the menu, with herdr calling its pane `status`. */
async function bootedOntoMenu(status: string, { screen = MENU, outcome = BUILD_WAIT }: BootedMenuOptions = {}): Promise<LiveRun> {
  const run = await liveRuns([KEY]);
  await run.advance(MIN);
  run.write(KEY, { kind: "working", reason: "building", ...outcome });
  run.status.set(herdrName(KEY), "idle");
  await run.advance(30_000);
  run.herdr.screens.set(PANES[KEY], screen);
  run.held.boot = "boot-2";
  run.status.set(herdrName(KEY), status);
  return run;
}

const keysSent = (run: LiveRun): string[][] => run.herdr.calls.filter((arguments_) => arguments_[3] === "send-keys").map((arguments_) => arguments_.slice(5));
const presses = (run: LiveRun): string[] => logOf(run.store.get(), KEY).flatMap((event) => (event.kind === "pane-input" && event.by === "board" && event.sent.startsWith("choice") ? [event.sent] : []));

/** The summary of `run` is made and its agent sits at its prompt. */
async function summarised(run: LiveRun): Promise<void> {
  run.herdr.screens.set(PANES[KEY], IDLE_PANE);
  run.status.set(herdrName(KEY), "working");
  await run.advance(30_000);
  run.status.set(herdrName(KEY), "idle");
  await run.advance(30_000);
}

test("HEY-398: the menu's real choices read as the resume menu, and a dialog with only one of them does not", () => {
  assert.deepEqual(readSafetyPrompt(MENU), { kind: "resume-menu", firstLine: HEADING });
  assert.equal(readSafetyPrompt(MENU.replace("Resume full session as-is", "Start over"))?.kind, "unrecognised");
});

testEach("HEY-398: the menu gets one press of option 1, one board log line and one pane-input event, no text and no fresh agent",
  [{ name: "herdr says blocked", status: "blocked" }, { name: "herdr says idle", status: "idle" }], async ({ status }) => {
    const run = await bootedOntoMenu(status);
    const workspaces = createdWith(run.herdr.calls).length;
    const lines = await boardLogOf(async () => {
      await run.advance(30_000);
      await run.advance(15_000);
    });
    assert.deepEqual(keysSent(run), [["enter"]]);
    assert.equal(lines.filter((line) => line.includes(`board: ${KEY} pane`) && line.includes('typed choice "Resume from summary')).length, 1);
    assert.deepEqual(presses(run), ['choice "Resume from summary (instant, recommended)" (keys enter)']);
    assert.deepEqual([run.prompts(PANES[KEY]), createdWith(run.herdr.calls).length, run.entry(KEY).waiting], [[], workspaces, false]);
  });

test("HEY-398: with the selector on option 2, option 1 is still the one chosen", async () => {
  const run = await bootedOntoMenu("idle", { screen: SELECTOR_ON_FULL });
  await run.advance(30_000);
  assert.deepEqual(keysSent(run), [["up", "enter"]]);
});

testEach("HEY-398: after the summary, a run on a dead shell gets its wake once", [{ name: "blocked", status: "blocked" }, { name: "idle", status: "idle" }], async ({ status }) => {
  const run = await bootedOntoMenu(status);
  await run.advance(30_000);
  await summarised(run);
  await run.advance(4 * MIN);
  const prompts = run.prompts(PANES[KEY]);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /ended with it: nothing will wake you for it/);
});

test("HEY-398: after the summary, a run with no outcome file is prompted rather than ended", async () => {
  const run = await bootedOntoMenu("idle");
  rmSync(join(ticketDirectory(run.settings, KEY), "outcome.json"));
  await run.advance(30_000);
  await summarised(run);
  assert.deepEqual([run.entry(KEY).phase, run.entry(KEY).freshAgent], ["running", undefined]);
  assert.deepEqual(run.prompts(PANES[KEY]).map((text) => text.startsWith(RESUME_PROMPT)), [true]);
});

testEach("HEY-398: a menu still there a minute after the press waits for a person, with no second press and no fresh agent", [{ name: "blocked", status: "blocked" }, { name: "idle", status: "idle" }], async ({ status }) => {
  const run = await bootedOntoMenu(status);
  const workspaces = createdWith(run.herdr.calls).length;
  await run.advance(30_000);
  await run.advance(61_000);
  await run.advance(30_000);
  await run.advance(4 * MIN);
  assert.deepEqual([run.entry(KEY).phase, run.entry(KEY).waiting, run.entry(KEY).prompt], ["running", true, HEADING]);
  assert.deepEqual([keysSent(run).length, createdWith(run.herdr.calls).length, run.prompts(PANES[KEY])], [1, workspaces, []]);
});

test("HEY-398: a press herdr refuses puts the run in the lane, and is tried again on the next pass", async () => {
  const run = await bootedOntoMenu("idle");
  const answer = run.herdr.run;
  let isRefusing = true;
  run.herdr.run = (arguments_: string[]) => {
    if (isRefusing && arguments_[3] === "send-keys") throw Object.assign(new Error("herdr exited 1"), { stderr: "no keys\n" });
    return answer(arguments_);
  };
  const restarted = run.restart({ restartReads: run.reads, herdr: run.herdr.run });
  await restarted.tick();
  assert.deepEqual([run.entry(KEY).waiting, presses(run)], [true, []]);
  isRefusing = false;
  await restarted.tick();
  assert.equal(presses(run).length, 1);
});

test("HEY-398: a pane that cannot be read keeps the run in the lane", async () => {
  const run = await bootedOntoMenu("idle");
  await run.advance(30_000);
  await run.advance(61_000);
  const answer = run.herdr.run;
  run.herdr.run = (arguments_: string[]) => {
    if (arguments_[3] === "read") throw new Error("herdr exited 1");
    return answer(arguments_);
  };
  const workspaces = createdWith(run.herdr.calls).length;
  await run.advance(30_000);
  assert.deepEqual([run.entry(KEY).waiting, createdWith(run.herdr.calls).length, run.prompts(PANES[KEY])], [true, workspaces, []]);
});

test("HEY-398: a second look that finds the menu while the board is pressing it does not put the run in the lane", async () => {
  const run = await liveRuns([KEY]);
  run.herdr.screens.set(PANES[KEY], MENU);
  const context = newPoolContext(run.store, run.deps({}));
  const both = await Promise.all([answerResumeMenu(context, run.entry(KEY)), answerResumeMenu(context, run.entry(KEY))]);
  assert.deepEqual([both, keysSent(run)], [["pressed", "pressed"], [["enter"]]]);
});

test("HEY-398: a press that fails with something other than a refusal does not stop the board pressing a later menu", async () => {
  const run = await liveRuns([KEY]);
  run.herdr.screens.set(PANES[KEY], MENU);
  let later = 0;
  const wait = async (): Promise<void> => {
    if (later === 0) throw new Error("the wait broke");
  };
  const context = newPoolContext(run.store, run.deps({ wait, now: () => run.now() + later }));
  await assert.rejects(answerResumeMenu(context, run.entry(KEY)), /the wait broke/);
  later = 11 * MIN;
  await answerResumeMenu(context, run.entry(KEY));
  assert.equal(keysSent(run).length, 2);
});

test("HEY-398: the lane empties once the menu is answered in the terminal", async () => {
  const run = await bootedOntoMenu("idle");
  await run.advance(30_000);
  await run.advance(61_000);
  assert.equal(run.entry(KEY).waiting, true);
  run.herdr.screens.set(PANES[KEY], IDLE_PANE);
  await run.advance(30_000);
  assert.equal(run.entry(KEY).waiting, false);
});

test("HEY-398: a run waiting on a pull request has its menu answered and gets no wake", async () => {
  const run = await bootedOntoMenu("idle", { outcome: { waitingOn: [{ pullRequest: "https://github.com/a11ign/nbl-ui-netbox/pull/7", until: "merged" }], until: UNTIL } });
  await run.advance(30_000);
  await summarised(run);
  assert.deepEqual([keysSent(run), run.prompts(PANES[KEY])], [[["enter"]], []]);
});
