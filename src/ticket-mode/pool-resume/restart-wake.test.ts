// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- herdr, the tracker, the clock, the code host and the restart reads are injected; the pool is driven over fakes and nothing is spawned
import { test } from "node:test";
import assert from "node:assert/strict";
import { testEach } from "../../lib/test-each.ts";
import { herdrName } from "../pool/pool.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { BACKGROUND_GONE, replace } from "../queue/queue-entries-and-outcomes.ts";
import { logOf } from "../queue/run-log.ts";
import { RESUME_PROMPT } from "./resume-prompt.ts";
import { createdWith, liveRuns, MIN, PANES, T0 } from "./pool-resume-fixture.ts";
import type { LiveRun, RestartedBy } from "./restart-wake.test.types.ts";

const KEY = "NBF-1";
const OUTSIDE = [{ pullRequest: "https://github.com/a11ign/nbl-ui-netbox/pull/7", until: "merged" }];
const UNTIL = new Date(T0 + 60 * MIN).toISOString();
const SHELL = "background shell: the proof of two Foresay readings";

const WHO: Readonly<Record<RestartedBy, string>> = { boot: "The host", herdr: "herdr" };
const RESTARTS = [{ name: "a boot", by: "boot" as const }, { name: "a herdr restart", by: "herdr" as const }];

const wakeText = (by: RestartedBy, run: LiveRun): string => `${RESUME_PROMPT} ${WHO[by]} restarted at about ${new Date(run.now()).toISOString().slice(11, 16)}Z, and the background command you were waiting on (\`${SHELL}\`) ended with it: `
  + "nothing will wake you for it. Start it again if you still need it, or finish and write your outcome.";

const wakeEvents = (run: LiveRun): string[] => logOf(run.store.get(), KEY).flatMap((event) => (event.kind === "pane-input" && event.by === "board" ? [event.sent] : []));

const onShell = (): Promise<LiveRun> => waitingOn({ reason: "reading", waitingOn: SHELL });

/** One live run that wrote `outcome`, then went idle on it. */
async function waitingOn(outcome: Record<string, unknown>): Promise<LiveRun> {
  const run = await liveRuns([KEY]);
  await run.advance(MIN);
  run.write(KEY, { kind: "working", until: UNTIL, ...outcome });
  run.status.set(herdrName(KEY), "idle");
  await run.advance(30_000);
  return run;
}

function restart(run: LiveRun, by: RestartedBy): void {
  if (by === "boot") Object.assign(run.held, { boot: "boot-2" });
  else run.restartHerdrAt("2");
}

/** Later passes of `run`, a new instance's and more than the idle watch's three minutes. */
async function goOn(run: LiveRun): Promise<void> {
  await run.advance(30_000);
  await run.restart({ restartReads: run.reads }).tick();
  await run.advance(4 * MIN);
  await run.advance(4 * MIN);
}

testEach("HEY-398: a run waiting on a background shell is woken exactly once after a restart, with the text, and its log holds it", RESTARTS, async ({ by }) => {
  const run = await onShell();
  restart(run, by);
  await run.advance(30_000);
  const text = wakeText(by, run);
  assert.deepEqual(run.prompts(PANES[KEY]), [text]);
  await goOn(run);
  assert.deepEqual(run.prompts(PANES[KEY]), [text], "not again on a later pass, a new instance or an idle spell");
  assert.deepEqual(wakeEvents(run), [`text "${text}"`]);
  assert.equal(run.entry(KEY).working?.resumed, true, "the stall watch does not say its background work is gone again");
});

testEach("HEY-398: a restored run that reads working on the first pass after a restart is still woken once it sits", RESTARTS, async ({ by }) => {
  const run = await onShell();
  restart(run, by);
  run.status.set(herdrName(KEY), "working");
  await run.advance(30_000);
  const text = wakeText(by, run);
  assert.deepEqual(run.prompts(PANES[KEY]), []);
  run.status.set(herdrName(KEY), "idle");
  await run.advance(30_000);
  assert.deepEqual(run.prompts(PANES[KEY]), [text]);
  await goOn(run);
  assert.deepEqual(run.prompts(PANES[KEY]), [text]);
});

testEach("HEY-398: a run waiting on a pull request is not woken by a restart, and its note keeps the wait", RESTARTS, async ({ by }) => {
  const run = await waitingOn({ reason: "waiting on the pull request", waitingOn: OUTSIDE });
  const before = run.entry(KEY).working;
  restart(run, by);
  await run.advance(30_000);
  await goOn(run);
  assert.deepEqual([run.prompts(PANES[KEY]), wakeEvents(run)], [[], []]);
  assert.deepEqual([run.entry(KEY).working?.waits, run.entry(KEY).working?.until], [before?.waits, before?.until]);
});

test("HEY-398: a wake herdr refuses after a herdr restart is tried again after a minute, with the same text, and logged only once it is taken", async () => {
  const run = await onShell();
  run.refusing.reason = "agent is busy";
  restart(run, "herdr");
  await run.advance(30_000);
  const text = wakeText("herdr", run);
  assert.deepEqual([run.refusing.tried, wakeEvents(run)], [1, []]);
  run.refusing.reason = null;
  await run.advance(61_000);
  await goOn(run);
  assert.deepEqual(run.prompts(PANES[KEY]), [text]);
  assert.deepEqual(wakeEvents(run), [`text "${text}"`]);
});

test("HEY-398: a run started again with its environment gets the wake as its first prompt, and its log holds it", async () => {
  const run = await onShell();
  const before = createdWith(run.herdr.calls).length;
  run.herdr.restoreWithoutEnvironment();
  restart(run, "boot");
  await run.advance(30_000);
  const text = wakeText("boot", run);
  const starts = run.herdr.calls.filter((arguments_) => arguments_[2] === "agent" && arguments_[3] === "start");
  assert.equal(createdWith(run.herdr.calls).length, before + 1);
  assert.ok(starts.at(-1)!.includes(text), starts.at(-1)!.join(" "));
  assert.deepEqual(wakeEvents(run), [`text "${text}"`]);
  await goOn(run);
  assert.equal(createdWith(run.herdr.calls).length, before + 1);
  assert.deepEqual(run.prompts(run.entry(KEY).pane!), []);
});

test("HEY-398: a run still working ten minutes after a restart is owed nothing, and is not told of it when it next sits", async () => {
  const run = await onShell();
  restart(run, "herdr");
  run.status.set(herdrName(KEY), "working");
  await run.advance(30_000);
  await run.advance(11 * MIN);
  run.status.set(herdrName(KEY), "idle");
  await run.advance(30_000);
  assert.deepEqual([run.prompts(PANES[KEY]), wakeEvents(run)], [[], []]);
});

test("HEY-398: a run whose background work the board found gone before the restart is not told the restart ended it", async () => {
  const run = await onShell();
  run.store.set(replace(run.store.get(), KEY, (entry) => ({ ...entry, working: { ...entry.working!, stallReason: BACKGROUND_GONE, noBackgroundSince: run.now() } })));
  restart(run, "boot");
  await run.advance(30_000);
  assert.deepEqual(run.prompts(PANES[KEY]), [`${RESUME_PROMPT} You declared a wait on: ${SHELL}. Check each again before you declare it again.`]);
  assert.deepEqual(wakeEvents(run), []);
});

test("HEY-398: a restarted run's idle pane, read for the resume menu, is not logged as a dialog the board missed", async () => {
  const run = await onShell();
  restart(run, "boot");
  const lines = await boardLogOf(async () => {
    await run.advance(30_000);
    await run.advance(30_000);
  });
  assert.deepEqual(lines.filter((line) => line.includes("found no dialog on its pane")), []);
});
