// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `gh` is a stub that answers from a table and records each call: no network
import { test } from "node:test";
import assert from "node:assert/strict";
import { COMPARE_FILE_CAP, readClosedWork, readClosedWorkAsync, readOpenWorkAsync } from "./closed-work.ts";
import type { Gh } from "./index.types.ts";

const URL = "https://github.com/o/r/pull/14";
const HEAD = "b".repeat(40);
const FIRST = "a".repeat(40);
const pull = (over: Record<string, unknown> = {}) => JSON.stringify({ number: 14, state: "CLOSED", baseRefName: "main", headRefName: "admin/a11-229-x", headRefOid: HEAD, ...over });
const commit = (sha: string, subject: string) => `C ${JSON.stringify({ sha, subject })}`;
const file = (path: string) => `F ${JSON.stringify(path)}`;

test("A11-249: a closed pull request's commits and files are read from the compare of its base with its head COMMIT, never its branch", () => {
  const calls: string[][] = [];
  const found = readClosedWork(URL, github(pull(), [`T 2`, commit(FIRST, "feat(check-report): refuse unknown options"), commit(HEAD, "test: a browser.newContext() suite"), file("src/check-report.ts"), file("test/context.test.ts"), ""].join("\n"), calls));
  assert.deepEqual(found, { number: 14, url: URL, base: "main", branch: "admin/a11-229-x", head: HEAD, filesComplete: true,
    commits: [{ sha: FIRST, subject: "feat(check-report): refuse unknown options" }, { sha: HEAD, subject: "test: a browser.newContext() suite" }], files: ["src/check-report.ts", "test/context.test.ts"] });
  assert.deepEqual(calls[0], ["pr", "view", URL, "--json", "number,state,baseRefName,headRefName,headRefOid"]);
  assert.deepEqual(calls[1]!.slice(0, 3), ["api", "--paginate", `repos/o/r/compare/main...${HEAD}?per_page=100`], "the head's SHA, so a deleted branch is still read");
  assert.ok(calls.flat().every((argument) => !argument.includes("admin/a11-229-x")), "the branch's name is never asked about");
});

test("A11-249: a pull request whose compare finds no commit ahead of its base holds nothing unique, and is not null", () => {
  const found = readPull({}, "T 0\n");
  assert.deepEqual([found?.commits, found?.files], [[], []]);
});

test("A11-249: the pages of a long compare are joined, a commit or a file that two pages repeat is kept once, and a branch with a slash in its base is read", () => {
  const second = "c".repeat(40);
  const calls: string[][] = [];
  const found = readClosedWork(URL, github(pull({ baseRefName: "release/1.x" }), ["T 2", commit(FIRST, "one"), file("a.ts"), "T 2", commit(second, "two"), file("a.ts"), file("b.ts")].join("\n"), calls));
  assert.deepEqual([found?.commits.map(({ sha }) => sha), found?.files], [[FIRST, second], ["a.ts", "b.ts"]]);
  assert.equal(calls[1]![2], `repos/o/r/compare/release/1.x...${HEAD}?per_page=100`);
});

test("A11-249: a list of files that reaches GitHub's cap is read in part, and says so", () => {
  const capped = readClosedWork(URL, github(pull(), ["T 1", commit(FIRST, "one"), ...Array.from({ length: COMPARE_FILE_CAP }, (_, at) => file(`f${at}.ts`))].join("\n")));
  const under = readClosedWork(URL, github(pull(), ["T 1", commit(FIRST, "one"), ...Array.from({ length: COMPARE_FILE_CAP - 1 }, (_, at) => file(`f${at}.ts`))].join("\n")));
  assert.deepEqual([capped?.files.length, capped?.filesComplete, under?.filesComplete], [COMPARE_FILE_CAP, false, true]);
});

test("A11-249: a commit message or a path with a tab, a quote or a colon is read whole, as each line is JSON", () => {
  const found = readClosedWork(URL, github(pull(), ["T 1", commit(FIRST, 'fix: "quote"\tand: colon'), file("dir with space/a\tb.ts")].join("\n")));
  assert.deepEqual([found?.commits[0]?.subject, found?.files], ['fix: "quote"\tand: colon', ["dir with space/a\tb.ts"]]);
});

test("A11-249: a pull request that is open or merged is null, since its work is not final or is on its base", () => {
  for (const state of ["OPEN", "MERGED"]) assert.equal(readPull({ state }, "T 0\n"), null, state);
});

test("A11-249: a read that cannot be made is null, never an empty list: a refused gh, an answer that does not parse, a missing field, an address that is no pull request and a compare shorter than its own total", () => {
  assert.equal(readClosedWork(URL, refusingGh), null, "a refused gh");
  assert.equal(readClosedWork(URL, github("not json", "T 0")), null, "an answer that does not parse");
  assert.equal(readPull({ headRefOid: null }, "T 0"), null, "no head");
  assert.equal(readPull({ baseRefName: "" }, "T 0"), null, "no base");
  assert.equal(readPull({ number: 15 }, "T 0"), null, "another pull request's answer");
  const notAPull = readClosedWork("https://github.com/o/r/issues/14", github(pull(), "T 0"));
  assert.equal(notAPull, null, "an address that is no pull request");
  const shortPage = ["T 3", commit(FIRST, "one")].join("\n");
  assert.equal(readPull({}, shortPage), null, "a page of commits the host did not give");
  assert.equal(readPull({}, "T many"), null, "a total that is no number");
  assert.equal(readPull({}, "X what"), null, "a line of no kind");
  assert.equal(readPull({}, ""), null, "no total at all");
});

/** A `gh` that refuses every call, as one that is HTTP 404 does. */
const refusingGh: Gh = () => { throw new Error("HTTP 404"); };

/**
 * The read of the closed pull request at {@link URL}, its view made from `over` and its compare answered with `compare`.
 * @param over the fields of the pull request that differ from the default
 * @param compare the answer to the compare read
 */
const readPull = (over: Record<string, unknown>, compare: string) => readClosedWork(URL, github(pull(over), compare));

/**
 * The same `gh` as {@link github}, answering a promise, as the code host's runner does.
 * @param view the answer to the pull request read
 * @param compare the answer to the compare read
 * @param calls the list each call is recorded in
 */
const githubAsync = (view: string, compare: string, calls: string[][] = []) => async (arguments_: string[]) => github(view, compare, calls)(arguments_);

/**
 * A `gh` that answers the pull request read with `view` and the compare with `compare`, and records each call.
 * @param view the answer to the pull request read
 * @param compare the answer to the compare read
 * @param calls the list each call is recorded in
 */
function github(view: string, compare: string, calls: string[][] = []): Gh {
  return (arguments_) => {
    calls.push(arguments_);
    if (arguments_[0] === "pr") return view;
    if (arguments_[0] === "api") return compare;
    throw new Error(`unexpected gh ${arguments_.join(" ")}`);
  };
}

test("A11-477: an OPEN pull request's work is read the way a closed one's is: the pull request, then the compare of its base with its head commit", async () => {
  const calls: string[][] = [];
  const found = await readOpenWorkAsync(URL, githubAsync(pull({ state: "OPEN" }), [`T 1`, commit(HEAD, "feat: carry me"), file("src/a.ts"), ""].join("\n"), calls));
  assert.deepEqual(found, { number: 14, url: URL, base: "main", branch: "admin/a11-229-x", head: HEAD, filesComplete: true, commits: [{ sha: HEAD, subject: "feat: carry me" }], files: ["src/a.ts"] });
  assert.deepEqual(calls[0], ["pr", "view", URL, "--json", "number,state,baseRefName,headRefName,headRefOid"]);
  assert.deepEqual(calls[1]!.slice(0, 3), ["api", "--paginate", `repos/o/r/compare/main...${HEAD}?per_page=100`]);
});

test("A11-477: readOpenWorkAsync is null for a closed or merged pull request and for a compare shorter than its own total, and readClosedWorkAsync is still null for an open one", async () => {
  const compare = [`T 1`, commit(HEAD, "x"), file("a"), ""].join("\n");
  const shortCompare = [`T 3`, commit(HEAD, "x"), ""].join("\n");
  const open = pull({ state: "OPEN" });
  const merged = pull({ state: "MERGED" });
  const closed = pull();
  assert.equal(await readOpenWorkAsync(URL, githubAsync(closed, compare)), null, "a closed pull request is readClosedWork's");
  assert.equal(await readOpenWorkAsync(URL, githubAsync(merged, compare)), null);
  assert.equal(await readOpenWorkAsync(URL, githubAsync(open, shortCompare)), null, "a part of the commits is no reading");
  assert.equal(await readClosedWorkAsync(URL, githubAsync(open, compare)), null);
  assert.notEqual(await readClosedWorkAsync(URL, githubAsync(closed, compare)), null);
});
