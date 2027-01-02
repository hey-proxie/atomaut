/**
 * HEY-675: a run of the board reads each clone at its remote's default branch, and lists what that branch merged.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { boardCode, mergedIn } from "./board-code.ts";
import type { Git } from "./board-code.types.ts";

const NOW = Date.UTC(2027, 0, 31);
/** What `git log` ends each commit with. */
const COMMIT_END = "\u{1}\n";
const commit = (time: string, subject: string, body = "") => `${[time, subject, body].join("\0")}${COMMIT_END}`;
const LOG = commit("2027-01-02T10:00:00Z", "Merge pull request #7 from acme/topic", "Bound the retries\n\nmore") + commit("2027-01-03T10:00:00Z", "fix: keep the column (#8)") + commit("2027-01-04T10:00:00Z", "chore: a direct push");

test("a merge commit and a squashed one are each a pull request, and a direct push is none", () => {
  assert.deepEqual(mergedIn(LOG, "acme/app"), [
    { repository: "acme/app", number: 7, title: "Bound the retries", mergedAt: "2027-01-02T10:00:00Z" },
    { repository: "acme/app", number: 8, title: "fix: keep the column", mergedAt: "2027-01-03T10:00:00Z" },
  ]);
  assert.equal(mergedIn(commit("t", "Merge pull request #9 from a/b"), "acme/app")[0]?.title, "Merge pull request #9 from a/b");
});

/** A git that answers as `acme/<clone>` would, fails each command `broken` names for a clone, and notes in `asked` what it was asked. */
function fakeGit(broken: Readonly<Record<string, readonly string[]>> = {}, asked: string[] = []): Git {
  return async (clone, [command = "", ...rest]) => {
    asked.push([clone, command, ...rest].join(" "));
    if (broken[clone]?.includes(command)) throw new Error(`${command} failed`);
    if (command === "remote") return `git@github.com:acme/${clone.split("/").at(-1)}.git\n`;
    if (command === "rev-parse") return `sha-${clone.split("/").at(-1)}\n`;
    return command === "log" ? LOG : "";
  };
}

test("each clone is fetched and read at its default branch, with the last 30 days' merges", async () => {
  const asked: string[] = [];
  const code = await boardCode(fakeGit({}, asked), { app: "/c/app", again: "/c/app" }, NOW);
  assert.deepEqual(code.repositories, [{ slug: "acme/app", clone: "/c/app", commit: "sha-app" }]);
  assert.equal(code.merged.length, 2);
  assert.deepEqual(code.failures, []);
  assert.deepEqual(asked.slice(0, 4), ["/c/app fetch --quiet origin", "/c/app remote get-url origin", "/c/app rev-parse --verify --quiet origin/HEAD^{commit}",
    "/c/app log --first-parent --since=2027-01-01T00:00:00.000Z --format=%cI%x00%s%x00%b%x01 sha-app"]);
});

test("a clone that cannot be read is left out, one that cannot be fetched is read as it is, and both are said", async () => {
  const code = await boardCode(fakeGit({ "/c/gone": ["remote"], "/c/old": ["fetch"], "/c/bare": ["rev-parse"] }), { gone: "/c/gone", old: "/c/old", bare: "/c/bare" }, NOW);
  assert.deepEqual(code.repositories.map(({ slug }) => slug), ["acme/old"]);
  assert.deepEqual(code.failures, ["gone: its code could not be read: remote failed", "old: not fetched, so its code may be old: fetch failed",
    "bare: its code could not be read: no default branch: none of origin/HEAD, origin/main, origin/master"]);
});
