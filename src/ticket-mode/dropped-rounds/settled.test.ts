/**
 * HEY-327: a dropped round that its merged pull request shows as settled is no item. The 8 cases are the first 8 items of the two boards. A11-744's data is a stand-in, since its pull request could not be read: a person's unresolved comment on a
 * README line.
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { afterEach, test } from "node:test";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSignalItems } from "../../mcp/attention/board-signal-items.ts";
import type { PullRecordComment, PullRecordReview } from "../../plugins/contracts/code-host-pull-record.types.ts";
import { createFakeCodeHost, fakePullUrl } from "../../plugins/fakes/code-host.ts";
import { loadMarks, saveMarks } from "../board-filing/held/marks.ts";
import { detectorId } from "../board-filing/ledger.ts";
import { filingsRoute } from "../board-filing/route.ts";
import { loadSignals } from "../board-signals/store.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import { takeWorkersLogin } from "../reviewer-port/reviewer-port.ts";
import type { Case, Dismissed, Said } from "./settled.types.ts";
import { syncDroppedRounds } from "./sweep.ts";

const REPOSITORY = "example/app";
const SELF = "atomaut-scheduler[bot]";
const REVIEWER = "atomaut-reviewer";
const HEAD = "merged-head";
const at = (time: string): number => Date.parse(`2026-12-22T${time}Z`);
const iso = (time: string): string => new Date(at(time)).toISOString();

const review = (state: string, time: string, commit = HEAD): PullRecordReview => ({ author: REVIEWER, state, at: iso(time), commit, body: "", url: "u" });
const approved = (time: string): PullRecordReview => review("APPROVED", time);
const inline = ({ author, time, body }: Said): PullRecordComment => ({ author, at: iso(time), body, path: "README.md", line: 3, url: "u", resolved: false });
const resolvedInline = (said: Said): PullRecordComment => ({ ...inline(said), resolved: true });
const carolAsks = (body: string): Said => ({ author: "carol", time: "18:59:00", body });
const comment = ({ author, time, body }: Said) => ({ author, at: at(time), text: body, url: "u" });


const urlOf = (number: number): string => fakePullUrl(REPOSITORY, number);
const newFeedback = (number: number, author: string): string => `New review feedback on ${urlOf(number)}, the newest from ${author}.`;

const dismissalOf = ({ number, cause, droppedAt }: Dismissed) =>
  ({ [detectorId("round-not-done", `${urlOf(number)} ${cause} ${new Date(at(droppedAt) + 60_000).toISOString()}`)]: { reason: "met", at: 1 } });

const EIGHT: Readonly<Record<string, Case>> = {
  "HEY-272": { number: 2588, cause: "asked", round: "20:16:31", reviews: [approved("20:17:28")] },
  "HEY-274": {
    number: 2589, round: "20:43:40", finished: "20:20:00", reason: newFeedback(2589, "atomaut-scheduler"), feedback: ["20:43:29", "atomaut-scheduler"],
    replies: [comment({ author: "atomaut-scheduler", time: "20:43:29", body: "**work-gate, pr-review-blocked:** the review was posted at `0ld`" })],
    reviews: [review("CHANGES_REQUESTED", "20:17:00", "old-head"), approved("20:43:53")],
  },
  "HEY-289": {
    number: 2590, round: "20:46:18", finished: "20:20:00", reason: newFeedback(2590, "atomaut-scheduler"), feedback: ["20:45:34", "atomaut-scheduler"],
    replies: [comment({ author: "atomaut-scheduler", time: "20:45:34", body: "**work-gate, pr-review-blocked:** the review was posted at `0ld`" })],
    reviews: [approved("20:49:27")],
  },
  "A11-789": {
    number: 5796, round: "18:30:00", reason: newFeedback(5796, "github-actions"), feedback: ["18:20:00", "github-actions"],
    replies: [comment({ author: "github-actions", time: "18:20:00", body: "**Mutation (non-blocking): 7 survivors.**" })], reviews: [approved("18:40:00")],
  },
  "A11-859": {
    number: 5805, round: "18:12:00", reason: newFeedback(5805, "octo-sts"), feedback: ["18:11:18", "octo-sts"],
    replies: [comment({ author: "octo-sts", time: "18:11:18", body: "<!-- arm-refused: open-blocker 1 -->\n**Not armed: #1 is open.**" })], reviews: [approved("18:26:58")],
  },
  "A11-838": {
    number: 231, round: "17:38:00", finished: "17:00:00", reason: newFeedback(231, "github-advanced-security"), feedback: ["17:37:22", "github-advanced-security"],
    inline: [inline({ author: "github-advanced-security", time: "17:37:22", body: "## Incomplete string escaping or encoding" })], reviews: [approved("17:42:26")],
  },
  "HEY-299": { number: 2603, cause: "decisions", round: "23:27:39", reviews: [approved("23:23:07")] },
  "A11-744": { number: 744, round: "19:00:00", reason: newFeedback(744, "carol"), feedback: ["18:59:00", "carol"], inline: [inline(carolAsks("This line is wrong."))], reviews: [approved("19:05:00")] },
};

test("HEY-327: of the 8 first items only A11-838's stays", async () => {
  const { stateDirectory, listed } = board(EIGHT);
  assert.deepEqual(await listed(), ["A11-744", "A11-838", "HEY-299"], "what no rule settles");
  const items = boardSignalItems(loadSignals(stateDirectory));
  for (const { key, act } of items) if (key !== "A11-838") dismissAsActSays(stateDirectory, act);
  assert.deepEqual(await listed(), ["A11-838"]);
});

/** Dismiss through the route of the board in `stateDirectory` the item whose id `act` gives. */
function dismissAsActSays(stateDirectory: string, act: string): void {
  const id = /filing_dismiss\(id: "([^"]+)"/.exec(act)?.[1];
  const [status] = present(filingsRoute({ stateDir: stateDirectory, now: () => at("23:59:00") }, { method: "POST", path: "/api/filings/dismiss", body: { id, reason: "met by later work" } }), "the answer to dismissing the filing");
  assert.equal(status, 200, act);
}

test("HEY-327: a decision is never settled by an approval", async () => {
  assert.deepEqual(await board({ "HEY-299": { ...EIGHT["HEY-299"], reviews: [approved("23:50:00")] } }).listed(), ["HEY-299"]);
});

/** A person asked for something at 18:59 and the merged head was approved at 19:05: settled, until `change` says otherwise. */
const ASKED: Case = { number: 7, round: "19:00:00", reason: newFeedback(7, "carol"), feedback: ["18:59:00", "carol"], reviews: [approved("19:05:00")] };
const listedWith = (change: Partial<Case>): Promise<string[]> => board({ "NBF-1": { ...ASKED, ...change } }).listed();

test("HEY-327: an approval of the merged head after the feedback settles it", async () => {
  assert.deepEqual(await listedWith({}), []);
  const resolved = await listedWith({ inline: [resolvedInline(carolAsks("Rename this."))] });
  assert.deepEqual(resolved, [], "a resolved thread");
  const notice = await listedWith({ inline: [inline(carolAsks("nit (non-blocking): spacing"))] });
  assert.deepEqual(notice, [], "an open notice");
});

test("HEY-327: an approval before the feedback or on an older head, a later block and an open comment keep it", async () => {
  assert.deepEqual(await listedWith({ reviews: [approved("18:50:00")] }), ["NBF-1"], "approved before the feedback");
  assert.deepEqual(await listedWith({ reviews: [review("APPROVED", "19:05:00", "old-head")] }), ["NBF-1"], "an older head");
  assert.deepEqual(await listedWith({ reviews: [approved("19:05:00"), review("CHANGES_REQUESTED", "19:10:00")] }), ["NBF-1"], "a later block");
  const open = await listedWith({ inline: [inline(carolAsks("Rename this."))] });
  assert.deepEqual(open, ["NBF-1"], "an open comment");
});

test("HEY-327: an asked round needs an approval after it was asked", async () => {
  assert.deepEqual(await listedWith({ cause: "asked", reason: undefined, feedback: undefined, reviews: [approved("18:59:00")] }), ["NBF-1"]);
});

test("HEY-327: a round for a notice alone makes no item with no approval, unless the head is blocked", async () => {
  const notice = { ...EIGHT["A11-789"], reviews: [] };
  assert.deepEqual(await board({ "NBF-1": notice }).listed(), []);
  assert.deepEqual(await board({ "NBF-1": { ...notice, reviews: [review("CHANGES_REQUESTED", "18:10:00")] } }).listed(), ["NBF-1"]);
  assert.deepEqual(await board({ "NBF-1": { ...notice, reason: "the reviewer asked for changes" } }).listed(), ["NBF-1"], "a round that was not queued for comments");
});

test("HEY-327: a comment the run had seen when it finished does not keep a round a notice queued", async () => {
  const seen = { reviews: [], feedback: ["17:00:00", "carol"] as const };
  assert.deepEqual(await listedWith(seen), []);
  assert.deepEqual(await listedWith({ ...seen, feedback: ["18:59:00", "carol"] }), ["NBF-1"], "a comment it had not seen");
});

afterEach(() => takeWorkersLogin(null));

test("HEY-327: an open reply of the board's, the reviewer's or the workers' App keeps nothing", async () => {
  takeWorkersLogin("atomaut-workers[bot]");
  for (const author of ["atomaut-scheduler", REVIEWER, "atomaut-workers"]) assert.deepEqual(await listedWith({ inline: [inline({ author, time: "18:59:00", body: "Done." })] }), [], author);
});

test("HEY-327: a failed read, an unmerged pull request and a host without readPullRecord keep the item", async () => {
  assert.deepEqual(await listedWith({ record: null }), ["NBF-1"], "no record");
  const failing = board({ "NBF-1": ASKED });
  failing.host.readPullRecord = async () => { throw new Error("rate limited"); };
  assert.deepEqual(await failing.listed(), ["NBF-1"], "a read that throws");
  const older = board({ "NBF-1": ASKED });
  Reflect.deleteProperty(older.host, "readPullRecord");
  assert.deepEqual(await older.listed(), ["NBF-1"], "a host of 4.3");
  const open = board({ "NBF-1": ASKED });
  open.host.readPullRecord = async () => ({ state: "open", head: HEAD, reviews: present(ASKED.reviews, "the reviews of the asked round"), inlineComments: [] }) as never;
  assert.deepEqual(await open.listed(), ["NBF-1"], "not merged");
});

test("HEY-327: every merged pull request of the round has to be settled", async () => {
  const two = board({ "NBF-1": ASKED });
  two.host.seedPull(REPOSITORY, 8, { state: "merged", head: HEAD, record: { inlineComments: [inline(carolAsks("Rename this."))] } });
  const twoRuns = two.runLog["NBF-1"];
  two.runLog["NBF-1"] = [...twoRuns.slice(0, -1), { at: at("19:01:00"), kind: "round-dropped", cause: "feedback", reason: present(ASKED.reason, "the reason of the asked round"), merged: [urlOf(7), urlOf(8)] }];
  assert.deepEqual(await two.listed(), ["NBF-1"]);
});

test("HEY-327: a pull request of the round that could not be read as the ticket ended is judged too", async () => {
  const unread = board({ "NBF-1": ASKED });
  unread.host.seedPull(REPOSITORY, 8, { state: "open", head: HEAD });
  const unreadRuns = unread.runLog["NBF-1"];
  unread.runLog["NBF-1"] = [...unreadRuns.slice(0, -1), { at: at("19:01:00"), kind: "round-dropped", cause: "feedback", reason: present(ASKED.reason, "the reason of the asked round"), merged: [urlOf(7)], unread: [urlOf(8)] }];
  assert.deepEqual(await unread.listed(), ["NBF-1"]);
});

test("HEY-327: a dismissal made while the pull requests are read is kept", async () => {
  const slow = board({ "NBF-1": { ...ASKED, reviews: [] } });
  const read = slow.host.readPullRecord;
  slow.host.readPullRecord = async (url) => {
    saveMarks(slow.stateDirectory, { ...loadMarks(slow.stateDirectory), dismissed: dismissalOf({ number: 7, cause: "feedback", droppedAt: "19:00:00" }) });
    return read(url);
  };
  assert.deepEqual(await slow.listed(), []);
});

/** A board whose dropped rounds are `cases` by ticket key, over a fake code host that holds their pull requests. */
function board(cases: Readonly<Record<string, Case>>) {
  const host = createFakeCodeHost(SELF);
  for (const each of Object.values(cases)) {
    const [time, author] = each.feedback ?? [];
    host.seedPull(REPOSITORY, each.number, {
      state: "merged", head: HEAD,
      feedback: time === undefined ? {} : { feedbackAt: at(time), authors: [present(author, "the author of the seeded feedback")] },
      replies: each.replies ?? [],
      record: each.record === null ? null : { reviews: each.reviews ?? [], inlineComments: each.inline ?? [] },
    });
  }
  const stateDirectory = join(temporaryDirectory("settled-rounds-"), "state");
  const runLog = Object.fromEntries(Object.entries(cases).map(([key, each]) => [key, eventsOf(each)]));
  const context = { codeHost: host, feedbackIgnores: [REVIEWER], settings: { stateDir: stateDirectory }, store: { get: () => ({ runLog }) }, now: () => at("23:59:00") } as unknown as Parameters<typeof syncDroppedRounds>[0];
  const listed = async (): Promise<string[]> => {
    await syncDroppedRounds(context);
    return loadSignals(stateDirectory).map(({ key }) => present(key, "the key of a loaded signal")).toSorted(compareCodeUnits);
  };
  return { host, stateDirectory, runLog, ctx: context, listed };
}

function eventsOf({ number, cause = "feedback", reason, round, finished = "18:00:00" }: Case): RunEvent[] {
  const dropped = at(round) + 60_000;
  const logged = reason ?? null;
  return [
    { at: at(finished), kind: "finished", outcome: "ready-pr" },
    { at: at(round), kind: "round", cause, reason: logged },
    { at: dropped - 1, kind: "merged", url: urlOf(number) },
    { at: dropped, kind: "round-dropped", cause, reason: logged, merged: [urlOf(number)] },
  ] as RunEvent[];
}
