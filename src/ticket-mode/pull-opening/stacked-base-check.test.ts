import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import type { PullState } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeTracker, fakeTicket } from "../../plugins/fakes/tracker.ts";
import { defaultBranchPulls } from "../../pr-open/git-and-row-reads.ts";
import { REPO } from "../../project/project-identity.ts";
import { EXIT_NOTHING_SENT, main } from "../../pulls/pr-open.ts";
import { clearedRunFolder } from "../pool-prepare/pool-prepare.ts";
import { parseTicketSettings } from "../settings/settings-parse.ts";
import { readStackBase, stackBaseFile, writeStackBase } from "../stacked-pulls/stack-rebase/stack-base-file.ts";
import type { GitSync } from "./index.types.ts";
import { readTicketContext } from "./pr-open-ticket.ts";
import { BODY, BRANCH, gitFor, KEY, open, ticket, TREE } from "./pr-open-ticket-fixture.ts";
import type { BranchPullsReader, StackedBase } from "./stacked-base-check.types.ts";

const BASE_BRANCH = "admin/a11-1-lower";
const BASE_SHA = "feed123";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

/** The `git` of {@link gitFor}, given `commandArguments`, where the recorded commit is on `origin/main`. */
const gitWithBaseMerged: GitSync = (commandArguments) => {
  if (commandArguments[0] !== "merge-base") return gitFor()(commandArguments);
  assert.deepEqual(commandArguments, ["merge-base", "--is-ancestor", BASE_SHA, "origin/main"]);
  return "";
};

/** The `git` of {@link gitFor}, given `commandArguments`, where the recorded commit is not on `origin/main`, or cannot be read. */
const gitWithBaseUnmerged: GitSync = (commandArguments) => {
  if (commandArguments[0] === "merge-base") throw new Error("exit 1");
  return gitFor()(commandArguments);
};

/** A reader for a test that never reads. */
const unused: BranchPullsReader = () => [];

/**
 * A `create` on a tree built on a base with the pull requests `found`, and the reads made of them.
 * @param found the pull requests of the base branch
 * @param git the tree's git, where the recorded commit is not on the default branch unless given
 */
function createOn(found: PullState[], git: GitSync = gitWithBaseUnmerged) {
  const { stackBase, asked } = baseWith(found);
  return { ...open(["--body", BODY], { ticket: ticket({ stackBase }), git }), asked };
}

/**
 * A recorded base whose branch has the pull requests `found`, and the reads made of it.
 * @param found the pull requests of the branch
 */
function baseWith(found: PullState[]) {
  const asked: string[][] = [];
  const stackBase: StackedBase = { branch: BASE_BRANCH, sha: BASE_SHA, pulls: (repository, branch) => { asked.push([repository, branch]); return found; } };
  return { stackBase, asked };
}

const refusedAndUnsent = (run: ReturnType<typeof open>) => {
  assert.equal(run.code, EXIT_NOTHING_SENT);
  assert.deepEqual(run.sent, [], "nothing reached GitHub");
};

test("HEY-567: a create is refused while a pull request of the base branch is open, with what to wait on, even beside a merged one", () => {
  const run = createOn([{ number: 6, state: "MERGED" }, { number: 7, state: "OPEN" }], gitWithBaseMerged);
  refusedAndUnsent(run);
  assert.match(run.refused, /built on `admin\/a11-1-lower`, whose pull request #7 is still open/);
  assert.match(run.refused, /would carry that unreviewed work/);
  assert.match(run.refused, /git push -u origin HEAD/);
  assert.ok(run.refused.includes(`"waitingOn": [{ "pullRequest": "https://github.com/${REPO}/pull/7", "until": "merged" }]`), run.refused);
  assert.match(run.refused, /git merge FETCH_HEAD.*merge `origin\/<the repository's default branch>`\. Then run pr:open again/);
  assert.deepEqual(run.asked, [[REPO, BASE_BRANCH]], "the repository is the tree's origin");
});

test("HEY-567: a create is sent once the base has merged, with its one acceptance file, closed pull requests or not", () => {
  const run = createOn([{ number: 5, state: "CLOSED" }, { number: 7, state: "MERGED" }]);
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
  const run = createOn([], gitWithBaseMerged);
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
  const unreadable: StackedBase = { branch: BASE_BRANCH, sha: BASE_SHA, pulls: () => { throw new Error("HTTP 502\nmore"); } };
  const failed = open(["--body", BODY], { ticket: ticket({ stackBase: unreadable }) });
  refusedAndUnsent(failed);
  assert.match(failed.refused, /could not read the pull requests of `admin\/a11-1-lower`.*\(HTTP 502\).*Run pr:open again/);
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
  const { stackBase, asked } = baseWith([{ number: 7, state: "MERGED" }]);
  open(["--body", BODY, ...flag], { ticket: ticket({ stackBase }) });
  return asked;
}

test("HEY-567: the repository asked is the one --repo, or -R, names", () => {
  for (const flag of [["--repo", "o/other"], ["--repo=o/other"], ["-R", "o/other"]]) assert.deepEqual(askedWith(flag), [["o/other", BASE_BRANCH]], flag.join(" "));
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
  assert.deepEqual(await carried(), { branch: BASE_BRANCH, sha: BASE_SHA, pulls: unused });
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
