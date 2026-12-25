// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a stub that answers from a table and records each call: no network
/**
 * HEY-23: the stacked pull requests a repository settled, read from each pull request's issue timeline, so the board can tell a stacked merge a bot made from one a person made
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createStackSettleReader, MAX_LIST_PAGES, pullsArgs, timelineArgs } from "./stack-settles.ts";
import { createCodeHost } from "../code-host/code-host.ts";
import type { AsyncGh } from "../index.types.ts";
import { fakePluginDeps } from "../../../src/plugins/fakes/deps.ts";

const REPOSITORY = "a11ign/agent-org";
const SINCE = Date.parse("2026-11-02T10:00:00Z");
const iso = (time: string): string => `2026-11-02T${time}:00Z`;

type Event = Record<string, unknown>;
type Who = Readonly<{ login: string; type: "Bot" | "User" }>;
const ARM: Who = { login: "arm-bot[bot]", type: "Bot" };
const DAN: Who = { login: "DanBeckDev", type: "User" };
const MERGE_QUEUE: Who = { login: "github-merge-queue[bot]", type: "Bot" };
const by = (event: string, actor: Who, time: string): Event => ({ event, actor, created_at: iso(time) });
const stacked = (time = "09:00"): Event => by("added_to_stack", { login: "a11ign-workers[bot]", type: "Bot" }, time);
const pull = (number: number, over: Record<string, unknown> = {}): Record<string, unknown> =>
  ({ number, html_url: `https://github.com/${REPOSITORY}/pull/${number}`, state: "open", merged_at: null, updated_at: iso("12:30"), ...over });

/**
 * A `gh` that answers the pull request lists and timelines it is given, and records every call; a call it has no answer for fails as GitHub's refusal does.
 *
 * @param lists the pages of pull requests, by page number
 * @param timelines the timelines, by pull request number
 */
function world(lists: Record<number, readonly Record<string, unknown>[]>, timelines: Record<number, readonly Event[]>) {
  const calls: string[][] = [];
  const gh: AsyncGh = async (args) => {
    calls.push(args);
    return answerFor(lists, timelines, args[1]);
  };
  return { gh, calls, timelineCalls: () => calls.filter(([, path]) => path.includes("/timeline")).map(([, path]) => path) };
}

/**
 * What `gh` prints for `path`: the page of pull requests or of a timeline the world holds, or a refusal as GitHub's is for one it has none of.
 *
 * @param lists the pages of pull requests, by page number
 * @param timelines the timelines, by pull request number
 * @param path the path `gh api` is given
 */
function answerFor(lists: Record<number, readonly Record<string, unknown>[]>, timelines: Record<number, readonly Event[]>, path: string): string {
  const list = /\/pulls\?.*&page=(\d+)$/.exec(path);
  const timeline = /\/issues\/(\d+)\/timeline\?.*&page=(\d+)$/.exec(path);
  const rows = list === null ? timelinePage(timelines, timeline) : lists[Number(list[1])];
  if (rows === undefined) throw new Error(`gh: no answer for ${path}`);
  return JSON.stringify(rows);
}

/**
 * The page of a timeline a world holds: its events on the first page, and none after.
 *
 * @param timelines the timelines, by pull request number
 * @param match what the timeline path matched, or null for a path that is none
 */
function timelinePage(timelines: Record<number, readonly Event[]>, match: RegExpExecArray | null): readonly Event[] | undefined {
  if (match === null) return undefined;
  return Number(match[2]) > 1 ? [] : timelines[Number(match[1])];
}

test("HEY-23: a stacked pull request the arm bot queued is a settle by a bot, with who, how and when", async () => {
  const { gh } = world({ 1: [pull(2001)] }, { 2001: [stacked(), by("added_to_merge_queue", ARM, "12:10")] });
  assert.deepEqual(await createStackSettleReader(gh)(REPOSITORY, SINCE), [{ number: 2001, url: `https://github.com/${REPOSITORY}/pull/2001`, how: "queued", actor: "arm-bot[bot]", bot: true, at: Date.parse(iso("12:10")) }]);
});

test("HEY-23: a stacked pull request a user queued is a settle by a user", async () => {
  const { gh } = world({ 1: [pull(2002)] }, { 2002: [stacked(), by("added_to_merge_queue", DAN, "12:10")] });
  const [settle] = (await createStackSettleReader(gh)(REPOSITORY, SINCE)) ?? [];
  assert.equal(settle.actor, "DanBeckDev");
  assert.equal(settle.bot, false);
});

test("HEY-23: a pull request outside a stack is no settle, whoever merged it", async () => {
  const { gh } = world({ 1: [pull(2003, { state: "closed", merged_at: iso("12:20") })] }, { 2003: [by("merged", ARM, "12:20")] });
  assert.deepEqual(await createStackSettleReader(gh)(REPOSITORY, SINCE), []);
});

test("HEY-23: the settle is the EARLIEST of queued, auto-merge and merged: a person who queued a pull request the queue then merged settled it (#1872's own timeline)", async () => {
  const { gh } = world({ 1: [pull(1872, { state: "closed", merged_at: iso("12:20") })] }, {
    1872: [stacked(), by("merged", DAN, "12:20"), by("added_to_merge_queue", DAN, "12:10")],
  });
  const settles = await createStackSettleReader(gh)(REPOSITORY, SINCE);
  assert.deepEqual(settles?.map(({ how, actor, bot }) => [how, actor, bot]), [["queued", "DanBeckDev", false]]);
});

test("HEY-23: auto-merge turned on by a bot before the merge is the settle", async () => {
  const { gh } = world({ 1: [pull(2004, { state: "closed", merged_at: iso("12:20") })] }, { 2004: [stacked(), by("auto_merge_enabled", ARM, "12:05"), by("merged", MERGE_QUEUE, "12:20")] });
  const settles = await createStackSettleReader(gh)(REPOSITORY, SINCE);
  assert.deepEqual(settles?.map(({ how, actor }) => [how, actor]), [["auto-merge", "arm-bot[bot]"]]);
});

test("HEY-23: a settle from before `since` is left out, and so is a pull request not updated since", async () => {
  const { gh, timelineCalls } = world({ 1: [pull(2005), pull(2006, { updated_at: iso("08:00") })] }, {
    2005: [stacked(), by("added_to_merge_queue", ARM, "09:30")],
    2006: [stacked(), by("added_to_merge_queue", ARM, "07:30")],
  });
  assert.deepEqual(await createStackSettleReader(gh)(REPOSITORY, SINCE), []);
  assert.deepEqual(timelineCalls().map((path) => /issues\/(\d+)/.exec(path)?.[1]), ["2005"], "2006 was not updated since, so its timeline is not read");
});

test("HEY-23: a pull request closed unmerged is not read", async () => {
  const { gh, timelineCalls } = world({ 1: [pull(2007, { state: "closed" })] }, {});
  assert.deepEqual(await createStackSettleReader(gh)(REPOSITORY, SINCE), []);
  assert.deepEqual(timelineCalls(), []);
});

test("HEY-23: the list is paged newest-updated first only until a page reaches `since`", async () => {
  const fresh = Array.from({ length: 100 }, (_, index) => pull(3000 + index, { state: "closed" }));
  const { gh, calls } = world({ 1: fresh, 2: [pull(2999, { state: "closed", updated_at: iso("08:00") })], 3: [] }, {});
  assert.deepEqual(await createStackSettleReader(gh)(REPOSITORY, SINCE), []);
  assert.deepEqual(calls.map(([, path]) => path), [pullsArgs(REPOSITORY, 1)[1], pullsArgs(REPOSITORY, 2)[1]], "page 3 is not asked for");
});

test("HEY-23: a list that never reaches `since` in the pages the plugin reads is null, never 'none'", async () => {
  const fresh = (page: number) => Array.from({ length: 100 }, (_, index) => pull(page * 1000 + index, { state: "closed" }));
  const { gh, calls } = world(Object.fromEntries(Array.from({ length: MAX_LIST_PAGES + 1 }, (_, index) => [index + 1, fresh(index + 1)])), {});
  assert.equal(await createStackSettleReader(gh)(REPOSITORY, SINCE), null);
  assert.equal(calls.length, MAX_LIST_PAGES);
});

test("HEY-23: a timeline is read again only when its pull request was updated", async () => {
  let updated = iso("12:30");
  const lists = { get 1() { return [pull(2001, { updated_at: updated })]; } };
  const { gh, timelineCalls } = world(lists, { 2001: [stacked(), by("added_to_merge_queue", ARM, "12:10")] });
  const read = createStackSettleReader(gh);
  assert.equal((await read(REPOSITORY, SINCE))?.length, 1);
  assert.equal((await read(REPOSITORY, SINCE))?.length, 1);
  assert.equal(timelineCalls().length, 1, "the second read took the timeline from memory");
  updated = iso("13:30");
  assert.equal((await read(REPOSITORY, SINCE))?.length, 1);
  assert.equal(timelineCalls().length, 2, "an updated pull request is read again");
});

test("HEY-23: a refused page, a refused timeline and an answer that is no list are null, never 'none'", async () => {
  assert.equal(await createStackSettleReader(world({}, {}).gh)(REPOSITORY, SINCE), null, "no page");
  assert.equal(await createStackSettleReader(world({ 1: [pull(2001)] }, {}).gh)(REPOSITORY, SINCE), null, "no timeline");
  assert.equal(await createStackSettleReader(async () => "{\"message\":\"Not Found\"}")(REPOSITORY, SINCE), null, "an object");
  assert.equal(await createStackSettleReader(async () => "not json")(REPOSITORY, SINCE), null, "no JSON");
  assert.equal(await createStackSettleReader(world({ 1: [{ number: 5 }] }, {}).gh)(REPOSITORY, SINCE), null, "a pull request with no time");
});

test("HEY-23: a repository that is no owner/name, and a time that is no time, are not asked about", async () => {
  const { gh, calls } = world({ 1: [] }, {});
  const read = createStackSettleReader(gh);
  assert.equal(await read("agent-org", SINCE), null);
  assert.equal(await read("a11ign/agent-org; rm -rf", SINCE), null);
  assert.equal(await read(REPOSITORY, Number.NaN), null);
  assert.deepEqual(calls, []);
});

test("HEY-23: the read changes nothing on the code host: every call is a `gh api` GET with no method, field or input", async () => {
  const { gh, calls } = world({ 1: [pull(2001), pull(2002, { state: "closed", merged_at: iso("12:20") })] }, {
    2001: [stacked(), by("added_to_merge_queue", ARM, "12:10")],
    2002: [stacked(), by("merged", DAN, "12:20")],
  });
  await createStackSettleReader(gh)(REPOSITORY, SINCE);
  assert.ok(calls.length >= 3);
  for (const args of calls) assert.match(args.join(" "), /^api repos\/[^ ]+\/(pulls|issues\/\d+\/timeline)\?[^ ]+$/, `a plain GET of one path: ${args.join(" ")}`);
  assert.deepEqual(calls.map((args) => args[1]).filter((path) => path.includes("/timeline")), [timelineArgs(REPOSITORY, 2001, 1)[1], timelineArgs(REPOSITORY, 2002, 1)[1]]);
});

test("HEY-23: the GitHub code host serves the read through its own gh, as the one `gh api` GET of the repository's pull requests and of each timeline", async () => {
  const asked: string[][] = [];
  const answers: Record<string, unknown> = {
    [pullsArgs(REPOSITORY, 1)[1]]: [pull(2001)],
    [timelineArgs(REPOSITORY, 2001, 1)[1]]: [stacked(), by("added_to_merge_queue", ARM, "12:10")],
  };
  const host = createCodeHost(fakePluginDeps({ execAsync: async (_file, args) => { asked.push([...args]); return { status: 0, stdout: JSON.stringify(answers[args.at(-1) ?? ""] ?? []), stderr: "" }; } }));
  assert.deepEqual((await host.readStackSettles!(REPOSITORY, SINCE))?.map(({ number, actor, bot }) => [number, actor, bot]), [[2001, "arm-bot[bot]", true]]);
  assert.deepEqual(asked.map((args) => args.at(-1)), [pullsArgs(REPOSITORY, 1)[1], timelineArgs(REPOSITORY, 2001, 1)[1]]);
});
