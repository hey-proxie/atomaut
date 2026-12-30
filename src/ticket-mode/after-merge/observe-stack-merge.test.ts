/**
 * HEY-23: the board watches for a stacked pull request that a bot settles, and names the ones a person settled, so A11-238's After-merge check can be verified
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { StackSettle } from "../../plugins/contracts/code-host/merge-queue.types.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";
import { watchedStackMerges } from "./observe/event-checks.ts";
import { parseObserve } from "./observe/spec-parsing.ts";
import { windowEnd } from "./observe/watch-model.ts";
import type { ObserveFacts, ObserveSpec } from "./observe/watch-model.types.ts";
import { watchStep, watchWindows } from "./observe/window-steps.ts";
import { describeObserve } from "./observe/window-steps/spec-words.ts";

const DAY = 24 * 60 * 60_000;
const REPOSITORY = "a11ign/agent-org";
/** The scenarios' own time: the board has watched a11ign/agent-org since 2026-11-02 10:00. */
const BEGAN = Date.parse("2026-11-02T10:00:00Z");
const at = (time: string): number => Date.parse(`2026-11-02T${time}:00Z`);

const spec = (observe = `stack-merge ${REPOSITORY}`): ObserveSpec => {
  const read = parseObserve(observe, { pass: "present", window: "30d" });
  assert.ok(typeof read === "object", `${observe} parses: ${String(read)}`);
  return read;
};
const watching = (over: Partial<NonNullable<CheckRecord["observe"]>> = {}, began: number | null = BEGAN): CheckRecord => ({
  id: "HEY-23#1", key: "HEY-23", url: null, line: "a line", owner: null, runner: "board", listedAt: BEGAN - DAY, state: "open",
  observe: { spec: spec(), from: BEGAN - DAY, ...(began !== null && { began }), ...over },
});
const fileOf = (...checks: CheckRecord[]): ChecksFile => ({ checks: Object.fromEntries(checks.map((one) => [one.id, one])) });
const settle = (over: Partial<StackSettle>): StackSettle => ({ number: 2001, url: `https://github.com/${REPOSITORY}/pull/2001`, how: "queued", actor: "arm-bot[bot]", bot: true, at: at("12:10"), ...over });
/**
 * Facts in which the code host answers `settles` for the repository: null is a host that could not be asked.
 *
 * @param settles what the code host answers
 * @param over what the facts hold otherwise
 */
const facts = (settles: readonly StackSettle[] | null, over: Partial<ObserveFacts> = {}): ObserveFacts =>
  ({ dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, stackSettles: (repository) => (repository === REPOSITORY ? settles : null), ...over });
const checkOf = (file: ChecksFile) => file.checks["HEY-23#1"];
/** The watched check after the windows are read at `now`, from the facts `observed`. */
const watchedCheck = (observed: ObserveFacts, now: number) => {
  const file = fileOf(watching());
  return checkOf(watchWindows(file, observed, now));
};
/** The watched check after the windows are read at `now`, with the stacked pull requests `settles` settled. */
const watchedAfter = (settles: readonly StackSettle[], now: number) => {
  const file = fileOf(watching());
  return checkOf(watchWindows(file, facts(settles), now));
};

test("HEY-23: a plan names the watch as `stack-merge <owner/repo>` with Pass: present and a window", () => {
  assert.deepEqual(parseObserve("stack-merge a11ign/agent-org", { pass: "present", window: "30d" }), { kind: "stack-merge", repository: REPOSITORY, pass: "present", windowMs: 30 * DAY });
});

test("HEY-23: `stack-merge` with no repository, a second argument or a repository that is no owner/name is refused with its form named", () => {
  for (const text of ["stack-merge", "stack-merge agent-org", `stack-merge ${REPOSITORY} main`]) {
    assert.match(String(parseObserve(text, { pass: "present", window: "30d" })), /is not `stack-merge <owner\/repo>`/, text);
  }
});

test("HEY-23: `stack-merge` with Pass: absent, no Pass or no window is refused, naming what it needs", () => {
  assert.match(String(parseObserve(`stack-merge ${REPOSITORY}`, { pass: "absent", window: "30d" })), /`stack-merge` needs `Pass: present`, not "absent"/);
  assert.match(String(parseObserve(`stack-merge ${REPOSITORY}`, { window: "30d" })), /`stack-merge` needs `Pass: present`/);
  assert.match(String(parseObserve(`stack-merge ${REPOSITORY}`, { pass: "present" })), /the window is missing/);
});

test("HEY-23: the watch is described as a stacked pull request of the repository settled by a bot", () => {
  assert.equal(describeObserve(spec()), `stacked pull request of ${REPOSITORY} settled by a bot within 30 d`);
});

test("HEY-23: a stacked pull request the arm bot queued after the watch began closes the check passed, with the pull request and that a bot settled it", () => {
  const closed = watchedAfter([settle({})], at("13:00"));
  assert.equal(closed.state, "passed");
  assert.equal(closed.closedBy, "board");
  assert.equal(closed.result, "a11ign/agent-org#2001 queued by arm-bot[bot] (a bot) at 2026-11-02 12:10");
});

test("HEY-23: a bot's auto-merge or merge of a stacked pull request passes it too, and says which", () => {
  assert.match(watchedAfter([settle({ how: "auto-merge" })], at("13:00")).result ?? "", /#2001 set to auto-merge by arm-bot\[bot\] \(a bot\)/);
  assert.match(watchedAfter([settle({ how: "merged" })], at("13:00")).result ?? "", /#2001 merged by arm-bot\[bot\] \(a bot\)/);
});

test("HEY-23: a stacked pull request a user queued does not pass: the check stays open and the user's settle is not forgotten", () => {
  const user = settle({ number: 2002, actor: "DanBeckDev", bot: false });
  const file = watchWindows(fileOf(watching()), facts([user]), at("13:00"));
  assert.equal(checkOf(file).state, "open");
  assert.equal(checkOf(file).runner, "board", "it is not handed to an agent while its window is open");
});

test("HEY-23: when the window closes with only a user's settle, the handoff to an agent names the pull request and the user who queued it", () => {
  const user = settle({ number: 2002, actor: "DanBeckDev", bot: false });
  const closed = watchedCheck(facts([user]), BEGAN + 30 * DAY);
  assert.equal(closed.state, "open", "it is handed on, not closed passed");
  assert.equal(closed.runner, "agent");
  assert.match(closed.handedOff ?? "", /#2002 queued by DanBeckDev at 2026-11-02 12:10/);
});

test("HEY-23: a handoff names every user's settle, and only the first few when there are many", () => {
  const many = Array.from({ length: 7 }, (_, index) => settle({ number: 2100 + index, actor: `user-${index}`, bot: false, at: at("12:10") + index * 60_000 }));
  const handed = watchedCheck(facts(many), BEGAN + 30 * DAY).handedOff ?? "";
  assert.match(handed, /#2100 queued by user-0 at 2026-11-02 12:10/);
  assert.match(handed, /#2104 queued by user-4/);
  assert.doesNotMatch(handed, /#2105/);
  assert.match(handed, /and 2 more/);
});

test("HEY-23: a user's settle before a bot's does not hide the bot's: the check passes citing the bot", () => {
  const settles = [settle({ number: 2002, actor: "DanBeckDev", bot: false, at: at("11:00") }), settle({})];
  const closed = watchedCheck(facts(settles), at("13:00"));
  assert.equal(closed.state, "passed");
  assert.match(closed.result ?? "", /#2001 queued by arm-bot\[bot\] \(a bot\)/);
});

test("HEY-23: a pull request outside a stack is no sighting: the host answers settles of stacked pull requests only, so an empty answer keeps the watch", () => {
  const file = watchWindows(fileOf(watching()), facts([]), at("13:00"));
  assert.equal(checkOf(file).state, "open");
  assert.equal(checkOf(file).runner, "board");
  assert.equal(checkOf(file).observe?.reads, 1, "and it has been read");
});

test("HEY-23: a bot's settle from before the watch began is no sighting", () => {
  const file = watchWindows(fileOf(watching()), facts([settle({ at: BEGAN - 1 })]), at("13:00"));
  assert.equal(checkOf(file).state, "open");
  assert.equal(checkOf(file).runner, "board");
});

test("HEY-23: a bot's settle at the very moment the watch began is a sighting", () => {
  assert.equal(watchedAfter([settle({ at: BEGAN })], at("13:00")).state, "passed");
});

test("HEY-23: a window that closes with no stacked pull request settled is handed to an agent and never closed passed", () => {
  const closing = BEGAN + 30 * DAY;
  const watchedFile = fileOf(watching());
  const observePart = present(checkOf(watchedFile).observe, "the observe part of the watched check");
  assert.equal(windowEnd(observePart), closing);
  const open = watchedCheck(facts([]), closing - 1);
  assert.equal(open.runner, "board", "a minute before it closes it is still the board's");
  const closed = watchedCheck(facts([]), closing);
  assert.equal(closed.state, "open");
  assert.equal(closed.runner, "agent");
  assert.match(closed.handedOff ?? "", /the window of 30 d closed and the board did not see a stacked pull request of a11ign\/agent-org settled by a bot$/);
});

test("HEY-23: a source the code host could not answer keeps the watch and closes nothing, passed or failed", () => {
  const file = watchWindows(fileOf(watching()), facts(null), at("13:00"));
  assert.equal(checkOf(file).state, "open");
  assert.equal(checkOf(file).runner, "board");
  assert.equal(file, watchWindows(file, facts(null), at("13:00")), "and nothing changes while it stays unreadable");
});

test("HEY-23: a host that has no read of stacked pull requests is a source that cannot be read: handed to an agent only when the window closes", () => {
  const without: ObserveFacts = { dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null };
  assert.equal(watchedCheck(without, at("13:00")).runner, "board");
  const closed = watchedCheck(without, BEGAN + 30 * DAY);
  assert.equal(closed.runner, "agent");
  assert.match(closed.handedOff ?? "", /could not read the stacked pull requests of a11ign\/agent-org from the code host/);
});

test("HEY-23: a settle of another repository is no sighting", () => {
  const other: ObserveFacts = facts([settle({})], { stackSettles: (repository) => (repository === "a11ign/lab" ? [settle({})] : []) });
  assert.equal(watchedCheck(other, at("13:00")).state, "open");
});

test("HEY-23: while the change is not installed the watch is not looked at, and its window begins at the first look after", () => {
  const check = watching({}, null);
  const notInstalled = facts([settle({})], { installed: () => false });
  assert.equal(watchStep(check, notInstalled, at("13:00")), null);
  const installedNow = facts([settle({ at: at("13:00") })], { installed: () => true });
  const step = watchStep(check, installedNow, at("13:00"));
  assert.ok(step !== null && "close" in step && step.close.result === "passed");
});

test("HEY-23: the repositories the sweep reads are the ones an open board check watches, from the earliest time a watch of each began", () => {
  const first = watching({}, BEGAN);
  const later: CheckRecord = { ...watching({}, BEGAN + DAY), id: "HEY-24#1", key: "HEY-24" };
  const lab: CheckRecord = { ...watching({ spec: spec("stack-merge a11ign/lab") }, BEGAN + 2 * DAY), id: "HEY-25#1", key: "HEY-25" };
  const closed: CheckRecord = { ...watching({}, BEGAN - 5 * DAY), id: "HEY-26#1", key: "HEY-26", state: "passed" };
  const agents: CheckRecord = { ...watching({}, BEGAN - 5 * DAY), id: "HEY-27#1", key: "HEY-27", runner: "agent" };
  const now = BEGAN + 3 * DAY;
  assert.deepEqual(watchedStackMerges(fileOf(first, later, lab, closed, agents), now), [{ repository: REPOSITORY, since: BEGAN }, { repository: "a11ign/lab", since: BEGAN + 2 * DAY }]);
  const notBegun: CheckRecord = { ...watching({}, null), id: "HEY-28#1", key: "HEY-28" };
  assert.deepEqual(watchedStackMerges(fileOf(notBegun), now, () => false), [], "not begun and not installed: not read");
  assert.deepEqual(watchedStackMerges(fileOf(notBegun), now, () => true), [{ repository: REPOSITORY, since: now }], "installed and not begun: it begins now");
});
