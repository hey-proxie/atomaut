/** HEY-690: the line for an organisation's jobs, and every way a partial reading of it is unknown */
import assert from "node:assert/strict";
import { test } from "node:test";

import { testEach } from "../../../src/lib/test-each.ts";
import type { Answers } from "./job-line.test.types.ts";
import { MAX_RUNS, readJobLine } from "./job-line.ts";

const SINCE = "2027-01-01T15:27:00Z";

const repository = (name: string, open: number) => ({ nameWithOwner: `A11ign/${name}`, pullRequests: { totalCount: open, nodes: open === 0 ? [] : [{ url: `https://github.com/A11ign/${name}/pull/1` }] } });
const listed = (nodes: unknown[], endCursor: string | null = null) => ({ repositoryOwner: { repositories: { pageInfo: { hasNextPage: endCursor !== null, endCursor }, nodes } } });
const runs = (ids: readonly string[], total = ids.length) => ({ total_count: total, workflow_runs: ids.map((id) => ({ check_suite_node_id: id })) });
const jobs = (queued: readonly (string | null)[], running = 0) => ({ queued: { pageInfo: { hasNextPage: false }, nodes: queued.map((startedAt) => ({ startedAt })) }, running: { totalCount: running } });
const cutShort = () => ({ ...jobs([SINCE]), queued: { pageInfo: { hasNextPage: true }, nodes: [{ startedAt: SINCE }] } });

const isListing = (arguments_: readonly string[]): boolean => arguments_[3].includes("repositoryOwner");

const nameOfCall = (arguments_: readonly string[]): string => {
  if (arguments_[1] !== "graphql") return arguments_[1];
  return isListing(arguments_) ? "graphql repositories" : "graphql suites";
};

/** The readers over `answers`, with each call made. */
function reading(answers: Answers) {
  const calls: string[] = [];
  const gh = async (arguments_: readonly string[]): Promise<string> => {
    calls.push(nameOfCall(arguments_));
    if (arguments_[1] !== "graphql") return JSON.stringify(listOfRuns(arguments_[1], answers));
    return JSON.stringify({ data: graphqlData(arguments_, answers), errors: answers.errors });
  };
  return { calls, read: () => readJobLine("a11ign", { run: gh, rest: gh }) };
}

/** What the stand-in answers the GraphQL call of `arguments_` with, by `answers`. */
function graphqlData(arguments_: readonly string[], answers: Answers): unknown {
  if (isListing(arguments_)) return answers.repositories ?? listed([repository("one", 2), repository("two", 0)]);
  const ids = arguments_.filter((each) => each.startsWith("ids[]=")).map((each) => each.slice("ids[]=".length));
  const suite = answers.suite ?? (() => jobs([]));
  return { nodes: ids.map((id) => suite(id)) };
}

/** What the stand-in answers the REST read of `path` with, by `answers`. */
function listOfRuns(path: string, answers: Answers): unknown {
  const url = new URL(path, "https://api.github.com/");
  const name = url.pathname.split("/", 4)[3];
  const list = answers.runs ?? (() => runs([]));
  return list(name, url.searchParams.get("status") ?? "", Number(url.searchParams.get("page") ?? 1));
}

test("HEY-690: the waiting and running jobs and the open pull requests of every repository", async () => {
  const run = reading({
    runs: (name, status) => (name === "one" ? runs(status === "queued" ? ["S1", "S2"] : ["S2", "S3"]) : runs([])),
    suite: (id) => ({ S1: jobs([SINCE]), S2: jobs([SINCE, SINCE], 3), S3: jobs([], 4) })[id],
  });
  assert.deepEqual(await run.read(), {
    running: 7, waitingSince: [Date.parse(SINCE), Date.parse(SINCE), Date.parse(SINCE)],
    openPulls: { "a11ign/one": { count: 2, urls: ["https://github.com/A11ign/one/pull/1"] }, "a11ign/two": { count: 0, urls: [] } },
  });
});

test("HEY-690: a run that holds no job adds nothing, and with no run at all no jobs are asked for", async () => {
  const line = await reading({ runs: () => runs(["OLD"]) }).read();
  assert.deepEqual([line?.running, line?.waitingSince], [0, []]);
  const idle = reading({});
  await idle.read();
  assert.equal(idle.calls.includes("graphql suites"), false);
});

test("HEY-690: eleven repositories cost 22 REST calls and one GraphQL call for the jobs", async () => {
  const run = reading({ repositories: listed(Array.from({ length: 11 }, (_, at) => repository(`r${at}`, 0))), runs: (name) => runs([`S-${name}`]) });
  await run.read();
  assert.equal(run.calls.filter((call) => call.startsWith("repos/")).length, 22);
  assert.deepEqual(run.calls.filter((call) => call.startsWith("graphql")), ["graphql repositories", "graphql suites"]);
});

test("HEY-690: every page is read: repositories, runs, and check suites by the hundred", async () => {
  let page = 0;
  const pages = [listed([repository("one", 0)], "next"), listed([repository("two", 0)])];
  const answers: Answers = {
    get repositories() { return pages[page++]; },
    runs: (name, status, at) => (name === "one" && status === "queued" ? runs(Array.from({ length: at === 1 ? 100 : 1 }, (_, n) => `S${at}-${n}`), 101) : runs([])),
    suite: () => jobs([], 1),
  };
  const run = reading(answers);
  const line = await run.read();
  assert.equal(line?.running, 101);
  assert.deepEqual(Object.keys(line?.openPulls ?? {}), ["a11ign/one", "a11ign/two"]);
  assert.equal(run.calls.filter((call) => call === "graphql suites").length, 2);
});

testEach("HEY-690: leaves the line unknown, never empty", [
  { name: "a GraphQL answer with errors", answers: { errors: [{ message: "no" }] } as Answers },
  { name: "an owner the host does not have", answers: { repositories: { repositoryOwner: null } } as Answers },
  { name: "a repository it cannot read", answers: { repositories: listed([null]) } as Answers },
  { name: "a list of runs that is none", answers: { runs: () => ({ message: "Not Found" }) } as Answers },
  { name: "more runs than are read", answers: { runs: () => runs(["S"], MAX_RUNS + 1) } as Answers },
  { name: "a run that names no check suite", answers: { runs: () => ({ total_count: 1, workflow_runs: [{}] }) } as Answers },
  { name: "a check suite it cannot read", answers: { runs: () => runs(["S"]), suite: () => null } as Answers },
  { name: "a check suite with more waiting jobs than one page", answers: { runs: () => runs(["S"]), suite: () => cutShort() } as Answers },
  { name: "a waiting job with no time", answers: { runs: () => runs(["S"]), suite: () => jobs([null]) } as Answers },
], async ({ answers }) => {
  assert.equal(await reading(answers).read(), null);
});

const refused = async (): Promise<string> => { throw new Error("HTTP 502"); };

test("HEY-690: a call that fails leaves the line unknown", async () => {
  assert.equal(await readJobLine("a11ign", { run: refused, rest: refused }), null);
});

test("HEY-690: the next page of repositories is asked after the cursor the last one ended at", async () => {
  const asked: string[] = [];
  const gh = async (arguments_: readonly string[]): Promise<string> => {
    if (arguments_[1] !== "graphql") return JSON.stringify(runs([]));
    const isFirst = !arguments_.includes("after=next");
    asked.push(isFirst ? "first" : "after next");
    return JSON.stringify({ data: listed([repository(isFirst ? "one" : "two", 0)], isFirst ? "next" : null) });
  };
  const line = await readJobLine("a11ign", { run: gh, rest: gh });
  assert.deepEqual([asked, Object.keys(line?.openPulls ?? {})], [["first", "after next"], ["a11ign/one", "a11ign/two"]]);
});

test("HEY-690: a check suite GraphQL answers as missing leaves the line unknown", async () => {
  assert.equal(await reading({ runs: () => runs(["S1"]), suite: () => null }).read(), null);
});
