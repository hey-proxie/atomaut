/**
 * HEY-171: the `ticket` tool no longer reads a merged pull request's run as "pull request open". Once every pull request of a `ready-pr` run has ended, its outcome reads `ready-pr, then merged #121 at 11:42Z (abc1234)`, and each pull
 * request line says `merged at <ISO> as <sha7>`, from the `merged` event of the run log, which holds the commit and the time.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { mergedFields } from "../../ticket-mode/queue/run-log.ts";
import type { RunEvent } from "../../ticket-mode/queue/run-log.types.ts";
import { writtenForm } from "../../ticket-mode/queue-store/written-form.ts";
import { NOW } from "../board/board-cases.test.support.ts";
import { fakeBoard } from "../board/fake-board.test.support.ts";
import { readTools } from "../read-tools.ts";
import type { MergedEvent, StoppedRun } from "./ticket-merged.types.ts";

const FIRST_PULL = "https://github.com/a11ign/screenreader-worker/pull/121";
const SECOND_PULL = "https://github.com/a11ign/screenreader-worker/pull/122";
const SHA = "abc1234def5678901234567890123456789abcde";

/** The run A11-666 as the board served it on 2026-12-17: `ready-pr` naming the pull requests, in the states of `states`. */
const entryOf = (states: Record<string, string>) => ({ ticket: { key: "A11-666", title: "A change", status: "In Progress" }, phase: "finished", model: "sonnet", effort: "high", repos: [], outcome: { kind: "ready-pr", reason: "Opened PR 121", prs: [{ repo: "screenreader-worker", url: FIRST_PULL }, { repo: "screenreader-worker", url: SECOND_PULL }].slice(0, Object.keys(states).length) }, pullStates: states });
const merged = (over: Partial<MergedEvent> = {}): RunEvent => ({ kind: "merged", url: FIRST_PULL, at: NOW - 1000, ...over });

/** The `event` as the board serves it: an unsaid commit and time are `null`. */
const served = (event: RunEvent): RunEvent => JSON.parse(JSON.stringify(event, writtenForm)) as RunEvent;

async function ticketOf(states: Record<string, string>, runLog: RunEvent[], stopped?: StoppedRun): Promise<string> {
  const entry = { ...entryOf(states), ...stopped };
  const board = fakeBoard({ "GET /api/queue/A11-666": { entry, runLog } });
  const tool = present(readTools({ board, now: () => NOW }).find((each) => each.name === "ticket"), "the ticket read tool");
  const answer = await tool.call({ key: "A11-666" });
  return answer.text;
}

test("HEY-171: a run whose pull request merged reads ready-pr, then merged #121 at 11:42Z (abc1234), and its pull request line says merged at the time as the commit", async () => {
  const text = await ticketOf({ [FIRST_PULL]: "merged" }, [merged({ commit: SHA, mergedAt: "2026-12-17T11:42:10Z" })]);
  assert.match(text, /^Phase: finished; status: \w[^\n]*; outcome: ready-pr, then merged #121 at 11:42Z \(abc1234\)$/m);
  assert.match(text, /^ {2}a11ign\/screenreader-worker #121: merged at 2026-12-17T11:42:10Z as abc1234, review /m);
  assert.doesNotMatch(text, /Opened PR 121/);
});

test("HEY-171: a merge the log holds no commit or time for reads merged #121, and the pull request line says merged", async () => {
  const unsaid = merged(mergedFields({ commit: null, mergedAt: null }));
  const text = await ticketOf({ [FIRST_PULL]: "merged" }, [served(unsaid)]);
  assert.match(text, /outcome: ready-pr, then merged #121$/m);
  assert.match(text, /#121: merged, review /);
  const old = await ticketOf({ [FIRST_PULL]: "merged" }, [merged()]);
  assert.match(old, /outcome: ready-pr, then merged #121$/m, "an event written before the commit was kept");
});

test("HEY-171: a run that stopped for a person keeps its reason on the outcome line when its pull request merged", async () => {
  const text = await ticketOf({ [FIRST_PULL]: "merged" }, [merged({ commit: SHA, mergedAt: "2026-12-17T11:42:10Z" })], { outcome: { kind: "needs-human", reason: "asks about the plan" }, review: [{ repo: "screenreader-worker", url: FIRST_PULL }] });
  assert.match(text, /outcome: needs-human: asks about the plan, then merged #121 at 11:42Z \(abc1234\)$/m);
});

test("HEY-171: a run with a pull request still open keeps the outcome the worker wrote, and a closed one is named closed", async () => {
  const open = await ticketOf({ [FIRST_PULL]: "merged", [SECOND_PULL]: "open" }, [merged({ commit: SHA, mergedAt: "2026-12-17T11:42:10Z" })]);
  assert.match(open, /outcome: ready-pr: Opened PR 121$/m);
  const closed = await ticketOf({ [FIRST_PULL]: "merged", [SECOND_PULL]: "closed" }, [merged({ commit: SHA, mergedAt: "2026-12-17T11:42:10Z" })]);
  assert.match(closed, /outcome: ready-pr, then merged #121 at 11:42Z \(abc1234\); closed #122$/m);
});
