/** HEY-530, HEY-543: the real Stop hook, over a stand-in `gh`: a merged or closed pull request is asked for no paperwork, an open one still is, and an unreadable one is said to be unread. The origin's `main` holds an earlier pull request's acceptance file, and pull requests 7 and 8 add none. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
const urlOf = (number: number) => `https://github.com/owner/repo/pull/${number}`;
const scratch = temporaryDirectoryForFile("merged-pull-stop-");
const origin = join(scratch, "owner", "repo.git");
const clone = join(scratch, "clone");
const git = (cwd: string, ...arguments_: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...arguments_], { cwd, encoding: "utf8", env: sandboxGitEnvironment() }).trim();

mkdirSync(origin, { recursive: true });
git(origin, "init", "-q", "--bare", "-b", "main");
git(scratch, "clone", "-q", origin, clone);
mkdirSync(join(clone, ".acceptance"));
writeFileSync(join(clone, ".acceptance", "earlier.md"), "Acceptance:\n```bash\ntrue\n```\n");
git(clone, "add", ".");
git(clone, "commit", "-q", "-m", "init");
git(clone, "push", "-q", "origin", "HEAD:main");
writeFileSync(join(clone, "a.txt"), "x\n");
git(clone, "add", ".");
git(clone, "commit", "-q", "-m", "work");
git(clone, "push", "-q", "origin", "HEAD:refs/pull/7/head", "HEAD:refs/pull/8/head");
const head = git(clone, "rev-parse", "HEAD");

const host = join(scratch, "host.json");
const laid: object = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8"));
writeFileSync(host, JSON.stringify({ ...laid, clones: { app: clone }, stateDir: join(scratch, "state") }));

/**
 * The Stop hook, run in the folder `name`, on a `ready-pr` outcome that names the pull requests `named`: those of `states`, by number, unless given. With no states `gh` fails.
 * @param name the folder of this run
 * @param states each named pull request's number and state
 * @param named the numbers the outcome names
 */
function stop(name: string, states: Readonly<Record<number, string>> | null, named: readonly number[] = Object.keys(states ?? {}).map(Number)) {
  const directory = join(scratch, `ticket-${name}`);
  mkdirSync(directory);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: named.map((number) => ({ repo: "owner/repo", url: urlOf(number) })), reason: "Merged; .acceptance/earlier.md on main is from an earlier pull request." }));
  return spawnSync(process.execPath, [BIN, "ticket:hook", "stop", directory], {
    input: JSON.stringify({ hook_event_name: "Stop" }), encoding: "utf8", env: { ...process.env, PATH: `${ghFor(name, states)}:${process.env.PATH}`, ATOMAUT_HOST: host },
  });
}

/** A `gh`, in the folder of the run `name`, that answers GitHub's queries for the pull requests of `states`, or fails when there are none. */
function ghFor(name: string, states: Readonly<Record<number, string>> | null): string {
  const bin = join(scratch, `bin-${name}`);
  mkdirSync(bin);
  const pulls = Object.entries(states ?? {}).map(([number, state]) => ({ number: Number(number), url: urlOf(Number(number)), state, title: "t", body: "Closes HEY-1", headRefOid: head, headRefName: "admin/hey-1", baseRefName: "main", isDraft: false, isCrossRepository: false, author: { login: "worker", __typename: "User" }, baseRef: null }));
  writeFileSync(join(bin, "gh"), states === null ? `#!${process.execPath}
process.stderr.write("HTTP 502");
process.exit(1);
` : `#!${process.execPath}
const query = process.argv.find((each) => each.startsWith("query=")) ?? "";
const pulls = ${JSON.stringify(pulls)};
const asked = Number(/number[=:] ?([0-9]+)/.exec(process.argv.join(" "))?.[1]);
const answer = query.includes("pullRequests(states: OPEN") ? { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: pulls.filter((pull) => pull.state === "OPEN") } } : { pullRequest: pulls.find((pull) => pull.number === asked) };
process.stdout.write(JSON.stringify({ data: { repository: { isPrivate: false, bot: null, ...answer } } }));
`);
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

test("HEY-530: the Stop hook accepts `ready-pr` for a merged pull request, having read it", () => {
  const { status, stderr } = stop("merged", { 7: "MERGED" });
  assert.equal(status, 0, stderr);
  assert.doesNotMatch(stderr, /could not be read/);
});

test("HEY-543: of a merged, a closed and an open pull request in one outcome, only the open one is asked for its paperwork", () => {
  const { status, stderr } = stop("together", { 7: "MERGED", 8: "OPEN", 9: "CLOSED" });
  assert.equal(status, 2, stderr);
  assert.match(stderr, /pull\/8 is missing .*paperwork[\s\S]*acceptance file/);
  assert.doesNotMatch(stderr, /pull\/[79]|could not be read/);
});

test("HEY-543: a pull request whose state cannot be read is said to be unread, and no paperwork is named", () => {
  const { status, stderr } = stop("unreadable", null, [7]);
  assert.equal(status, 0, stderr);
  assert.match(stderr, /the paperwork of .*pull\/7 could not be read/);
  assert.doesNotMatch(stderr, /is missing|acceptance file/);
});
