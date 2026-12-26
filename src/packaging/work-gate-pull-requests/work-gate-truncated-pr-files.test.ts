// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- imports `work-gate.ts`, whose default reader spawns `gh`; the list is read through an injected `run` and the pages of files from the fake code host's world (A11-160, step 6), so nothing is spawned (#3365)
/** `gh pr list --json files` returns only a PR's first 100 files and never says so, so the paged reads are the only complete list. */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readPrs, withPagedFiles } from "../../work-gate/reads/read-memo-and-exit.ts";
import { comparablePrFiles } from "../../work-gate/vocabulary.ts";
import { partitionUnclaimed } from "../../work-gate/causes/rows-claims.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { NumberedPr } from "./work-gate-truncated-pr-files.types.ts";

/** Under a top-level directory that both this repository and a11ign track, or `declaredRegionFiles` reads the Region as declaring nothing. */
const REGION_FILE = "docs/messaging.md";
const LISTED = 100;
const REPORTED = 146;
const VERSION_PR = 3353;
const HEAD = "a".repeat(40);

const row = (file: string) =>
  ({ number: 3357, body: `## Region\n\n- \`${file}\`\n\n## Acceptance\n\nnone\n\n## Open-check\n\nnone\n`, labels: [{ name: "ready" }] });

/**
 * A 146-file pull request as `gh pr list` reports it: 100 listed, the file `last` being the 146th and so never listed.
 * @param head the commit the pull request's head is at
 */
const reportedPr = (head = HEAD) => ({ number: VERSION_PR, headRefOid: head, changedFiles: REPORTED,
  files: Array.from({ length: LISTED }, (_, i) => ({ path: `packages/p${i}/CHANGELOG.md` })), body: "", labels: [] });
const allFiles = (last: string) => [...Array.from({ length: REPORTED - 1 }, (_, i) => `packages/p${i}/CHANGELOG.md`), last];

afterEach(() => forgetActivation());

/**
 * The tick's own composition: read the lanes, compare. Cache goes to a directory this test owns, never the host's.
 * @param prs the pull requests the open list returns
 * @param pages the files of the pull request, one per line, or an Error to refuse the read with
 */
function offeredAfterReading(prs: unknown[], pages: string | Error) {
  const directory = mkdtempSync(join(tmpdir(), "paged-files-"));
  const said: string[] = [];
  try {
    const gh = fakeGh(prs, pages);
    return partitionPagedRow({ gh, cachePath: join(directory, "cache.json"), said, region: REGION_FILE });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
/**
 * The list `gh pr list` gave (`run` answers it, and nothing else: the executor's own read), and the pages of files the CODE HOST reads past it, from its world: `pages` is the files one per line, or an Error to refuse the read with.
 * `paged()` is the pull requests the code host was asked to page (what the plugin sends for a page is asserted in `plugins/github/rows/pulls/gate-pull-reads.test.ts`).
 * The open list's arguments are a stand-in: the code host's `openPullListArgs` builds the real ones.
 * @param prs the pull requests the open list returns
 * @param pages the files of each pull request, one per line, or an Error to refuse the read with
 */
function fakeGh(prs: unknown[], pages: string | Error) {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  for (const pr of prs as NumberedPr[]) {
    world.pulls.set(pr.number, { number: pr.number, body: "", headRefName: "agent/x", labels: [], isDraft: false, armed: false, merged: false, mergedAt: null, createdAt: "2026-10-01T00:00:00Z", comments: [],
      files: Error.isError(pages) ? [] : pages.split("\n").filter((line) => line !== "") });
  }
  if (Error.isError(pages)) world.failures.set("pullFileNamesOf", pages);
  const asked: number[] = [];
  const page = host.rows!.pullFileNamesOf;
  host.rows!.pullFileNamesOf = (request) => { asked.push(request.number); return page(request); };
  substituteCodeHost(host);
  const calls: string[][] = [];
  const run = (arguments_: string[]) => {
    calls.push(arguments_);
    if (arguments_[0] === "fake-open-pull-list") return JSON.stringify(prs);
    throw new Error(`the fake code host acts on its own state: no gh is run for ${arguments_.join(" ")}`);
  };
  return { run, calls, paged: () => asked };
}

function partitionPagedRow({ gh, cachePath, said, region }: { gh: ReturnType<typeof fakeGh>; cachePath: string; said: string[]; region: string }) {
  const read = withPagedFiles(JSON.parse(gh.run(["fake-open-pull-list"])), { run: gh.run, cachePath, log: (line) => { said.push(line); } });
  return { ...partitionUnclaimed([row(region)], comparablePrFiles(read), { rowBranches: null, openRows: [] }), said, gh };
}

function useShadowStateDirectory(directory: string) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, ".shadow-copy"), "");
  const previous = process.env.A11IGN_SHADOW_STATE_DIR;
  process.env.A11IGN_SHADOW_STATE_DIR = directory;
  return previous;
}

function assertWholeListReadWithoutPaging(directory: string) {
  const cachePath = join(directory, "cache.json");
  writeFileSync(cachePath, "not json");
  const whole = { number: 7, headRefOid: HEAD, changedFiles: 2, files: [{ path: "a" }, { path: "b" }] };
  const gh = fakeGh([whole], new Error("must not be called"));
  const said: string[] = [];
  const read = withPagedFiles(JSON.parse(gh.run(["fake-open-pull-list"])), { run: gh.run, cachePath, log: (line) => { said.push(line); } });
  assert.deepEqual(gh.paged(), []);
  assert.deepEqual(said, [], "the unreadable cache was never opened, so it was never complained of");
  const numbers = comparablePrFiles(read).map((p: NumberedPr) => p.number);
  assert.deepEqual(numbers, [7]);
}

function assertPagedListCachedByHead(directory: string) {
  const cachePath = join(directory, "state", "cache.json");
  const pages = allFiles(REGION_FILE).join("\n");
  assert.equal(tickReadingPagedFiles(HEAD, cachePath, pages), 1, "first sight of the head pages once");
  assert.equal(tickReadingPagedFiles(HEAD, cachePath, pages), 0, "the next tick (a new process) reads the cache");
  assert.equal(tickReadingPagedFiles("b".repeat(40), cachePath, pages), 1, "a push moves the head and the list is read again");
  const cachedKeys = Object.keys(JSON.parse(readFileSync(cachePath, "utf8")));
  assert.deepEqual(cachedKeys, [`${VERSION_PR}@${HEAD}`, `${VERSION_PR}@${"b".repeat(40)}`]);
}

function tickReadingPagedFiles(head: string, cachePath: string, pages: string) {
  const gh = fakeGh([reportedPr(head)], pages);
  withPagedFiles(JSON.parse(gh.run(["fake-open-pull-list"])), { run: gh.run, cachePath, log: () => {} });
  return gh.paged().length;
}

function assertCacheKeepsNewest(directory: string) {
  const cachePath = join(directory, "cache.json");
  const pages = allFiles(REGION_FILE).join("\n");
  const heads = Array.from({ length: 25 }, (_, i) => String(i).padStart(40, "0"));
  for (const head of heads) {
    tickReadingPagedFiles(head, cachePath, pages);
  }
  const keys = Object.keys(JSON.parse(readFileSync(cachePath, "utf8")));
  assert.equal(keys.length, 20);
  assert.equal(keys.at(-1), `${VERSION_PR}@${heads.at(-1)}`, "the newest survived");
}

function assertUnusableCachesAreSaidAloud(directory: string) {
  const corrupt = join(directory, "corrupt.json");
  writeFileSync(corrupt, "{ not json");
  const blocker = join(directory, "a-file");
  writeFileSync(blocker, "");
  const said: string[] = [];
  for (const cachePath of [corrupt, join(blocker, "nested", "cache.json")]) {
    assertPullStillCompared(cachePath, said);
  }
  assert.match(said.join(""), /is unreadable/);
  assert.match(said.join(""), /could not remember the paged file lists/);
}

function assertPullStillCompared(cachePath: string, said: string[]) {
  const gh = fakeGh([reportedPr()], allFiles(REGION_FILE).join("\n"));
  const read = withPagedFiles(JSON.parse(gh.run(["fake-open-pull-list"])), { run: gh.run, cachePath, log: (line) => { said.push(line); } });
  assert.deepEqual(comparablePrFiles(read).map((p: NumberedPr) => p.number), [VERSION_PR], "the pull request is still compared");
}

function assertPagedListCachedIn(prs: Parameters<typeof comparablePrFiles>[0], directory: string) {
  assert.equal(comparablePrFiles(prs).length, 1);
  assert.ok(existsSync(join(directory, "truncated-pr-files.json")), "POSITIVE CONTROL: the cache went where the state directory says, not to the host's");
}

test("a row naming the 146th file of a truncated pull request is BLOCKED by it, not offered", () => {
  const { offerable, blocked } = offeredAfterReading([reportedPr()], allFiles(REGION_FILE).join("\n"));
  assert.deepEqual(offerable, []);
  assert.equal(blocked.length, 1);
  assert.match(blocked[0].reason, new RegExp(`overlaps #${VERSION_PR}`));
});

test("POSITIVE CONTROL: paging does not shelve a row the truncated pull request really does not touch", () => {
  const { offerable, blocked } = offeredAfterReading([reportedPr()], allFiles("docs/elsewhere.md").join("\n"));
  assert.deepEqual(blocked, []);
  assert.deepEqual(offerable.map((r: NumberedPr) => r.number), [3357]);
});

test("CONTROL: without paging the same row IS offered (today's behaviour), so the first test fails on the old reader", () => {
  const unpaged = comparablePrFiles([reportedPr()]);
  assert.deepEqual(unpaged, [], "100 of 146 listed -- not comparable, which is what dropped the version PR");
  const { offerable } = partitionUnclaimed([row(REGION_FILE)], unpaged, { rowBranches: null, openRows: [] });
  assert.equal(offerable.length, 1);
});

test("a failing page read leaves the pull request dropped, offers the row, and names the PR on stderr", () => {
  const { offerable, blocked, said } = offeredAfterReading([reportedPr()], new Error("HTTP 502\nbad gateway"));
  assert.deepEqual(blocked, []);
  assert.equal(offerable.length, 1);
  assert.equal(said.length, 1, "one line, not one per attempt");
  assert.match(said[0], new RegExp(`#${VERSION_PR}`));
  assert.match(said[0], /HTTP 502/);
});

test("a page that comes back with the wrong count is dropped and said, not compared on a list that may be partial", () => {
  const { offerable, said } = offeredAfterReading([reportedPr()], allFiles(REGION_FILE).slice(1).join("\n"));
  assert.equal(offerable.length, 1);
  assert.match(said.join(""), new RegExp(`#${VERSION_PR} lists ${REPORTED - 1} files`));
});

test("a pull request whose list is complete is read without a REST call or a cache read", () => {
  const directory = mkdtempSync(join(tmpdir(), "paged-files-"));
  try {
    assertWholeListReadWithoutPaging(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the paged list is cached by number + head: one REST read per head, and a new head pages again", () => {
  const directory = mkdtempSync(join(tmpdir(), "paged-files-"));
  try {
    assertPagedListCachedByHead(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the cache keeps only the newest entries, so a version PR open for weeks does not grow it", () => {
  const directory = mkdtempSync(join(tmpdir(), "paged-files-"));
  try {
    assertCacheKeepsNewest(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("an unreadable cache and an unwritable cache path are said aloud and never stop the read", () => {
  const directory = mkdtempSync(join(tmpdir(), "paged-files-"));
  try {
    assertUnusableCachesAreSaidAloud(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("`readPrs` is the reader that pages, so every lane and every sibling repository gets complete lists", () => {
  const directory = mkdtempSync(join(tmpdir(), "paged-files-"));
  const previous = useShadowStateDirectory(directory);
  try {
    const gh = fakeGh([reportedPr()], allFiles(REGION_FILE).join("\n"));
    assertPagedListCachedIn(readPrs({ run: gh.run }) ?? [], directory);
  } finally {
    if (previous === undefined) delete process.env.A11IGN_SHADOW_STATE_DIR; else process.env.A11IGN_SHADOW_STATE_DIR = previous;
    rmSync(directory, { recursive: true, force: true });
  }
});
