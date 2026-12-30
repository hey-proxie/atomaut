import assert from "node:assert/strict";
import { test } from "node:test";

import type { CodeHost } from "../../../plugins/contracts/code-host.types.ts";
import type { PullMerge } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import type { ReleasesHolding } from "../../../plugins/contracts/code-host-releases.types.ts";
import { OTHER_REPOSITORY_GRACE_MS } from "./installed.ts";
import type { Merge } from "./installed.types.ts";
import { emptyReleaseMemory, releaseReading, RELEASES_EVERY_MS } from "./release-reading.ts";
import type { ReleaseReads } from "./release-reading.types.ts";

const OTHER = "a11ign/screenreader-worker";
const merge = (number: number, commit?: string, at = 1_000_000): Merge => ({ url: `https://github.com/${OTHER}/pull/${number}`, at, ...(commit !== undefined && { commit }) });

const mergeSaid = (mergeCommit: string | null): PullMerge => ({ state: "merged", mergedAt: null, mergeCommit, closedAt: null });

test("HEY-469: the merges of one repository are one call, asked again only after a minute", async () => {
  const { board, calls, read } = world();
  await read(merge(1, "a"), merge(2, "b"), merge(3, "a"));
  board.at += RELEASES_EVERY_MS - 1;
  await read(merge(1, "a"));
  assert.deepEqual(calls, [`releases ${OTHER} a b`]);
  board.at += 1;
  await read(merge(1, "a"));
  assert.deepEqual(calls, [`releases ${OTHER} a b`, `releases ${OTHER} a`]);
});

test("HEY-469: each repository is asked on its own", async () => {
  const { calls, read } = world();
  await read(merge(1, "a"), { url: "https://github.com/a11ign/control/pull/2", at: 0, commit: "c" });
  assert.deepEqual(calls, [`releases ${OTHER} a`, "releases a11ign/control c"]);
});

test("HEY-469: nothing is asked with no merge waiting, for the tool's own repository, or for an address that is no pull request", async () => {
  const { calls, read } = world();
  await read();
  await read({ url: "https://github.com/a11ign/agent-org/pull/1", at: 0, commit: "a" }, { url: "not a pull request", at: 0, commit: "b" });
  assert.deepEqual(calls, []);
});

test("HEY-469: a commit read as held stays held and is never asked about again, while another waits", async () => {
  const { board, calls, read } = world();
  board.answer = { publishes: true, held: ["a"], unread: [] };
  assert.equal((await read(merge(1, "a"), merge(2, "b")))(merge(1, "a")), true);
  board.answer = { publishes: true, held: [], unread: [] };
  board.at += RELEASES_EVERY_MS;
  const released = await read(merge(1, "a"), merge(2, "b"));
  assert.deepEqual([released(merge(1, "a")), released(merge(2, "b"))], [true, false]);
  assert.deepEqual(calls, [`releases ${OTHER} a b`, `releases ${OTHER} b`]);
});

test("HEY-469: a repository that publishes releases does not hold a merge it was not yet asked about", async () => {
  const { calls, read } = world();
  await read(merge(1, "a"));
  const released = await read(merge(1, "a"), merge(2, "b", 0));
  assert.equal(released(merge(2, "b", 0)), false);
  assert.equal(calls.length, 1);
});

test("HEY-469: no releases and an unread commit say nothing", async () => {
  const none = world();
  none.board.answer = { publishes: false, held: [], unread: [] };
  assert.equal((await none.read(merge(1, "a")))(merge(1, "a")), undefined);
  const unread = world();
  unread.board.answer = { publishes: true, held: [], unread: ["a"] };
  const released = await unread.read(merge(1, "a"), merge(2, "b"));
  assert.deepEqual([released(merge(1, "a")), released(merge(2, "b"))], [undefined, false]);
});

test("HEY-469: a failed read and a throw say nothing, are told to the rule of repeated reads, and are kept for the minute", async () => {
  await assertFailedReadKept(null);
  await assertFailedReadKept(new Error("HTTP 502"));
});

/** Assert what one failing `answer` for the releases does, and that the read is asked again after the minute. */
async function assertFailedReadKept(answer: null | Error): Promise<void> {
  const { board, calls, missed, answered, read } = world();
  board.answer = answer;
  assert.equal((await read(merge(1, "a")))(merge(1, "a")), undefined);
  await read(merge(1, "a"));
  assert.deepEqual([calls.length, missed, answered], [1, [`releases ${OTHER}`], []]);
  board.at += RELEASES_EVERY_MS;
  board.answer = { publishes: false, held: [], unread: [] };
  await read(merge(1, "a"));
  assert.deepEqual(answered, [`releases ${OTHER}`]);
}

/** A host and a clock whose answer for releases is `board.answer`, and for a pull request's merge `board.said`; each call is added to `calls`. */
function world() {
  const calls: string[] = [];
  const missed: string[] = [];
  const answered: string[] = [];
  const board = { at: 1_000_000, answer: { publishes: true, held: [], unread: [] } as ReleasesHolding | null | Error, said: null as PullMerge | null | Error };
  const codeHost: Pick<CodeHost, "readReleasesHolding" | "readPullMerge"> = {
    async readReleasesHolding(repository, commits) {
      calls.push(`releases ${repository} ${commits.join(" ")}`);
      if (Error.isError(board.answer)) throw board.answer;
      return board.answer;
    },
    async readPullMerge(url) {
      calls.push(`merge ${url.split("/").at(-1)}`);
      if (Error.isError(board.said)) throw board.said;
      return board.said;
    },
  };
  const context: ReleaseReads = { codeHost, memory: emptyReleaseMemory(), now: () => board.at, own: "a11ign/agent-org", reads: { missed: ({ key }) => void missed.push(key), answered: (key) => void answered.push(key) } };
  return { context, board, calls, missed, answered, read: (...merges: Merge[]) => releaseReading(context, merges), awaited: (...merges: Merge[]) => releaseReading(context, [], merges) };
}

test("HEY-469: a merge that no release holds is asked about past the hour; one the reading says nothing of is not, once the hour has passed", async () => {
  const waiting = world();
  waiting.board.at += OTHER_REPOSITORY_GRACE_MS;
  await waiting.read(merge(1, "a"));
  waiting.board.at += RELEASES_EVERY_MS;
  await waiting.read(merge(1, "a"));
  assert.equal(waiting.calls.length, 2);
  const silent = world();
  silent.board.answer = { publishes: false, held: [], unread: [] };
  await silent.read(merge(1, "a"));
  silent.board.at += RELEASES_EVERY_MS;
  await silent.read(merge(1, "a"));
  silent.board.at += OTHER_REPOSITORY_GRACE_MS;
  await silent.read(merge(1, "a"));
  assert.equal(silent.calls.length, 2, "asked while the hour ran, and not after it");
});

test("HEY-469: an old merge never asked about is asked once", async () => {
  const { calls, read } = world();
  await read(merge(1, "a", 0));
  assert.deepEqual(calls, [`releases ${OTHER} a`]);
});

test("HEY-469: a merge with no commit in the run log has it read from the pull request, once a minute, and kept", async () => {
  const { board, calls, missed, read } = world();
  assert.equal((await read(merge(1)))(merge(1)), undefined);
  await read(merge(1));
  assert.deepEqual([calls, missed], [["merge 1"], [`release-merge ${merge(1).url}`]]);
  board.at += RELEASES_EVERY_MS;
  board.said = mergeSaid("a");
  board.answer = { publishes: true, held: [], unread: [] };
  assert.equal((await read(merge(1)))(merge(1)), false);
  board.at += RELEASES_EVERY_MS;
  await read(merge(1));
  assert.deepEqual(calls, ["merge 1", "merge 1", `releases ${OTHER} a`, `releases ${OTHER} a`]);
});

/** Assert that a pull request whose merge is read as `said` gives no reading and no ask for releases. */
async function assertNoCommit(said: PullMerge | Error): Promise<void> {
  const { board, calls, read } = world();
  board.said = said;
  assert.equal((await read(merge(1)))(merge(1)), undefined);
  assert.deepEqual(calls, ["merge 1"]);
}

test("HEY-469: a pull request whose merge commit is not said, or whose read throws, says nothing and is not asked for releases", async () => {
  await assertNoCommit(mergeSaid(null));
  await assertNoCommit(new Error("HTTP 502"));
});

test("HEY-469: a commit that cannot be read is not asked for again once the hour has passed", async () => {
  const { board, calls, read } = world();
  board.said = mergeSaid(null);
  await read(merge(1));
  board.at += OTHER_REPOSITORY_GRACE_MS;
  await read(merge(1));
  assert.deepEqual(calls, ["merge 1"]);
});

test("HEY-469: a host without the operation is asked nothing and says nothing", async () => {
  const { context, calls } = world();
  const released = await releaseReading({ ...context, codeHost: { readPullMerge: context.codeHost.readPullMerge } }, [merge(1)]);
  assert.deepEqual([released(merge(1, "a")), calls], [undefined, []]);
});

test("HEY-469: a read beside one under way waits for it, and neither asks twice nor judges a merge by the hour meanwhile", async () => {
  const { board, context, calls } = world();
  board.said = mergeSaid("a");
  const old = merge(1, undefined, 0);
  const [first, second] = await Promise.all([releaseReading(context, [old]), releaseReading(context, [old])]);
  assert.deepEqual([first(old), second(old)], [false, false]);
  assert.deepEqual(calls, ["merge 1", `releases ${OTHER} a`]);
});

test("HEY-469: a commit that could not be compared stays unread when the next ask is for another alone", async () => {
  const { board, calls, read } = world();
  board.at += OTHER_REPOSITORY_GRACE_MS;
  board.answer = { publishes: true, held: [], unread: ["a"] };
  await read(merge(1, "a"), merge(2, "b", board.at));
  board.answer = { publishes: true, held: [], unread: [] };
  const assertAsked = async (): Promise<void> => {
    board.at += RELEASES_EVERY_MS;
    const released = await read(merge(1, "a"), merge(2, "b", board.at));
    assert.deepEqual([released(merge(1, "a")), released(merge(2, "b"))], [undefined, false]);
  };
  await assertAsked();
  await assertAsked();
  assert.deepEqual(calls.slice(1), [`releases ${OTHER} b`, `releases ${OTHER} b`]);
});

test("HEY-469: a merge into the tool's own repository with no commit is not asked for one", async () => {
  const { calls, read } = world();
  await read({ url: "https://github.com/a11ign/agent-org/pull/1", at: 0 });
  assert.deepEqual(calls, []);
});

test("HEY-469: a host that reads releases and no pull request says nothing of a merge with no commit", async () => {
  const { context, calls, missed } = world();
  const released = await releaseReading({ ...context, codeHost: { readReleasesHolding: context.codeHost.readReleasesHolding } }, [merge(1)]);
  assert.deepEqual([released(merge(1)), calls, missed], [undefined, [], []]);
});

test("HEY-469: a failed read after an unread commit says nothing of either", async () => {
  const { board, read } = world();
  board.at += OTHER_REPOSITORY_GRACE_MS;
  board.answer = { publishes: true, held: [], unread: ["a"] };
  await read(merge(1, "a"), merge(2, "b", board.at));
  board.at += RELEASES_EVERY_MS;
  board.answer = null;
  const released = await read(merge(1, "a"), merge(2, "b", board.at));
  assert.deepEqual([released(merge(1, "a")), released(merge(2, "b"))], [undefined, undefined]);
});

test("HEY-469: a failed read is told in words that name the repository and why", async () => {
  const { context, board } = world();
  const words: string[] = [];
  const reads = { missed: (miss: Parameters<ReleaseReads["reads"]["missed"]>[0]) => void words.push(miss.words), answered: () => undefined };
  board.answer = null;
  await releaseReading({ ...context, reads }, [merge(1, "a")]);
  board.at += RELEASES_EVERY_MS;
  board.answer = new Error("HTTP 502");
  await releaseReading({ ...context, reads }, [merge(1, "a")]);
  assert.equal(words[0], `the releases of ${OTHER} could not be read for the After-merge checks that wait for one`);
  assert.equal(words[1], `${words[0]}: HTTP 502`);
});

test("HEY-469: a merge counted by the hour after a failed read stays so when a later read asks only about another", async () => {
  const { board, read } = world();
  board.at += OTHER_REPOSITORY_GRACE_MS;
  board.answer = null;
  await read(merge(1, "a"));
  board.answer = { publishes: true, held: [], unread: [] };
  board.at += RELEASES_EVERY_MS;
  await read(merge(1, "a"), merge(2, "b", board.at));
  board.answer = null;
  board.at += RELEASES_EVERY_MS;
  await read(merge(1, "a"), merge(3, "c", board.at));
  board.answer = { publishes: true, held: [], unread: [] };
  board.at += RELEASES_EVERY_MS;
  const released = await read(merge(1, "a"), merge(3, "c", board.at));
  assert.deepEqual([released(merge(1, "a")), released(merge(3, "c"))], [undefined, false]);
});

test("HEY-469: a merge with no commit, in a repository that publishes releases, says nothing and leaves the hour to decide", async () => {
  const { context, board } = world();
  board.answer = { publishes: true, held: [], unread: [] };
  const released = await releaseReading({ ...context, codeHost: { readReleasesHolding: context.codeHost.readReleasesHolding } }, [merge(1, "a"), merge(2)]);
  assert.deepEqual([released(merge(1, "a")), released(merge(2))], [false, undefined]);
});

test("HEY-469: an answer that joins what an earlier read left unsaid keeps its own unread commits and when it was asked", async () => {
  const { board, calls, read } = world();
  board.at += OTHER_REPOSITORY_GRACE_MS;
  board.answer = null;
  await read(merge(1, "a"));
  board.answer = { publishes: true, held: [], unread: ["b"] };
  board.at += 60_000;
  const released = await read(merge(1, "a"), merge(2, "b"));
  assert.deepEqual([released(merge(1, "a")), released(merge(2, "b"))], [undefined, undefined]);
  board.at += 30_000;
  await read(merge(2, "b"), merge(3, "c", board.at));
  assert.equal(calls.length, 2);
  board.at += 30_000;
  await read(merge(2, "b"));
  assert.equal(calls.length, 2);
});

test("HEY-469: a merge the code host answers with no commit for is not asked about again within the minute", async () => {
  const { board, calls, read } = world();
  board.said = { state: "MERGED", mergeCommit: null } as unknown as PullMerge;
  await read(merge(1));
  board.at += 30_000;
  await read(merge(1));
  assert.deepEqual(calls, ["merge 1"]);
});

test("HEY-469: a merge a check waits to see released is asked about past the hour, until a release holds it", async () => {
  const { board, calls, awaited } = world();
  const one = merge(1, "a", 0);
  board.at = 3 * OTHER_REPOSITORY_GRACE_MS;
  board.answer = null;
  await awaited(one);
  board.at += RELEASES_EVERY_MS;
  await awaited(one);
  board.answer = { publishes: true, held: ["a"], unread: [] };
  board.at += RELEASES_EVERY_MS;
  assert.equal((await awaited(one))(one), true);
  board.at += RELEASES_EVERY_MS;
  await awaited(one);
  assert.deepEqual(calls, [`releases ${OTHER} a`, `releases ${OTHER} a`, `releases ${OTHER} a`]);
});
