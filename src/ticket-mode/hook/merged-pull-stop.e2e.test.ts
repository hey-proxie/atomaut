/** HEY-530: the real Stop hook, over a stand-in `gh`, on a `ready-pr` outcome that names an earlier pull request's acceptance file: a merged pull request is asked for no paperwork, an open one still is. The origin's `main` holds that earlier file, and its pull request 7 adds none. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";

const BIN = fileURLToPath(new URL("../../bin.ts", import.meta.url));
const URL_OF_PULL = "https://github.com/owner/repo/pull/7";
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
git(clone, "push", "-q", "origin", "HEAD:refs/pull/7/head");
const head = git(clone, "rev-parse", "HEAD");

const host = join(scratch, "host.json");
const laid: object = JSON.parse(readFileSync(process.env.ATOMAUT_HOST ?? "", "utf8"));
writeFileSync(host, JSON.stringify({ ...laid, clones: { app: clone }, stateDir: join(scratch, "state") }));

function stop(state: "OPEN" | "MERGED") {
  const directory = join(scratch, `ticket-${state}`);
  mkdirSync(directory);
  writeFileSync(join(directory, "outcome.json"), JSON.stringify({ kind: "ready-pr", prs: [{ repo: "owner/repo", url: URL_OF_PULL }], reason: "Merged; .acceptance/earlier.md on main is from an earlier pull request." }));
  return spawnSync(process.execPath, [BIN, "ticket:hook", "stop", directory], {
    input: JSON.stringify({ hook_event_name: "Stop" }), encoding: "utf8", env: { ...process.env, PATH: `${ghFor(state)}:${process.env.PATH}`, ATOMAUT_HOST: host },
  });
}

/** A `gh` that answers GitHub's queries for pull request 7 in `state`. */
function ghFor(state: "OPEN" | "MERGED"): string {
  const bin = join(scratch, `bin-${state}`);
  mkdirSync(bin);
  const pull = { number: 7, url: URL_OF_PULL, state, title: "t", body: "Closes HEY-1", headRefOid: head, headRefName: "admin/hey-1", baseRefName: "main", isDraft: false, isCrossRepository: false, author: { login: "worker", __typename: "User" }, baseRef: null };
  writeFileSync(join(bin, "gh"), `#!${process.execPath}
const query = process.argv.find((each) => each.startsWith("query=")) ?? "";
const pull = ${JSON.stringify(pull)};
const answer = query.includes("pullRequests(states: OPEN") ? { pullRequests: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: pull.state === "OPEN" ? [pull] : [] } } : { pullRequest: pull };
process.stdout.write(JSON.stringify({ data: { repository: { isPrivate: false, bot: null, ...answer } } }));
`);
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

test("HEY-530: the Stop hook accepts `ready-pr` for a merged pull request, having read it", () => {
  const { status, stderr } = stop("MERGED");
  assert.equal(status, 0, stderr);
  assert.doesNotMatch(stderr, /could not be read/);
});

test("HEY-530: the Stop hook still refuses `ready-pr` for an open pull request with paperwork missing", () => {
  const { status, stderr } = stop("OPEN");
  assert.equal(status, 2, stderr);
  assert.match(stderr, /acceptance/i);
});
