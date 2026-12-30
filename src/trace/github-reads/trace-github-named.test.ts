import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { present } from "../../lib/present.ts";
import { isShaped } from "../../lib/shaped.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { aggregate } from "../aggregate/report.ts";
import { type TraceEvent } from "../store.ts";
import { budgetedGh, githubEventsOfNamed, githubSummary, meteredGhApi } from "../trace.ts";
import { at, linesPrintedBy } from "../trace-fixture.ts";
import { readValidators, saveValidators } from "./conditional-github-reads.ts";
import type { Validators } from "./conditional-github-reads.types.ts";
import type { IssueReply } from "./github-events.types.ts";
import type { FakePages, NamedGhOptions, NamedReadOptions } from "./trace-github-named.types.ts";

/**
 * The store held a GitHub record only for the rows that a merged pull request closed, so a wake naming any other subject was unexplained for want of one.
 */
const NAMED_WEEK = at("2026-09-28T00:00:00Z");

const NAMED_ROW_REPO = "a11ign/a11ign";

const namedWake = (id: string, when: string, key: string): TraceEvent => ({ id, kind: "wake", source: "wake-ledger", at: at(when), session: key.split("/", 1)[0], row: null, pr: null, repo: null, cause: "x", causeKey: key, wakeId: id });

/**
 * A repeat: the same key delivered twice, at 11:00 and 11:30 of the 29th unless the times are given.
 * @param key the cause key both deliveries carry
 * @param first when the first delivery happened
 * @param second when the second delivery happened
 */
const repeated = (key: string, first = "2026-09-29T11:00:00Z", second = "2026-09-29T11:30:00Z") => [namedWake(`wake:${key}:1`, first, key), namedWake(`wake:${key}:2`, second, key)];

/**
 * A `gh` that answers an issue or pull request (created 10:00 on the 29th) and a timeline per subject; a path containing a fragment of `broken` answers with an HTTP error.
 * @param options the timelines to serve and the path fragments to refuse
 * @param options.timelines the timeline events by path, without the `/timeline` suffix
 * @param options.broken the path fragments that answer with an HTTP error
 */
function namedGh({ timelines = {}, broken = [] }: NamedGhOptions = {}) {
  const seen: string[] = [];
  const gh = (arguments_: string[]) => {
    seen.push(arguments_[0]);
    const path = arguments_[0].split("?", 1)[0];
    if (broken.some((fragment) => path.includes(fragment))) throw new Error(`HTTP 404 ${path}`);
    if (path.endsWith("/timeline")) return timelines[path.replace(/^repos\//, "").replace("/timeline", "")] ?? [];
    return { created_at: "2026-09-29T10:00:00Z", user: { login: "someone" } };
  };
  return Object.assign(gh, { seen, rate: { remaining: 4000, resource: "core" } });
}

/**
 * A validator that a held copy of a path carries, as stale: it is the copy the reader must not send.
 * @param etag the validator's etag
 */
const stale = (etag: string) => ({ etag, value: ["stale"], used: 1 });

/**
 * Orders two values by their text, the order the default sort gives.
 * @param left the first value
 * @param right the second value
 */
const compareAsText = (left: unknown, right: unknown) => {
  const [leftText, rightText] = [String(left), String(right)];
  if (leftText === rightText) return 0;
  return leftText < rightText ? -1 : 1;
};

const blockedAt = () => ({ event: "labeled", id: 1, created_at: "2026-09-29T11:10:00Z", actor: { login: "someone" }, label: { name: "blocked" } });

const readNamed = ({ held, gh, since = NAMED_WEEK }: NamedReadOptions) => githubEventsOfNamed({ held, since, rowRepo: NAMED_ROW_REPO, gh });

/**
 * The re-delivered class's repeats of the week of the 28th, as [after a change, unchanged, unexplained].
 * @param events the wake and event records to aggregate
 */
function splitOf(events: TraceEvent[]) {
  const week = aggregate({ events, pulls: [], rowRepo: NAMED_ROW_REPO, now: at("2026-10-06T00:00:00Z"), since: NAMED_WEEK, held: { from: NAMED_WEEK, basis: "test fixture" } }).weeks.find((one) => one.start === NAMED_WEEK);
  assert.ok(week, "the week of the 28th is in the aggregate");
  const entry = week.repeats.classes.find((item) => item.id === "redelivered");
  assert.ok(entry?.split, "the re-delivered class is in the week");
  const { afterChange, unchanged, unexplained } = entry.split;
  return [afterChange.count, unchanged.count, unexplained.count];
}

const NAMING_WAKES = [...repeated("worker-12/ready-row-unclaimed/row-12"), ...repeated("worker-13/pr-review-blocked/pr-agent-org#5"), ...repeated("worker-14/ready-row-unclaimed/row-14"), ...repeated("ceo/org-health/some-signal")];

test("NAMED (#3688): a wake naming a row no merged pull request closed, or a keyed repository's pull request, has its record read, so its repeat is `after a change` or `unchanged`; a key naming no subject stays `unexplained` and costs nothing", () => {
  assert.deepEqual(splitOf(NAMING_WAKES), [0, 0, 4], "BEFORE: with no record of any of them, every repeat is unexplained");
  const gh = budgetedGh({ gh: namedGh({ timelines: { "a11ign/a11ign/issues/12": [blockedAt()] } }), budget: 100 });
  const { events, unread, failed } = readNamed({ held: NAMING_WAKES, gh });
  assert.deepEqual([unread, failed], [[], []]);
  assert.deepEqual(events.filter((event) => event.kind === "opened").map((event) => [event.pr, event.repo]), [[5, "agent-org"]], "the pull request of a keyed repository carries its short name, as the merged reading's do");
  assert.equal(gh.calls, 6, "three subjects, an issue or pull request and a timeline each; `org-health` names none and read nothing");
  assert.deepEqual(splitOf([...NAMING_WAKES, ...events]), [1, 2, 1], "row 12 changed (a wait label at 11:10, between the deliveries), row 14 and pull request 5 did not, and `org-health` still names nothing");
});

test("NAMED (#3688): the budget stops the extra reading as it stops the merged-row one, the OLDEST naming first, and what it did not reach is named and stays unexplained", () => {
  const wakes = [...repeated("worker-12/ready-row-unclaimed/row-12", "2026-09-29T10:00:00Z", "2026-09-29T11:30:00Z"), ...repeated("worker-13/ready-row-unclaimed/row-13", "2026-09-29T08:00:00Z", "2026-09-29T11:20:00Z"),
    ...repeated("worker-14/ready-row-unclaimed/row-14", "2026-09-29T09:00:00Z", "2026-09-29T11:40:00Z")];
  const gh = budgetedGh({ gh: namedGh(), budget: 3 });
  const { events, unread } = readNamed({ held: wakes, gh });
  assert.equal(gh.calls, 3, "exactly the budget: the fourth call was refused before it was made");
  assert.deepEqual(unread, ["row 14", "row 12"], "row 13 was named first (08:00) and read whole; row 14 (09:00) stopped at its timeline and stored nothing; row 12 was never tried");
  assert.deepEqual([...new Set(events.map((event) => event.row))], [13], "what finished is kept, and only that");
  assert.deepEqual(splitOf([...wakes, ...events]), [0, 1, 2], "row 13's repeat is read, the two the budget did not reach are not");
  const spent = budgetedGh({ gh: namedGh(), budget: 0 });
  assert.deepEqual(readNamed({ held: wakes, gh: spent }).unread, ["row 13", "row 14", "row 12"], "with no budget nothing is read and all three are named");
});

test("NAMED (#3688): a wake before the window names nothing to read", () => {
  const old = repeated("worker-99/ready-row-unclaimed/row-99", "2026-09-20T11:00:00Z", "2026-09-20T11:30:00Z");
  const oldGh = budgetedGh({ gh: namedGh(), budget: 10 });
  assert.equal(readNamed({ held: old, gh: oldGh }).events.length, 0, "a wake of the week before is not this window's");
  const windowGh = budgetedGh({ gh: namedGh(), budget: 10 });
  assert.equal(readNamed({ held: old, since: at("2026-09-14T00:00:00Z"), gh: windowGh }).events.length > 0, true, "POSITIVE CONTROL: the same wake is read when the window reaches it");
});

test("NAMED (#3688): what the store holds as SETTLED costs no call, and an OPEN subject is read again", () => {
  const settled: TraceEvent[] = [{ kind: "closed", source: "github", row: 12, pr: null, repo: null } as TraceEvent, { kind: "merged", source: "github", row: null, pr: 5, repo: "agent-org" } as TraceEvent, { kind: "closed", source: "github", row: null, pr: 6, repo: "agent-org" } as TraceEvent];
  const gh = budgetedGh({ gh: namedGh(), budget: 100 });
  const { events } = readNamed({ held: [...NAMING_WAKES, ...repeated("worker-15/pr-review-blocked/pr-agent-org#6"), ...settled], gh });
  assert.equal(gh.calls, 2, "row 12 (closed), atomaut pull request 5 (merged) and atomaut pull request 6 (closed) are settled and cost nothing; row 14 is open, so its record is read");
  assert.deepEqual([...new Set(events.map((event) => event.row))], [14]);
  const sameNumber = readNamed({ held: [...NAMING_WAKES, { kind: "merged", source: "github", row: null, pr: 5, repo: null } as TraceEvent], gh: budgetedGh({ gh: namedGh(), budget: 100 }) });
  assert.ok(sameNumber.events.some((event) => event.pr === 5), "POSITIVE CONTROL: a merged pull request 5 of the PRIMARY repository does not settle agent-org's pull request 5");
});

test("NAMED (#3688): a subject GitHub refuses is named with the reason and the next is still read, a key naming several rows reads each, and a subject named twice is read once", () => {
  const wakes = [...NAMING_WAKES, ...repeated("ceo/row-call-count-signal/12,14")];
  const underlying = namedGh({ broken: ["issues/12"] });
  const { events, failed, unread } = readNamed({ held: wakes, gh: budgetedGh({ gh: underlying, budget: 100 }) });
  assert.deepEqual(failed, [{ subject: "row 12", message: "HTTP 404 repos/a11ign/a11ign/issues/12" }], "named, with GitHub's own words, and not swallowed");
  assert.deepEqual([...new Set(events.map((event) => event.row ?? `pr ${event.pr}`))].toSorted(compareAsText), [14, "pr 5"], "the subjects after the refused one were read");
  assert.deepEqual(unread, [], "a refusal that is not the budget is not the budget's stop");
  assert.equal(underlying.seen.filter((path) => /issues\/14$/.test(path)).length, 1, "row 14 is named by two keys and read once");
});

/**
 * A GitHub that answers `pages` (path before the `?` -> `{ etag, body }`) and a 304 to a request carrying the ETag it holds; `asked` is every argument list that reached it.
 * Only a row's own record and a head's check-runs hold their ETag: the timeline and a list were measured not to, so only those are sent one.
 */
function fakeGithub(pages: FakePages) {
  const asked: string[][] = [];
  const run = (arguments_: string[]) => {
    asked.push(arguments_);
    const sent = arguments_[0] === "-H" ? arguments_[1].replace("If-None-Match: ", "") : null;
    const path = present(arguments_.find((argument) => argument.startsWith("repos/")), "the path asked");
    const page = pages[path.split("?", 1)[0]];
    if (!page) throw Object.assign(new Error("Command failed: gh api\ngh: Not Found (HTTP 404)"), { status: 1, stdout: "HTTP/2.0 404 Not Found\n\n", stderr: "gh: Not Found (HTTP 404)\n" });
    const rate = "X-Ratelimit-Remaining: 4000\nX-Ratelimit-Resource: core";
    return sent === page.etag ? `HTTP/2.0 304 Not Modified\n${rate}\n\n` : `HTTP/2.0 200 OK\nEtag: ${page.etag}\n${rate}\n\n${JSON.stringify(page.body)}`;
  };
  return { run, asked };
}

const ROW_12 = "repos/a11ign/a11ign/issues/12";

/** The login `reply` names as its user's. */
const loginOf = (reply: unknown) => present(isShaped<IssueReply>(reply) ? reply.user : null, "the reply's user").login;

const rowPages = (etag = 'W/"a"', timeline: unknown[] = []) => ({ [ROW_12]: { etag, body: { created_at: "2026-09-29T10:00:00Z", user: { login: "someone" } } }, [`${ROW_12}/timeline`]: { etag: 'W/"t"', body: timeline } });

test("VALIDATED (#4097): a row's own record is asked with the ETag it was given, a 304 reads nothing again, and a changed reply replaces what was kept", () => {
  const github = fakeGithub(rowPages());
  const held: Validators = new Map();
  const first = meteredGhApi({ held, now: 1, run: github.run });
  assert.equal(loginOf(first([ROW_12])), "someone");
  assert.deepEqual(github.asked[0], ["-i", ROW_12], "NEGATIVE CONTROL: with nothing held the request carries no validator");
  const second = meteredGhApi({ held, now: 2, run: github.run });
  assert.equal(loginOf(second([ROW_12])), "someone", "the 304 is answered from the body kept with the ETag");
  assert.deepEqual(github.asked[1], ["-H", 'If-None-Match: W/"a"', "-i", ROW_12], "the validator is sent, and `-H` comes first so the gh ledger's first two words (`api -H`) count it apart");
  assert.equal(second.validators.unchanged(ROW_12), true);
  assert.deepEqual(second.rate, { remaining: 4000, resource: "core" }, "a 304 still reports the pool, which the floor and the pool check read");
  const third = meteredGhApi({ held, now: 3, run: fakeGithub(rowPages('W/"b"')).run });
  assert.equal(loginOf(third([ROW_12])), "someone");
  assert.equal(third.validators.unchanged(ROW_12), false, "POSITIVE CONTROL: a changed record is a 200, read whole");
  assert.equal(held.get(ROW_12)?.etag, 'W/"b"', "and the new ETag replaces the old");
});

test("VALIDATED (#4097): a timeline and a list are never sent a validator, even when one is held for the path", () => {
  const github = fakeGithub({ ...rowPages(), "repos/a11ign/a11ign/pulls": { etag: 'W/"l"', body: [] } });
  const timeline = `${ROW_12}/timeline?per_page=100&page=1`;
  const held: Validators = new Map([[timeline, stale('W/"t"')], ["repos/a11ign/a11ign/pulls", stale('W/"l"')], [ROW_12, stale('W/"a"')]]);
  const reader = meteredGhApi({ held, now: 2, run: github.run });
  assert.deepEqual(reader([timeline]), [], "the timeline came whole, not the stale copy");
  assert.deepEqual(reader(["-X", "GET", "repos/a11ign/a11ign/pulls", "-f", "state=closed"]), [], "so did the list");
  assert.equal(loginOf(reader([ROW_12, "-f", "per_page=1"])), "someone", "a record's path WITH parameters came whole too");
  assert.equal(github.asked.every((arguments_) => arguments_[0] === "-i"), true, "none of the three carried If-None-Match, though a validator was held for each path: a validator is keyed by path alone, so a request with parameters is not the one it was kept for");
  assert.equal(reader.validators.unchanged(timeline), false);
});

test("VALIDATED (#4097): a missing or corrupt store of validators asks for everything, and says so when it was there", () => {
  const directory = temporaryDirectory("validators-");
  assert.deepEqual(readValidators(directory), new Map(), "no file: no validators");
  writeFileSync(join(directory, ".validators.json"), "{not json");
  const said = linesPrintedBy("error", () => assert.deepEqual(readValidators(directory), new Map()));
  assert.match(said.join(""), /unreadable/, "a corrupt store is named, not swallowed");
  const github = fakeGithub(rowPages());
  meteredGhApi({ held: readValidators(directory), run: github.run })([ROW_12]);
  assert.deepEqual(github.asked[0], ["-i", ROW_12], "it fell back to an unconditional request, never to a skipped read");
  const held: Validators = new Map();
  meteredGhApi({ held, now: 1, run: github.run })([ROW_12]);
  saveValidators({ out: directory, held, now: 1 });
  assert.equal(readValidators(directory).get(ROW_12)?.etag, 'W/"a"', "POSITIVE CONTROL: a store that was written is read back");
});

/**
 * Rows 12 and 14 and agent-org's pull request 5, the three subjects `NAMING_WAKES` name, behind a fake GitHub.
 * @param etag the ETag of row 12's record
 * @param timeline the timeline events of row 12
 */
const namedPages = (etag = 'W/"a"', timeline: unknown[] = []) => ({ ...rowPages(etag, timeline),
  "repos/a11ign/a11ign/issues/14": { etag: 'W/"14"', body: { created_at: "2026-09-29T10:00:00Z", user: { login: "someone" } } }, "repos/a11ign/a11ign/issues/14/timeline": { etag: 'W/"t"', body: [] },
  "repos/a11ign/agent-org/pulls/5": { etag: 'W/"5"', body: { created_at: "2026-09-29T10:00:00Z", user: { login: "someone" } } }, "repos/a11ign/agent-org/issues/5/timeline": { etag: 'W/"t"', body: [] } });

test("SKIPPED (#4097): a row whose record answers 304 and whose first reading the store holds costs one call, a changed row is read whole, and a pull request is read whole either way", () => {
  const held: Validators = new Map();
  const readWith = ({ pages, filedRows = [12, 14] }: { pages: ReturnType<typeof namedPages>; filedRows?: number[]; }) => {
    const github = fakeGithub(pages);
    const gh = meteredGhApi({ held, now: 2, run: github.run });
    const bounded = budgetedGh({ gh, budget: 100 });
    const filed = filedRows.map((row) => ({ kind: "filed", source: "github", row, pr: null, repo: null }) as TraceEvent);
    return { github, bounded, ...githubEventsOfNamed({ held: [...NAMING_WAKES, ...filed], since: NAMED_WEEK, rowRepo: NAMED_ROW_REPO, gh: bounded, validators: gh.validators }) };
  };
  const cold = readWith({ pages: namedPages(), filedRows: [] });
  assert.equal(cold.bounded.calls, 6, "COLD: nothing held, so each of the three subjects costs its record and its timeline");
  const warm = readWith({ pages: namedPages() });
  assert.equal(warm.bounded.calls, 4, "WARM: rows 12 and 14 answered 304 and were skipped (one call each); the pull request cost its record and its timeline");
  assert.deepEqual(warm.events.filter((event) => event.row !== null), [], "and a skipped row adds nothing");
  const unfiled = readWith({ pages: namedPages(), filedRows: [14] });
  assert.equal(unfiled.bounded.calls, 5, "NEGATIVE CONTROL: a 304 for a row whose first reading the store does not hold is read whole (12: two calls)");
  const moved = readWith({ pages: namedPages('W/"b"', [blockedAt()]) });
  assert.equal(moved.bounded.calls, 5, "a row whose record moved is read whole (12: two calls) and only that one; 14 is still one call, and the pull request two");
  assert.deepEqual(moved.events.filter((event) => event.kind === "labeled").map((event) => event.row), [12], "the event the timeline gained arrives");
});

test("SKIPPED (#4097): a row whose reading the budget cut off forgets its validator, so the next run asks for it whole", () => {
  const held: Validators = new Map();
  const full = fakeGithub(namedPages());
  const warm = meteredGhApi({ held, now: 1, run: full.run });
  warm([ROW_12]);
  assert.ok(held.get(ROW_12), "the record of row 12 was read, and its validator kept");
  const github = fakeGithub(namedPages('W/"b"', [blockedAt()]));
  const gh = meteredGhApi({ held, now: 2, run: github.run });
  const bounded = budgetedGh({ gh, budget: 1 });
  const { unread } = githubEventsOfNamed({ held: [...NAMING_WAKES, { kind: "filed", source: "github", row: 12, pr: null, repo: null } as TraceEvent], since: NAMED_WEEK, rowRepo: NAMED_ROW_REPO, gh: bounded, validators: gh.validators });
  assert.ok(unread.includes("row 12"), "the budget stopped it between the record and the timeline");
  assert.equal(held.get(ROW_12), undefined, "so no validator is kept for a row whose new events were not read");
});

test("SKIPPED (#4097): a pull request whose reading the budget cut off forgets the validator of ITS record (pulls/N), and no other subject's", () => {
  const held: Validators = new Map();
  const PULL_5 = "repos/a11ign/agent-org/pulls/5";
  const pullWakes = repeated("worker-13/pr-review-blocked/pr-agent-org#5");
  const filed = [12, 14].map((row) => ({ kind: "filed", source: "github", row, pr: null, repo: null }) as TraceEvent);
  const read = ({ pages, budget }: { pages: ReturnType<typeof namedPages>; budget: number; }) => {
    const gh = meteredGhApi({ held, now: 1, run: fakeGithub(pages).run });
    const bounded = budgetedGh({ gh, budget });
    return githubEventsOfNamed({ held: [...NAMING_WAKES, ...filed], since: NAMED_WEEK, rowRepo: NAMED_ROW_REPO, gh: bounded, validators: gh.validators });
  };
  read({ pages: namedPages(), budget: 100 });
  assert.ok(held.get(PULL_5), "POSITIVE CONTROL: a whole reading keeps the pull request's validator");
  const gh = meteredGhApi({ held, now: 2, run: fakeGithub({ ...namedPages(), [PULL_5]: { etag: 'W/"5b"', body: { created_at: "2026-09-29T10:00:00Z", user: { login: "someone" } } } }).run });
  const { unread } = githubEventsOfNamed({ held: [...pullWakes, ...filed], since: NAMED_WEEK, rowRepo: NAMED_ROW_REPO, gh: budgetedGh({ gh, budget: 1 }), validators: gh.validators });
  assert.deepEqual(unread, ["agent-org#5"], "the budget stopped it between the record and the timeline");
  assert.equal(held.get(PULL_5), undefined, "so the validator of the record it used is dropped, not the issue key it never used");
  assert.ok(held.get(ROW_12), "NEGATIVE CONTROL: a subject this run did not touch keeps its validator");
});

test("NAMED (#3688): the footer says how many subjects the wakes name that were not read, and which could not be", () => {
  const github = { calls: 12, read: 30, added: 4, remaining: { first: 1749, last: 1737 }, stopped: null };
  assert.equal(githubSummary({ github, budget: 1500, unread: 0 }), "GitHub: 12 REST calls (gh api, pool core, budget 1500); X-Ratelimit-Remaining 1749 at the first reply, 1737 at the last; 30 events read, 4 new to the store; rows whose GitHub events are not yet read: 0", "a run that did not read them says nothing of them");
  assert.match(githubSummary({ github: { ...github, named: { unread: 3, failed: [{ subject: "row 12", message: "HTTP 404" }] } }, budget: 1500, unread: 0 }), /rows whose GitHub events are not yet read: 0; subjects the wakes name, not yet read: 3; could not read row 12: HTTP 404$/);
});

/**
 * This file names `search/issues` in order to look for it, so the scan reads the sources only and never a test.
 */
const TRACE_DIR = fileURLToPath(new URL("../", import.meta.url));

const isSearchApiCall = (text: string) => /search\/issues/.test(text);

test("NO SEARCH (#3644): no source of src/trace/ reads the search API; the scan finds one where there is one", () => {
  const sources = readdirSync(TRACE_DIR, { recursive: true, encoding: "utf8" }).filter((name) => /\.ts$/.test(name) && !/\.test\./.test(name));
  assert.ok(sources.includes("trace.ts"), "the scan reads the file the row is about");
  assert.ok(sources.includes(join("github-reads", "github-events.ts")), "and the folders beside it");
  assert.deepEqual(sources.filter((name) => isSearchApiCall(readFileSync(join(TRACE_DIR, name), "utf8"))), []);
  assert.equal(isSearchApiCall('ghApi(["-X", "GET", "search/issues", "-f", "q=repo:a/b is:pr"])'), true, "POSITIVE CONTROL: the marker notices the call it is looking for, so the empty list above is the sources and not a scan that finds nothing");
});
