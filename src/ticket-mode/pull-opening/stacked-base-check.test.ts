import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import type { PullState } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { defaultBranchPulls, defaultPrHead } from "../../pr-open/git-and-row-reads.ts";
import { REPO } from "../../project/project-identity.ts";
import { EXIT_NOTHING_SENT, main } from "../../pulls/pr-open.ts";
import { clearedRunFolder } from "../pool-prepare/pool-prepare/run-folder.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { readStackBase, stackBaseFile, writeStackBase } from "../stacked-pulls/stack-rebase/stack-base-file.ts";
import type { GitSync } from "./index.types.ts";
import { readTicketContext } from "./pr-open-ticket.ts";
import { BODY, BRANCH, gitFor, KEY, open, ticket, TREE } from "./pr-open-ticket-fixture.ts";
import type { BranchPullsReader, Carried, CreateOnTree, Heads, PullHeadReader, StackedBase } from "./stacked-base-check.types.ts";

const BASE_BRANCH = "admin/a11-1-lower";
const BASE_SHA = "feed123";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const BASE_REF = `refs/remotes/origin/${BASE_BRANCH}`;

/**
 * The `git` of {@link gitFor} over a tree that holds `carried`.
 * @param carried the merge bases and what each target holds
 * @param carried.bases the merge bases, or none for a ref that is gone
 * @param carried.holds the commits in the history of each target
 */
const gitCarrying = ({ bases, holds }: Carried): GitSync => (commandArguments) => {
  if (commandArguments[0] === "for-each-ref") return bases === undefined ? "" : BASE_REF;
  if (commandArguments[0] !== "merge-base") return gitFor()(commandArguments);
  if (commandArguments[1] === "--all") {
    assert.deepEqual(commandArguments, ["merge-base", "--all", "HEAD", BASE_REF]);
    return (bases ?? []).join("\n");
  }
  const commit = commandArguments[2];
  const target = commandArguments[3];
  if (!holds[target]?.includes(commit)) throw new Error("exit 1");
  return "";
};

/** The tree where the recorded commit is on `origin/main`. */
const gitWithBaseMerged = gitCarrying({ holds: { "origin/main": [BASE_SHA] } });

/** The `git` of {@link gitFor}, given `commandArguments`, where the recorded commit is not on `origin/main`, or cannot be read. */
const gitWithBaseUnmerged: GitSync = (commandArguments) => {
  if (commandArguments[0] === "merge-base") throw new Error("exit 1");
  return gitFor()(commandArguments);
};

/** A head reader that names none. */
const noHead: PullHeadReader = () => null;

/** A reader for a test that never reads. */
const unused: BranchPullsReader = () => [];

const refusedAndUnsent = (run: ReturnType<typeof open>) => {
  assert.equal(run.code, EXIT_NOTHING_SENT);
  assert.deepEqual(run.sent, [], "nothing reached GitHub");
};

test("HEY-567: a create is refused while a pull request of the base branch is open, with what to wait on, even beside a merged one", () => {
  const run = createOn([{ number: 6, state: "MERGED" }, { number: 7, state: "OPEN" }], { git: gitWithBaseMerged });
  refusedAndUnsent(run);
  assert.match(run.refused, /built on `admin\/a11-1-lower`, whose pull request #7 is still open/);
  assert.match(run.refused, /would carry that unreviewed work/);
  assert.match(run.refused, /git push -u origin HEAD/);
  assert.ok(run.refused.includes(`"waitingOn": [{ "pullRequest": "https://github.com/${REPO}/pull/7", "until": "merged" }]`), run.refused);
  assert.match(run.refused, /git merge FETCH_HEAD.*merge `origin\/<the repository's default branch>`\. Then run pr:open again/);
  assert.deepEqual(run.asked, [[REPO, BASE_BRANCH]], "the repository is the tree's origin");
});

test("HEY-567: a create is sent once the base has merged, with its one acceptance file, closed pull requests or not", () => {
  const run = createOn([{ number: 5, state: "CLOSED" }, { number: 7, state: "MERGED" }], { git: gitWithBaseMerged });
  assert.equal(run.code, 0, run.refused);
  assert.equal(run.sent.length, 1);
  assert.match(run.said, /STACK BASE: pull request #7 of `admin\/a11-1-lower` has merged/);
});

test("HEY-567: a base closed without merging is sent, with a note that names it", () => {
  const run = createOn([{ number: 5, state: "CLOSED" }]);
  assert.equal(run.code, 0, run.refused);
  assert.equal(run.sent.length, 1);
  assert.match(run.said, /STACK BASE: pull request #5 of `admin\/a11-1-lower` was closed without merging/);
});

test("HEY-567: a base with no pull request is sent when its recorded commit is on the default branch", () => {
  const run = createOn([], { git: gitWithBaseMerged });
  assert.equal(run.code, 0, run.refused);
  assert.equal(run.sent.length, 1);
  assert.match(run.said, /STACK BASE: `admin\/a11-1-lower` has no pull request, and feed123 is on origin\/main/);
});

test("HEY-567: a base with no pull request is refused when its recorded commit is not on the default branch", () => {
  const run = createOn([]);
  refusedAndUnsent(run);
  assert.match(run.refused, /which has no pull request, and feed123 is not on origin\/main/);
  assert.match(run.refused, /git push -u origin HEAD/);
  assert.match(run.refused, /git fetch origin/);
});

test("HEY-567: a base whose pull requests cannot be read, or whose repository cannot be named, is refused", () => {
  const unreadable: StackedBase = { branch: BASE_BRANCH, sha: BASE_SHA, head: () => null, pulls: () => { throw new Error("HTTP 502\nmore"); } };
  const failed = open(["--body", BODY], { ticket: ticket({ stackBase: unreadable }) });
  refusedAndUnsent(failed);
  assert.match(failed.refused, /could not read what has merged of `admin\/a11-1-lower`.*\(HTTP 502\).*Run pr:open again/);
  const { stackBase, asked } = baseWith([{ number: 7, state: "MERGED" }]);
  const noOrigin = open(["--body", BODY], { ticket: ticket({ stackBase }), git: (commandArguments) => (commandArguments[0] === "remote" ? "/a/local/path" : gitFor()(commandArguments)) });
  refusedAndUnsent(noOrigin);
  assert.match(noOrigin.refused, /`origin` names no GitHub repository/);
  assert.deepEqual(asked, []);
});

/**
 * The reads a `create` with `flag` makes of its base.
 * @param flag the args that name the repository
 */
function askedWith(flag: string[]): string[][] {
  const { stackBase, asked, headAsked } = baseWith([{ number: 7, state: "MERGED" }]);
  open(["--body", BODY, ...flag], { ticket: ticket({ stackBase }), git: gitCarrying({ holds: { HEAD: [BASE_SHA] } }) });
  return [...asked, ...headAsked];
}

/**
 * A recorded base whose branch has the pull requests `found`, and the reads made of it.
 * @param found the pull requests of the branch
 * @param heads the head of each pull request, by number
 */
function baseWith(found: PullState[], heads: Heads = {}) {
  const asked: string[][] = [];
  const headAsked: string[][] = [];
  const stackBase: StackedBase = { branch: BASE_BRANCH, sha: BASE_SHA, pulls: (repository, branch) => { asked.push([repository, branch]); return found; },
    head: (repository, number) => {
      headAsked.push([repository, number]);
      return heads[number] === undefined ? null : { ref: BASE_BRANCH, oid: heads[number] };
    } };
  return { stackBase, asked, headAsked };
}

test("HEY-567: the repository asked is the one --repo, or -R, names", () => {
  for (const flag of [["--repo", "o/other"], ["--repo=o/other"], ["-R", "o/other"]]) assert.deepEqual(askedWith(flag), [["o/other", BASE_BRANCH], ["o/other", "7"]], flag.join(" "));
});

test("HEY-567: an edit of a stack that is already open is not refused, and the base is not read", () => {
  const { stackBase, asked } = baseWith([{ number: 7, state: "OPEN" }]);
  const refused: string[] = [];
  const code = main({ argv: ["edit", "9", "--body", BODY], dependencies: { ticket: ticket({ stackBase }), git: gitFor(), prHead: () => ({ ref: BRANCH, oid: "abc1234" }), pullState: () => "OPEN",
    run: () => undefined, runAcceptance: () => 0, readFile: () => "## Acceptance\n\nnode -e \"process.exit(0)\"\n", rootFiles: new Set<string>(), out: () => undefined, err: (line) => { refused.push(line); }, login: () => "a11ign-ai-workers" } });
  assert.equal(code, 0, refused.join(""));
  assert.deepEqual(asked, []);
});

test("HEY-567: the run's stack-base.json is carried for this tree's repository only", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stacked-base-"));
  try {
    await assertRecordCarried(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * The reads of a run whose `stack-base.json` is absent, then this tree's repository's, then another's.
 * @param directory the folder the run's state is kept in
 */
async function assertRecordCarried(directory: string): Promise<void> {
  const settings = () => parseTicketSettings({ clones: { "agent-org": TREE }, stateDir: join(directory, "state"), tickets: { worktreeRoot: "/work/.tickets", linearKey: { path: "/keys/linear" } } });
  const read = () => readTicketContext({ ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH }, { settings, git: gitFor(), exists: () => false, pulls: unused,
    source: () => createFakeTracker([fakeTicket(KEY)]) });
  const carried = async () => {
    const { stackBase } = await read();
    return stackBase;
  };
  assert.equal(await carried(), undefined, "no record");
  const path = stackBaseFile(settings(), KEY);
  writeStackBase(path, { repo: "agent-org", branch: BASE_BRANCH, sha: BASE_SHA });
  assert.deepEqual(await carried(), { branch: BASE_BRANCH, sha: BASE_SHA, pulls: unused, head: defaultPrHead });
  const given = await readTicketContext({ ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH }, { settings, git: gitFor(), exists: () => false, head: noHead, source: () => createFakeTracker([fakeTicket(KEY)]) });
  assert.equal(given.stackBase?.head, noHead);
  const byDefault = await readTicketContext({ ATOMAUT_TICKET: KEY, ATOMAUT_TICKET_BRANCH: BRANCH }, { settings, git: gitFor(), exists: () => false, source: () => createFakeTracker([fakeTicket(KEY)]) });
  assert.equal(byDefault.stackBase?.pulls, defaultBranchPulls, "the code host reads it unless told otherwise");
  writeStackBase(path, { repo: "another", branch: BASE_BRANCH, sha: BASE_SHA });
  assert.equal(await carried(), undefined, "another repository's record");
}

test("HEY-567: a round that starts keeps the record while the worktree it names is there, and drops it once that is gone", async () => {
  const directory = mkdtempSync(join(tmpdir(), "stacked-base-round-"));
  try {
    await assertRoundKeepsRecord(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * A round's clearing of a run's folder, without and then with the worktree the record names.
 * @param directory the folder the run's state and worktrees are kept in
 */
async function assertRoundKeepsRecord(directory: string): Promise<void> {
  const settings = parseTicketSettings({ clones: { "agent-org": TREE }, stateDir: join(directory, "state"), tickets: { worktreeRoot: join(directory, "tickets"), linearKey: { path: "/keys/linear" } } });
  const context = { settings, deps: { pluginRecord: join(directory, "none.json") } } as Parameters<typeof clearedRunFolder>[0];
  const record = stackBaseFile(settings, KEY);
  const written = { repo: "agent-org", branch: BASE_BRANCH, sha: BASE_SHA };
  const keptByARound = async () => {
    writeStackBase(record, written);
    await clearedRunFolder(context, fakeTicket(KEY));
    return readStackBase(record);
  };
  mkdirSync(join(directory, "tickets", KEY, "another"), { recursive: true });
  assert.equal(await keptByARound(), null, "no worktree of the record's repository");
  mkdirSync(join(directory, "tickets", KEY, "agent-org"), { recursive: true });
  assert.deepEqual(await keptByARound(), written);
}

test("HEY-567: reading a ticket does not load the project's identity, which a host with a broken declaration cannot, until a stacked base needs it", () => {
  const reached = staticallyImported(resolve(import.meta.dirname, "pr-open-ticket.ts"));
  assert.ok(reached.has(resolve(import.meta.dirname, "pr-base-rule.ts")), "CONTROL: the walk follows imports");
  assert.equal(reached.has(resolve(import.meta.dirname, "../../project/project-identity.ts")), false);
});

/**
 * Every module `path` loads when it is loaded: its value imports and re-exports, at any depth.
 * @param path the module's path
 * @param reached the modules already followed
 */
function staticallyImported(path: string, reached = new Set<string>()): Set<string> {
  if (reached.has(path)) return reached;
  reached.add(path);
  for (const [, specifier] of readFileSync(path, "utf8").matchAll(/^(?:import|export)\s+(?!type\b)[^";]*?"(\.[^"\n]+\.ts)";/gm)) staticallyImported(resolve(dirname(path), specifier), reached);
  return reached;
}

const MERGED_7: PullState[] = [{ number: 7, state: "MERGED" }];
const NEWER = "cafe456";

test("HEY-601: a create is refused when a base pull request merged and the tree carries a commit of that branch that has not", () => {
  const run = createOn(MERGED_7, { git: gitCarrying({ bases: [NEWER], holds: {} }), heads: { 7: "0ld1234" } });
  refusedAndUnsent(run);
  assert.match(run.refused, /built on `admin\/a11-1-lower`, whose pull request #7 has merged, but it also carries cafe456 of that branch, which is neither on origin\/main nor in the head of a merged pull request/);
  assert.match(run.refused, /`git fetch origin` and `git fetch origin pull\/7\/head`, and then pr:open again/);
  assert.match(run.refused, /git push -u origin HEAD.*`waitingOn` says you wait for a pull request of that branch that holds the commit and whose `until` is 30 minutes ahead/);
  assert.deepEqual(run.headAsked, [[REPO, "7"]]);
});

test("HEY-601: a merged recorded commit does not pass a newer carried one that has not merged", () => {
  const run = createOn(MERGED_7, { git: gitCarrying({ bases: [NEWER], holds: { "origin/main": [BASE_SHA] } }) });
  refusedAndUnsent(run);
  assert.match(run.refused, /carries cafe456/);
});

test("HEY-601: every carried commit on the default branch is sent, and no head is read", () => {
  const run = createOn(MERGED_7, { git: gitCarrying({ bases: [NEWER], holds: { "origin/main": [NEWER] } }) });
  assert.equal(run.code, 0, run.refused);
  assert.equal(run.sent.length, 1);
  assert.deepEqual(run.headAsked, []);
});

test("HEY-601: a squashed commit in the head of any merged pull request is sent, and the note names the newest", () => {
  const run = createOn([{ number: 4, state: "MERGED" }, { number: 9, state: "MERGED" }], { git: gitCarrying({ bases: [NEWER], holds: { "head-4": [NEWER] } }), heads: { 4: "head-4", 9: "head-9" } });
  assert.equal(run.code, 0, run.refused);
  assert.equal(run.sent.length, 1);
  assert.match(run.said, /pull request #9 of `admin\/a11-1-lower` has merged/);
});

test("HEY-601: of two merge bases, one unmerged refuses", () => {
  const run = createOn(MERGED_7, { git: gitCarrying({ bases: [BASE_SHA, NEWER], holds: { "origin/main": [BASE_SHA] } }) });
  refusedAndUnsent(run);
  assert.match(run.refused, /carries cafe456/);
});

test("HEY-601: with the branch's ref gone the recorded commit decides", () => {
  assert.equal(createOn(MERGED_7, { git: gitCarrying({ holds: { HEAD: [BASE_SHA], "head-7": [BASE_SHA] } }), heads: { 7: "head-7" } }).code, 0);
  refusedAndUnsent(createOn(MERGED_7, { git: gitCarrying({ holds: { HEAD: [BASE_SHA] } }), heads: { 7: "head-7" } }));
});

/** The tree of {@link gitWithBaseMerged}, given `commandArguments`, whose only ref is another branch under the base's name. */
const gitWithOtherRef: GitSync = (commandArguments) => (commandArguments[0] === "for-each-ref" ? `${BASE_REF}/other` : gitWithBaseMerged(commandArguments));

test("HEY-601: with the branch's ref gone, a recorded commit the tree no longer holds does not refuse it", () => {
  const run = createOn(MERGED_7, { git: gitCarrying({ holds: {} }) });
  assert.equal(run.code, 0, run.refused);
  assert.equal(run.sent.length, 1);
});

test("HEY-601: the refusal fetches every merged head, names the newest, and says what to do with a rewritten commit", () => {
  const run = createOn([{ number: 4, state: "MERGED" }, { number: 9, state: "MERGED" }], { git: gitCarrying({ bases: [NEWER], holds: {} }) });
  refusedAndUnsent(run);
  assert.match(run.refused, /whose pull request #9 has merged/);
  assert.match(run.refused, /`git fetch origin pull\/9\/head pull\/4\/head`/);
  assert.match(run.refused, /rewritten before it merged.*rebuild your branch from `origin\/main` with only your own commits/);
});

test("HEY-601: a ref under the branch's name is another branch, so the recorded commit decides", () => {
  assert.equal(createOn(MERGED_7, { git: gitWithOtherRef }).code, 0);
});

test("HEY-601: an uncovered commit passes with a note only for a pull request closed after every merged one", () => {
  const git = gitCarrying({ bases: [NEWER], holds: {} });
  const newer = createOn([{ number: 7, state: "MERGED" }, { number: 8, state: "CLOSED" }], { git });
  assert.equal(newer.code, 0, newer.refused);
  assert.match(newer.said, /pull request #8 of `admin\/a11-1-lower` was closed without merging/);
  refusedAndUnsent(createOn([{ number: 6, state: "CLOSED" }, { number: 7, state: "MERGED" }], { git }));
});

test("HEY-601: with no pull request, a carried commit off the default branch refuses though the recorded one is on it", () => {
  const run = createOn([], { git: gitCarrying({ bases: [NEWER], holds: { "origin/main": [BASE_SHA] } }) });
  refusedAndUnsent(run);
  assert.match(run.refused, /which has no pull request, and cafe456 is not on origin\/main/);
});

test("HEY-601: with no pull request, an unmerged recorded commit refuses though the carried one has merged", () => {
  const run = createOn([], { git: gitCarrying({ bases: [NEWER], holds: { "origin/main": [NEWER] } }) });
  refusedAndUnsent(run);
  assert.match(run.refused, /feed123 is not on origin\/main/);
});

test("HEY-601: a head, a ref list or a merge base that cannot be read refuses", () => {
  const unmerged = gitCarrying({ bases: [NEWER], holds: {} });
  const { stackBase } = baseWith(MERGED_7);
  const unreadHead = open(["--body", BODY], { ticket: ticket({ stackBase: { ...stackBase, head: () => { throw new Error("HTTP 502"); } } }), git: unmerged });
  refusedAndUnsent(unreadHead);
  assert.match(unreadHead.refused, /could not read what has merged of.*\(HTTP 502\)/);
  for (const command of ["for-each-ref", "merge-base"]) assertUnreadRefuses(command);
});

/**
 * A create whose `git` fails `command` is refused as unread.
 * @param command the git subcommand that fails
 */
function assertUnreadRefuses(command: string): void {
  const run = createOn(MERGED_7, { git: (commandArguments) => {
    if (commandArguments[0] === command) throw new Error(`${command} failed`);
    return gitCarrying({ bases: [NEWER], holds: {} })(commandArguments);
  } });
  refusedAndUnsent(run);
  assert.ok(run.refused.includes("could not read what has merged of"), run.refused);
  assert.ok(run.refused.includes(`(${command} failed)`), run.refused);
}

/**
 * A `create` on a tree built on a base with the pull requests `found`, and the reads made of them.
 * @param found the pull requests of the base branch
 * @param tree what the create is read with
 * @param tree.git the tree's git, where the recorded commit is not on the default branch unless given
 * @param tree.heads the head of each pull request, by number
 */
function createOn(found: PullState[], { git = gitWithBaseUnmerged, heads = {} }: CreateOnTree = {}) {
  const { stackBase, asked, headAsked } = baseWith(found, heads);
  return { ...open(["--body", BODY], { ticket: ticket({ stackBase }), git }), asked, headAsked };
}
