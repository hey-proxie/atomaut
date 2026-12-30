import assert from "node:assert/strict";
import { test } from "node:test";

import type { TraceEvent } from "../store.ts";
import { budgetedGh, budgetLine, githubEventsOfMerged, githubSummary, httpStatusOf, listMergedPulls, listOpenRows, readListings, splitHttp } from "../trace.ts";
import { resolveSubject } from "../trace/subject.ts";
import { at, ROW_REPO } from "../trace-fixture.ts";
import type { CodedError, FakeGhTables, FlakyFakeCounts, FlakyFakeOptions, ListingTables, MergedItemOptions, MeteredFakeCounts, MeteredFakeOptions, PullItem, PullRecordOptions, RatePool, UnnamedPool } from "./trace-github-budget.types.ts";

/**
 * A `gh api` that answers from a table and fails like gh does for anything else: a pull request, or the timeline of a row (the cross-references a pull request naming it leaves there).
 * @param tables the answers to serve
 * @param tables.pulls pull requests by number, each returned as the API returns it
 * @param tables.timelines timeline events by issue number
 */
const fakeGh = ({ pulls, timelines }: FakeGhTables) => (arguments_: string[]) => {
  const path = arguments_[0] === "-X" ? arguments_[2] : arguments_[0];
  const pull = /pulls\/(\d+)$/.exec(path);
  if (pull) {
    if (Object.hasOwn(pulls, pull[1])) return pulls[pull[1]];
    throw Object.assign(new Error("gh: Not Found (HTTP 404)"), { stderr: "gh: Not Found (HTTP 404)" });
  }
  const timeline = /issues\/(\d+)\/timeline$/.exec(path);
  if (timeline) return timelines[timeline[1]] ?? [];
  throw new Error(`unexpected gh call ${arguments_.join(" ")}`);
};

const mention = (number: number, body: string, { repo: repository = ROW_REPO, pull = true } = {}) => ({ event: "cross-referenced", source: { type: "issue", issue: { number, body, repository_url: `https://api.github.com/repos/${repository}`, ...(pull && { pull_request: {} }) } } });

test("SUBJECT OF A NUMBER: a pull request resolves to the rows it closes, a row to the pull requests that close it", () => {
  const timelines = { 9001: [mention(9100, "Closes #9001\n"), mention(9200, "Closes: none -- 9001 mentioned"), mention(9300, "Closes a11ign/other#9001"), mention(9400, "Closes #9001", { repo: "a11ign/agent-org" }), mention(9500, "Closes #9001", { pull: false }), { event: "labeled" }] };
  const gh = fakeGh({ pulls: { 9100: { body: "Closes #9001\n" } }, timelines });
  assert.deepEqual(resolveSubject(9100, ROW_REPO, gh), { rows: [9001], prs: [9100] }, "asked as a pull request");
  assert.deepEqual(resolveSubject(9001, ROW_REPO, gh), { rows: [9001], prs: [9100] }, "asked as a row: a mention that closes nothing, closes another repository's row, is another repository's pull request, or is an issue, is not a link");
});

test("SUBJECT OF A NUMBER (#3644): a row's pull requests are read from its timeline, page by page, and no call is a search", () => {
  const seen: string[] = [];
  const full = Array.from({ length: 100 }, () => ({ event: "labeled" }));
  const timeline = (arguments_: string[]) => {
    seen.push(arguments_.join(" "));
    return arguments_.join(" ").endsWith('page=1') ? full : [mention(9100, "Closes #9001")];
  };
  const found = resolveSubject(9001, ROW_REPO, (arguments_) => (/pulls\//.test(arguments_[0]) ? (() => { throw Object.assign(new Error("Not Found"), { stderr: "HTTP 404" }); })() : timeline(arguments_)));
  assert.deepEqual(found, { rows: [9001], prs: [9100] }, "the pull request is on page 2 of the timeline");
  assert.equal(seen.length, 2);
  assert.ok(seen.every((call) => !/search/.test(call)), seen.join("\n"));
});

test("SUBJECT OF A NUMBER: only a 404 means 'this is a row'; any other failure throws rather than printing a trace without the leads' turns", () => {
  assert.throws(() => resolveSubject(9001, ROW_REPO, rateLimitedGh), /403/);
});

/**
 * A `gh api` that counts what reaches it, and answers the closed-pull-requests list (newest update first), the open-issue list, an issue and an empty timeline the way GitHub does. A search is refused outright.
 * A real reply names its rate pool; a fake that does not is refused (see POOL).
 * @param options the pull requests and issues to serve
 * @param options.merged the merged pull requests, newest update first
 * @param options.open the open issues
 */
function listingGh({ merged = [], open = [] }: ListingTables = {}) {
  const seen: string[] = [];
  const gh = (arguments_: string[]) => {
    seen.push(arguments_.join(" "));
    assert.ok(arguments_.every((argument: string) => !/search/.test(argument)), `the search API is not read: ${arguments_.join(" ")}`);
    const field = (name: string) => arguments_.find((argument: string) => argument.startsWith(`${name}=`))?.slice(name.length + 1);
    const page = Number(field("page") ?? 1);
    const slice = <T>(list: T[]) => list.slice((page - 1) * 100, page * 100);
    if (arguments_.some((argument: string) => /\/pulls$/.test(argument))) return slice([...merged].toSorted((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)));
    if (arguments_.some((argument: string) => /\/issues$/.test(argument))) return slice(open);
    if (/\/timeline\?/.test(arguments_[0])) return [];
    return { created_at: "2026-09-29T10:00:00Z", user: { login: "someone" } };
  };
  return Object.assign(gh, { seen, rate: { remaining: 4000, resource: "core" } });
}

const mergedItem = (number: number, { body = "", mergedAt = "2026-09-29T11:00:00Z", updatedAt = mergedAt }: MergedItemOptions = {}): PullItem => ({ number, created_at: "2026-09-29T09:00:00Z", updated_at: updatedAt, merged_at: mergedAt, body });

/**
 * A rate-limited `gh api`: every pull request read is refused with a 403.
 * @param arguments_ the arguments of the call
 */
const rateLimitedGh = (arguments_: string[]) => { if (/pulls\//.test(arguments_[0])) throw Object.assign(new Error("HTTP 403 rate limit"), { stderr: "HTTP 403 rate limit" }); return []; };

/**
 * A pull request record of a closed row, as the API returns it in a listing.
 * @param options the repository, number, row and merge time of the pull request
 * @param options.repo the repository it is in
 * @param options.number its number
 * @param options.row the row it closes
 * @param options.mergedAt when it merged
 */
const pullRecord = ({ repo, number, row, mergedAt }: PullRecordOptions) => ({ repo, number, createdAt: "2026-09-29T09:00:00Z", mergedAt, body: `Closes a11ign/a11ign#${row}` });

/**
 * A pull request record that closes `row`, in the a11ign/a11ign repository.
 * @param number the pull request's number
 * @param row the row it closes
 * @param mergedAt when it merged
 */
const closingPull = (number: number, row: number, mergedAt: string) => ({ repo: "a11ign/a11ign", number, createdAt: "2026-09-29T09:00:00Z", mergedAt, body: `Closes a11ign/a11ign#${row}` });

/**
 * A budgeted `gh` whose replies name no pool: the budget refuses them.
 * @param rate the rate-limit pool the replies report, or none
 */
const unnamedPool = (rate: UnnamedPool) => budgetedGh({ gh: Object.assign(() => ({}), { rate }), budget: 5 });

test("BUDGET: the (budget+1)th call is refused BEFORE it is made, every call is counted, and the refusal says why", () => {
  const underlying = listingGh();
  const bounded = budgetedGh({ gh: underlying, budget: 2 });
  bounded(["a"]);
  bounded(["b"]);
  assert.throws(() => bounded(["c"]), { code: "GH_CALLS_SPENT", message: /--calls 2 is spent/ });
  assert.deepEqual(underlying.seen, ["a", "b"], "the third call never reached gh");
  assert.equal(bounded.calls, 2);
  const failing = budgetedGh({ gh: () => { throw new Error("HTTP 422"); }, budget: 5 });
  assert.throws(() => failing(["x"]), /HTTP 422/);
  assert.equal(failing.calls, 1, "a call that failed was still a call");
});

test("BUDGET: --calls 0 makes NO gh call at all, and says the list of merged pull requests cannot be had rather than printing smaller weeks", () => {
  const underlying = listingGh({ merged: [mergedItem(1)] });
  const gh = budgetedGh({ gh: underlying, budget: 0 });
  assert.throws(() => readListings({ repos: ["a11ign/a11ign"], rowRepo: "a11ign/a11ign", window: { from: at("2026-09-28T00:00:00Z"), to: at("2026-10-05T00:00:00Z") }, gh, budget: 0 }),
    (error: unknown) => Error.isError(error) && /--calls 0 is too small to list the merged pull requests \(0 made\)/.test(error.message) && (error.cause as CodedError).code === "GH_CALLS_SPENT");
  assert.deepEqual(underlying.seen, [], "not the merged-PR list, not the open-row list");
});

test("BUDGET: the merged-PR list and the open-row list are COUNTED, page by page; a budget spent before the open rows leaves them unknown, not empty", () => {
  const merged = Array.from({ length: 150 }, (_, index) => mergedItem(index + 1, { body: `Closes a11ign/a11ign#${1000 + index}` }));
  const open = [{ number: 7 }, { number: 8, pull_request: {} }, { number: 9 }];
  const window = { from: at("2026-09-28T00:00:00Z"), to: at("2026-10-05T00:00:00Z") };
  const whole = listingGh({ merged, open });
  const gh = budgetedGh({ gh: whole, budget: 10 });
  const listings = readListings({ repos: ["a11ign/a11ign"], rowRepo: "a11ign/a11ign", window, gh, budget: 10 });
  assert.equal(listings.pulls.length, 150, "both pages of the list");
  assert.deepEqual(listings.pulls[0], { repo: "a11ign/a11ign", number: 1, createdAt: "2026-09-29T09:00:00Z", mergedAt: "2026-09-29T11:00:00Z", body: "Closes a11ign/a11ign#1000" });
  assert.deepEqual(listings.openRows, [7, 9], "a pull request the issues endpoint lists is not an open row");
  assert.equal(gh.calls, 3, "two pull-request pages and one issues page, each a counted call");
  const tight = listingGh({ merged, open });
  const short = readListings({ repos: ["a11ign/a11ign"], rowRepo: "a11ign/a11ign", window, gh: budgetedGh({ gh: tight, budget: 2 }), budget: 2 });
  assert.equal(short.pulls.length, 150);
  assert.equal(short.openRows, null, "unknown is null (printed `not asked`), never an empty list that calls nothing open");
  assert.equal(tight.seen.length, 2);
});

test("BUDGET (#3644): the merged list reads newest update first and STOPS at the window; an unmerged or out-of-window pull request is not a merge; a list too long to finish is REFUSED, not cut short", () => {
  const window = { from: at("2026-09-14T00:00:00Z"), to: at("2026-10-05T00:00:00Z") };
  const inside = Array.from({ length: 120 }, (_, index) => mergedItem(index + 1, { mergedAt: "2026-09-29T11:00:00Z" }));
  const closedUnmerged = { ...mergedItem(500), merged_at: null };
  const touchedLater = mergedItem(501, { mergedAt: "2026-09-01T11:00:00Z", updatedAt: "2026-09-30T00:00:00Z" });
  const old = Array.from({ length: 300 }, (_, index) => mergedItem(1000 + index, { mergedAt: "2026-08-01T00:00:00Z" }));
  const world = listingGh({ merged: [...inside, closedUnmerged, touchedLater, ...old] });
  const pulls = listMergedPulls({ repo: "a11ign/a11ign", window, gh: world });
  assert.deepEqual(pulls.map((pull) => pull.number).toSorted((a, b) => a - b), inside.map((pull) => pull.number), "the merges in the window, and neither the unmerged one nor the one merged before it");
  assert.deepEqual(pulls[0], { repo: "a11ign/a11ign", number: pulls[0].number, createdAt: "2026-09-29T09:00:00Z", mergedAt: "2026-09-29T11:00:00Z", body: "" });
  const shuffled = [mergedItem(7, { mergedAt: "2026-09-30T00:00:00Z" }), mergedItem(9, { mergedAt: "2026-09-29T00:00:00Z" }), mergedItem(8, { mergedAt: "2026-09-29T00:00:00Z", updatedAt: "2026-10-01T00:00:00Z" })];
  assert.deepEqual(listMergedPulls({ repo: "a11ign/a11ign", window, gh: listingGh({ merged: shuffled }) }).map((pull) => pull.number), [8, 9, 7], "in order of merge, then number, whatever order of update the list came in");
  assert.equal(world.seen.length, 2, "the second page reaches the first pull request updated before the window and the list stops there: 422 closed pull requests, three pages never read");
  const endless = (arguments_: string[]) => (arguments_.some((argument) => /per_page/.test(argument)) ? Array.from({ length: 100 }, (_, index) => mergedItem(index + 1)) : []);
  assert.throws(() => listMergedPulls({ repo: "a11ign/a11ign", window, gh: endless }), /more than 3000 closed pull requests updated since 2026-09-14T00:00:00.000Z.*narrow --since/);
  const one = listingGh({ open: [{ number: 3 }] });
  assert.deepEqual(listOpenRows({ rowRepo: "a11ign/a11ign", gh: one }), [3]);
  assert.equal(one.seen.length, 1, "a list on one page is read in one call");
});

test("BUDGET: a pull request costs several calls, and the budget is checked per CALL: it is never overshot, and what it cut off is named unread", () => {
  const pulls = [pullRecord({ repo: "a11ign/a11ign", number: 30, row: 3, mergedAt: "2026-09-29T13:00:00Z" }), pullRecord({ repo: "a11ign/agent-org", number: 10, row: 1, mergedAt: "2026-09-29T11:00:00Z" }), pullRecord({ repo: "a11ign/a11ign", number: 20, row: 2, mergedAt: "2026-09-29T12:00:00Z" })];
  const underlying = listingGh();
  const gh = budgetedGh({ gh: underlying, budget: 5 });
  const { events, unreadRows } = githubEventsOfMerged({ pulls, rowRepo: "a11ign/a11ign", held: [], gh });
  assert.equal(gh.calls, 5, "exactly the budget: the sixth call was refused before it was made");
  assert.equal(underlying.seen.length, 5);
  assert.deepEqual(unreadRows, [2, 3], "the oldest merge was read whole (its pull request, 2 calls, and its row, 2); the next stopped at its timeline, and nothing after it was tried");
  assert.deepEqual(events.map((event) => [event.id, event.repo]), [
    ["gh:a11ign/agent-org#10:opened:once", "agent-org"],
    ["gh:a11ign/a11ign#1:filed:once", null],
  ], "what finished is kept, a keyed repository's pull request carries its short name, and the cut-off subject stores nothing");
});

test("BUDGET: a failure that is not the budget is not swallowed, and a pull request the store already holds costs no call", () => {
  const pulls = [{ repo: "a11ign/a11ign", number: 20, createdAt: "2026-09-29T09:00:00Z", mergedAt: "2026-09-29T12:00:00Z", body: "Closes a11ign/a11ign#2" }];
  const broken = budgetedGh({ gh: () => { throw new Error("HTTP 403"); }, budget: 50 });
  assert.throws(() => githubEventsOfMerged({ pulls, rowRepo: "a11ign/a11ign", held: [], gh: broken }), /HTTP 403/);
  const held = [{ kind: "merged", pr: 20, repo: null } as TraceEvent, { kind: "closed", row: 2 } as TraceEvent];
  const idle = budgetedGh({ gh: listingGh(), budget: 0 });
  assert.deepEqual(githubEventsOfMerged({ pulls, rowRepo: "a11ign/a11ign", held, gh: idle }), { events: [], unreadRows: [] }, "nothing to read, so even a budget of 0 reads and marks nothing");
});

/**
 * A `gh` that answers `{}` and reports the rate limit a reply would carry: `remaining` counts down from `start` by one per call, from the pool `resource`.
 * @param options the starting rate limit and its pool
 * @param options.start the remaining calls before the first reply
 * @param options.resource the rate-limit pool the replies name
 */
function meteredFake({ start, resource = "core" }: MeteredFakeOptions) {
  const state = { made: 0, rate: null as RatePool | null };
  const gh = () => {
    state.made += 1;
    state.rate = { remaining: start - state.made, resource };
    return {};
  };
  return Object.defineProperties(gh, { made: { get: () => state.made }, rate: { get: () => state.rate } }) as typeof gh & MeteredFakeCounts;
}

/**
 * The error `execFileSync` throws for a `gh api` that exits 1: `gh` says the status on stderr, and the message carries it after the command.
 * @param status the HTTP status the failed reply carries
 * @param text the words after the status, "Error" when none is given
 */
const ghFailure = (status: number, text = "Error") => Object.assign(new Error(`Command failed: gh api repos/a11ign/a11ign/commits/b79830d/check-runs\ngh: ${text} (HTTP ${status})`), { status: 1, stderr: `gh: ${text} (HTTP ${status})\n`, stdout: `HTTP/2.0 ${status} ${text}\r\n\r\n{}` });

test("RETRY (#3700): the status of a failed gh call is read off its stderr, its message or its -i reply, and a failure naming none is null, never 0", () => {
  assert.equal(httpStatusOf(ghFailure(500, "Internal Server Error")), 500);
  assert.equal(httpStatusOf({ stderr: "", message: "x", stdout: "HTTP/2.0 502 Bad Gateway\r\nretry-after: 1" }), 502);
  assert.equal(httpStatusOf(new Error("HTTP 503")), 503);
  const spawnError = Object.assign(new Error("spawn gh ENOENT"), { code: "ENOENT" });
  assert.equal(httpStatusOf(spawnError), null);
  assert.equal(httpStatusOf(undefined), null);
});

test("RETRY (#3700): a 500 that the next call clears is survived, every try is a COUNTED call, and the pause before each grows", () => {
  const waits: number[] = [];
  const underlying = flakyGh([ghFailure(500), ghFailure(500)]);
  const bounded = budgetedGh({ gh: underlying, budget: 10, pause: (ms) => { waits.push(ms); } });
  assert.deepEqual(bounded(["repos/a11ign/a11ign/pulls"]), { ok: true });
  assert.equal(underlying.made, 3, "the third try answered");
  assert.equal(bounded.calls, 3, "the budget line's total counts all three tries, not the one the reader asked for");
  assert.deepEqual(waits, [2000, 4000], "a pause before each retry, longer before the last");
  assert.equal(bounded.stopped, null, "a call that was cleared stopped nothing");
});

test("RETRY (#3700): each of 500, 502, 503 and 504 is retried", () => {
  for (const status of [500, 502, 503, 504]) assertTriedAgain(status);
});

function assertTriedAgain(status: number) {
  const underlying = flakyGh([ghFailure(status)]);
  const bounded = budgetedGh({ gh: underlying, budget: 10, pause: () => {} });
  bounded(["x"]);
  assert.equal(underlying.made, 2, `HTTP ${status} was tried again`);
}

const FULL_POOL: RatePool = { remaining: 4000, resource: "core" };

/**
 * A `gh` whose calls throw `failures` in order and then answer; `made` is every call that reached it.
 * @param failures the errors to throw, one per call, in order
 * @param options the rate limit the answers report
 * @param options.rate the remaining calls and the pool they come from
 */
function flakyGh(failures: unknown[], { rate = FULL_POOL }: FlakyFakeOptions = {}) {
  const state = { made: 0 };
  const gh = () => {
    state.made += 1;
    if (state.made <= failures.length) throw failures[state.made - 1];
    return { ok: true };
  };
  return Object.defineProperties(gh, { made: { get: () => state.made }, rate: { value: rate } }) as typeof gh & FlakyFakeCounts;
}

test("RETRY (#3700): a 4xx is an ANSWER and is NOT retried: 404, 403 and 422 each reach the caller as they came, after one call and no pause", () => {
  for (const status of [404, 403, 422]) assertAnsweredAtOnce(status);
  const unknown = flakyGh([new Error("spawn gh ENOENT")]);
  assert.throws(() => budgetedGh({ gh: unknown, budget: 10, pause: () => {} })(["x"]), /ENOENT/);
  assert.equal(unknown.made, 1, "a failure that names no status is not retried either");
});

function assertAnsweredAtOnce(status: number) {
  const waits: number[] = [];
  const failure = ghFailure(status);
  const underlying = flakyGh([failure, failure, failure]);
  const bounded = budgetedGh({ gh: underlying, budget: 10, pause: (ms) => { waits.push(ms); } });
  assert.throws(() => bounded(["x"]), (error) => error === failure, `HTTP ${status} is the error itself, not a stop`);
  assert.equal(underlying.made, 1, `HTTP ${status} was asked once`);
  assert.deepEqual(waits, [], `HTTP ${status} waited for nothing`);
  assert.equal(bounded.stopped, null);
}

test("RETRY (#3700): a 500 that outlasts its tries STOPS the run with the url and the status, as a stop (code, reason failure), not a stack", () => {
  const underlying = flakyGh([ghFailure(500), ghFailure(500), ghFailure(500), ghFailure(500)]);
  const bounded = budgetedGh({ gh: underlying, budget: 10, pause: () => {} });
  assert.throws(() => bounded(["-i", "repos/a11ign/a11ign/commits/b79830d/check-runs", "-f", "page=1"]), { code: "GH_CALLS_SPENT", reason: "failure", message: "stopped at gh api -i repos/a11ign/a11ign/commits/b79830d/check-runs -f page=1: HTTP 500 after 3 attempts" });
  assert.equal(underlying.made, 3, "three tries, and no fourth");
  assert.equal(bounded.calls, 3);
  assert.equal(bounded.stopped?.reason, "failure");
});

test("RETRY (#3700): the tries are the BUDGET's and the PACE's: a budget that ends mid-retry refuses the try, and a gap longer than the pause is still kept", () => {
  const tight = flakyGh([ghFailure(500), ghFailure(500), ghFailure(500)]);
  const bounded = budgetedGh({ gh: tight, budget: 2, pause: () => {} });
  assert.throws(() => bounded(["x"]), { reason: "budget", message: /--calls 2 is spent/ });
  assert.equal(tight.made, 2, "the third try was refused BEFORE it was made");
  let now = 0;
  const waits: number[] = [];
  const pauseFor = (ms: number) => {
    waits.push(ms);
    now += ms;
  };
  const slow = budgetedGh({ gh: flakyGh([ghFailure(503)]), budget: 10, gapMs: 3000, clock: () => now, pause: pauseFor });
  slow(["x"]);
  assert.deepEqual(waits, [2000, 1000], "the retry pause (2000) and then the 1000 ms the 3000 ms gap still lacked");
  const low = flakyGh([ghFailure(500)], { rate: { remaining: 5, resource: "core" } });
  assert.throws(() => budgetedGh({ gh: low, budget: 10, floor: 10, pause: () => {} })(["x"]), { reason: "floor" }, "a retry is under the floor like any call");
});

test("RETRY (#3700): a pull request whose reading a 500 stopped is unread, what was read before it is kept, and the summary says the run stopped at the url", () => {
  const pulls = [closingPull(20, 2, "2026-09-29T12:00:00Z"), closingPull(10, 1, "2026-09-29T11:00:00Z")];
  const underlying = listingGh();
  const failing = (arguments_: string[]) => {
    if (arguments_.join(" ").includes("pulls/20")) throw ghFailure(500);
    return underlying(arguments_);
  };
  const gh = budgetedGh({ gh: Object.assign(failing, { rate: underlying.rate }), budget: 50, pause: () => {} });
  const { events, unreadRows } = githubEventsOfMerged({ pulls, rowRepo: "a11ign/a11ign", held: [], gh });
  assert.deepEqual(events.map((event) => event.id), ["gh:a11ign/a11ign#10:opened:once", "gh:a11ign/a11ign#1:filed:once"], "the older merge was read whole and kept");
  assert.deepEqual(unreadRows, [2], "the pull request the 500 stopped is named unread");
  assert.equal(gh.stopped?.reason, "failure");
  const github = { calls: gh.calls, read: events.length, added: events.length, remaining: {}, stopped: gh.stopped };
  assert.match(githubSummary({ github, budget: 50, unread: 1 }), /STOPPED AT THE GITHUB ERROR: stopped at gh api repos\/a11ign\/a11ign\/pulls\/20: HTTP 500 after 3 attempts$/);
});

test("RETRY (#3700): a 500 that stops the LISTING is an error that names the url and the status and carries the stop's code, so the entry prints it and exits 1", () => {
  const window = { from: at("2026-09-28T00:00:00Z"), to: at("2026-10-05T00:00:00Z") };
  const gh = budgetedGh({ gh: Object.assign(() => { throw ghFailure(500); }, { rate: { remaining: 4000, resource: "core" } }), budget: 50, pause: () => {} });
  assert.throws(() => readListings({ repos: ["a11ign/a11ign"], rowRepo: "a11ign/a11ign", window, gh, budget: 50 }), { code: "GH_CALLS_SPENT", message: /stopped at gh api -X GET repos\/a11ign\/a11ign\/pulls .*HTTP 500 after 3 attempts, listing the merged pull requests \(3 made\).*run it again/ });
});

test("PACE (#3644): a call waits until the gap since the last one ended, the first and a late one wait for nothing, and the budget refusal comes before any wait", () => {
  let now = 1000;
  const waits: number[] = [];
  const pauseFor = (ms: number) => {
    waits.push(ms);
    now += ms;
  };
  const bounded = budgetedGh({ gh: Object.assign(() => ({}), { rate: { remaining: 4000, resource: "core" } }), budget: 3, gapMs: 250, clock: () => now, pause: pauseFor });
  bounded(["a"]);
  bounded(["b"]);
  now += 400;
  bounded(["c"]);
  assert.deepEqual(waits, [250], "the second call waited the whole gap; the third came 400 ms after the second and waited for nothing; the first had nothing before it");
  assert.throws(() => bounded(["d"]), /--calls 3 is spent/);
  assert.deepEqual(waits, [250], "a refused call does not pace");
});

test("FLOOR (#3644): the call after a reply that left X-Ratelimit-Remaining under the floor is refused BEFORE it is made, and says it was the floor and not the budget", () => {
  const underlying = meteredFake({ start: 12 });
  const bounded = budgetedGh({ gh: underlying, budget: 100, floor: 10 });
  bounded(["a"]);
  bounded(["b"]);
  bounded(["c"]);
  assert.equal(underlying.rate?.remaining, 9);
  assert.throws(() => bounded(["d"]), { code: "GH_CALLS_SPENT", reason: "floor", message: /X-Ratelimit-Remaining is 9, under the floor of 10/ });
  assert.equal(underlying.made, 3, "the fourth call never reached gh");
  assert.deepEqual(bounded.stopped, { reason: "floor", message: "X-Ratelimit-Remaining is 9, under the floor of 10" });
  const roomy = budgetedGh({ gh: meteredFake({ start: 1000 }), budget: 2, floor: 10 });
  roomy(["a"]);
  roomy(["b"]);
  assert.throws(() => roomy(["c"]), { reason: "budget" });
  assert.equal(roomy.stopped?.reason, "budget", "POSITIVE CONTROL: with the pool full, it is the budget that stops it, and the floor is not reported");
});

test("FLOOR (#3644): at the floor the listings are an ERROR that says so, and a pull request's reading stops and names its rows unread, never a smaller complete week", () => {
  const window = { from: at("2026-09-28T00:00:00Z"), to: at("2026-10-05T00:00:00Z") };
  const empty = budgetedGh({ gh: Object.assign(() => [], { rate: { remaining: 3, resource: "core" } }), budget: 50, floor: 10 });
  assert.throws(() => readListings({ repos: ["a11ign/a11ign"], rowRepo: "a11ign/a11ign", window, gh: empty, budget: 50 }), /stopped at the floor: X-Ratelimit-Remaining is 3, under the floor of 10 to list the merged pull requests \(0 made\).*wait for the pool to refill/);
  const pulls = ["2026-09-29T11:00:00Z", "2026-09-29T12:00:00Z"].map((mergedAt, index) => ({ repo: "a11ign/a11ign", number: 20 + index, createdAt: "2026-09-29T09:00:00Z", mergedAt, body: `Closes a11ign/a11ign#${2 + index}` }));
  const reads = listingGh();
  const falling = Object.assign((arguments_: string[]) => { const reply = reads(arguments_); falling.rate = { remaining: 12 - reads.seen.length, resource: "core" }; return reply; }, { rate: null as RatePool | null });
  const gh = budgetedGh({ gh: falling, budget: 100, floor: 10 });
  const { unreadRows } = githubEventsOfMerged({ pulls, rowRepo: "a11ign/a11ign", held: [], gh });
  assert.equal(gh.calls, 3, "the reply that left 10 (AT the floor) is allowed its next call; the one that left 9 (under it) is not");
  assert.equal(gh.stopped?.reason, "floor");
  assert.deepEqual(unreadRows, [2, 3], "the pull request it was reading, and the one after it, are unread: their weeks are PARTIAL");
});

test("POOL (#3644): a reply from any pool but core is refused, so a search that slipped in is loud and not a quiet 30-a-minute wall", () => {
  const bounded = budgetedGh({ gh: meteredFake({ start: 1000, resource: "search" }), budget: 5 });
  assert.throws(() => bounded(["-X", "GET", "search/issues"]), /came from the "search" pool, not "core".*30 calls a minute/);
  assert.equal(budgetedGh({ gh: meteredFake({ start: 1000 }), budget: 5 })(["x"]) !== undefined, true, "a core reply passes");
});

test("POOL (#3644): a reply that names NO pool is refused too: a pool that is not named cannot be known not to be the search API", () => {
  assert.throws(() => unnamedPool({ remaining: 4000, resource: null })(["x"]), /no named pool \(X-Ratelimit-Resource is absent\), not "core"/, "the remaining header came back and the resource header did not");
  assert.throws(() => unnamedPool(null)(["x"]), /no named pool/, "no rate-limit header at all");
  assert.throws(() => budgetedGh({ gh: () => ({}), budget: 5 })(["x"]), /no named pool/, "a gh that reports no rate at all");
  for (const head of ["x-ratelimit-remaining: 4000\n", ""]) {
    const { rate } = splitHttp(`HTTP/2.0 200 OK\n${head}\n{}`);
    assert.throws(() => unnamedPool(rate)(["x"]), /no named pool/, `what splitHttp makes of a reply with ${head ? "no resource header" : "no rate headers"} is refused`);
  }
  assert.equal(unnamedPool({ remaining: 4000, resource: "core" })(["x"]) !== undefined, true, "POSITIVE CONTROL: the same wrapper passes a reply that names core");
});

test("RATE HEADERS (#3644): `gh api -i` is split into its rate limit and its body; an absent header is NO reading, never a reading of zero", () => {
  const text = "HTTP/2.0 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nX-Ratelimit-Limit: 5000\r\nX-Ratelimit-Remaining: 1749\r\nX-Ratelimit-Resource: core\r\n\r\n[{\"a\":1}]";
  assert.deepEqual(splitHttp(text), { rate: { remaining: 1749, resource: "core" }, body: '[{"a":1}]' });
  assert.deepEqual(splitHttp("HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n{}"), { rate: null, body: "{}" });
  assert.deepEqual(splitHttp("HTTP/2.0 200 OK\nx-ratelimit-remaining: 0\nx-ratelimit-resource: search\n\n{\"x\":\"a\\n\\nb\"}").rate, { remaining: 0, resource: "search" }, "lower case, bare newlines, and a zero that is a zero");
});

test("BUDGET LINE (#3644): what a run may spend, on which pool, how paced and where it stops is one line, said before any call; and the footer names a stop", () => {
  const line = budgetLine({ budget: 1500, floor: 500, gapMs: 250 });
  assert.match(line, /^GitHub budget: at most 1500 gh api calls, all on the REST "core" pool \(X-Ratelimit-Resource.*never called\), at least 250 ms apart \(375 s if all are spent\).*falls under 500$/);
  const github = { calls: 12, read: 30, added: 4, remaining: { first: 1749, last: 1737 }, stopped: null };
  assert.equal(githubSummary({ github, budget: 1500, unread: 0 }), "GitHub: 12 REST calls (gh api, pool core, budget 1500); X-Ratelimit-Remaining 1749 at the first reply, 1737 at the last; 30 events read, 4 new to the store; rows whose GitHub events are not yet read: 0");
  const stopped = githubSummary({ github: { ...github, remaining: {}, stopped: { reason: "floor", message: "X-Ratelimit-Remaining is 9, under the floor of 10" } }, budget: 1500, unread: 7 });
  assert.match(stopped, /rows whose GitHub events are not yet read: 7; STOPPED AT THE FLOOR: X-Ratelimit-Remaining is 9, under the floor of 10$/);
  assert.match(stopped, /X-Ratelimit-Remaining unread at the first reply, unread at the last/);
});

const listsNull = () => [mergedItem(1), null];

test("a `null` node among the merged pull requests fails the reading, and never prints a smaller week", () => {
  const window = { from: at("2026-09-28T00:00:00Z"), to: at("2026-10-05T00:00:00Z") };
  assert.throws(() => listMergedPulls({ repo: "a11ign/a11ign", window, gh: listsNull }), /position 1 of the closed pull requests of a11ign\/a11ign holds no object/);
});
