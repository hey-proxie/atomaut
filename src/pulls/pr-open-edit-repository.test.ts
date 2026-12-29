/** HEY-593: `pr:open edit` is of the repository of the checkout it is run in, and a number of another branch's pull request is refused with both named. */
import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";

import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { defaultBranchPulls } from "../pr-open/git-and-row-reads.ts";
import { REPO } from "../project/project-identity.ts";
import { BODY, BRANCH, gitFor, KEY, ticket } from "../ticket-mode/pull-opening/pr-open-ticket-fixture.ts";
import type { BranchPullsReader } from "../ticket-mode/pull-opening/stacked-base-check.types.ts";
import { EXIT_NOTHING_SENT, main, runFromCli } from "./pr-open.ts";
import type { MainOptions } from "./pr-open.types.ts";
import type { EditOverrides } from "./pr-open-edit-repository.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const SECOND = "example/second";

/** The fixture's tree on `branch`, whose `origin` is `url`; a null one cannot be read. */
const gitAt = (url: string | null, branch = BRANCH) => (commandArguments: string[]) => {
  if (commandArguments[0] !== "remote") return gitFor({ branch })(commandArguments);
  if (url === null) throw new Error("fatal: not a git repository");
  return url;
};
const IN_SECOND = gitAt(`https://github.com/${SECOND}.git`);

/** What the fake code host is handed for the edit with `flags` after the body. */
const sentArguments = (flags: readonly string[]) => [["fake-pull-write", "edit", "7", "--body", BODY, ...flags]];

test("HEY-593: with no `--repo`, the head, the state and the send are of the checkout's own repository", () => {
  const result = edit();
  assert.equal(result.code, 0, result.refused);
  assert.deepEqual(result.reads, [`head ${SECOND}`, `state ${SECOND}`]);
  assert.deepEqual(result.sent, sentArguments(["--repo", SECOND]));
});

for (const flags of [["--repo", "example/named"], ["--repo=example/named"]]) {
  test(`HEY-593: \`${flags.join(" ")}\` wins over the checkout's repository, and is sent as given`, () => {
    const result = edit({ flags });
    assert.equal(result.code, 0, result.refused);
    assert.deepEqual(result.reads, ["head example/named", "state example/named"]);
    assert.deepEqual(result.sent, sentArguments(flags));
  });
}

const SHORT_FORMS: [string, string[]][] = [
  ["-R X", ["-R", "example/named"]],
  ["-R=X", ["-R=example/named"]],
  ["-RX", ["-Rexample/named"]],
  ["-R with the host", ["-R", "github.com/example/named"]],
  ["-R with a whole address", ["-R", "https://GitHub.com/example/named"]],
  ["the last of two -R", ["-R", "example/first", "-R", "example/named"]],
  ["--repo beside a later -R", ["--repo", "example/named", "-R", "example/other"]],
  ["--repo= after an earlier -R", ["-Rexample/other", "--repo=example/named"]],
  ["the last of two --repo", ["--repo", "example/first", "--repo", "example/named"]],
];

for (const [name, flags] of SHORT_FORMS) {
  test(`HEY-593: ${name} reads and sends one repository, named as \`--repo\``, () => {
    const result = edit({ flags });
    assert.equal(result.code, 0, result.refused);
    assert.deepEqual(result.reads, ["head example/named", "state example/named"]);
    assert.deepEqual(result.sent, sentArguments(["--repo", "example/named"]));
  });
}

for (const flag of ["--title", "-t"]) {
  test(`HEY-593: a title after \`${flag}\` that starts like a repository flag stays the title`, () => {
    const result = edit({ flags: [flag, "-Rework"] });
    assert.equal(result.code, 0, result.refused);
    assert.deepEqual(result.sent, sentArguments([flag, "-Rework", "--repo", SECOND]));
  });
}

test("HEY-593: a body that starts like a repository flag stays the body", () => {
  const body = `-Rework of the edit\n${BODY}`;
  const result = edit({ body });
  assert.equal(result.code, 0, result.refused);
  assert.deepEqual(result.sent, [["fake-pull-write", "edit", "7", "--body", body, "--repo", SECOND]]);
});

test("HEY-593: a trailing `-R` with no value does not unname the repository named before it", () => {
  const result = edit({ flags: ["-R", "example/named", "-R"] });
  assert.deepEqual(result.reads, ["head example/named", "state example/named"]);
  assert.deepEqual(result.sent, sentArguments(["-R", "--repo", "example/named"]), result.refused);
});

test("HEY-593: a trailing `-R` with no value is left for `gh` to answer", () => {
  const result = edit({ flags: ["-R"] });
  assert.deepEqual(result.sent, sentArguments(["-R", "--repo", SECOND]), result.refused);
});

for (const url of [`git@github.com:${REPO}.git`, `https://github.com/${REPO.toUpperCase()}.git`]) {
  test(`HEY-593: an edit in the project's own checkout (${url}) sends the arguments it was given`, () => {
    const result = edit({ git: gitAt(url) });
    assert.equal(result.code, 0, result.refused);
    assert.deepEqual(result.reads, [`head ${REPO}`, `state ${REPO}`]);
    assert.deepEqual(result.sent, sentArguments([]));
  });
}

/** Asserts that `result` is the refusal of an edit whose repository cannot be said: nothing was read or sent. */
function assertRefusedUnread(result: ReturnType<typeof edit>): void {
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.refused, /no `--repo` was given, and this directory's `origin` names no GitHub repository \(or it is no checkout\)/);
  assert.match(result.refused, /pull request's worktree, or pass `--repo <owner\/name>`\. Nothing was sent to GitHub \(HEY-593\)\.\n$/);
  assert.deepEqual([result.reads, result.sent], [[], []]);
}

/**
 * `edit 7` of a merged pull request through `main`, with `flags` after the body: what it read, sent and refused.
 * @param over further arguments of the edit, the tree, the named pull request's head branch and commit, the branch's pull requests and the body
 */
function edit(over: EditOverrides = {}) {
  const { flags = [], git = IN_SECOND, ref = BRANCH, oid = "abc1234", branchPulls, body = BODY } = over;
  const sent: string[][] = [];
  const refused: string[] = [];
  const reads: string[] = [];
  const code = main({ argv: ["edit", "7", "--body", body, ...flags], dependencies: {
    ticket: ticket(), git, prHead: (repository) => { reads.push(`head ${repository}`); return { ref, oid }; },
    pullState: (repository) => { reads.push(`state ${repository}`); return "MERGED"; }, branchPulls,
    run: (argv) => { sent.push(argv); }, rootFiles: new Set<string>(), lanes: { lanes: [] }, out: () => {}, err: (line) => { refused.push(line); },
  } });
  return { code, sent, reads, refused: refused.join("") };
}

const ORIGIN_FORMS = [`ssh://git@ssh.github.com:443/${SECOND}.git`, `https://github.com/${SECOND}/`, `git@GitHub.com:${SECOND}.git`];

for (const url of ORIGIN_FORMS) {
  test(`HEY-593: an origin written ${url} names its repository`, () => {
    const result = edit({ git: gitAt(url) });
    assert.equal(result.code, 0, result.refused);
    assert.deepEqual(result.sent, sentArguments(["--repo", SECOND]));
  });
}

test("HEY-593: a repository whose owner is all digits is not read as a port", () => {
  const result = edit({ git: gitAt("git@github.com:443/second.git") });
  assert.deepEqual(result.sent, sentArguments(["--repo", "443/second"]), result.refused);
});

const NO_REPOSITORY: [string, string | null][] = [["no checkout", null], ["an origin that is not on GitHub", "/srv/git/second.git"]];

for (const [name, url] of NO_REPOSITORY) {
  for (const flags of [[], ["--hold", "a later release"]]) {
    test(`HEY-593: with ${name} and no \`--repo\`, the edit ${flags.join(" ")} is refused with what to do, and GitHub is not read`, () => {
      assertRefusedUnread(edit({ flags, git: gitAt(url) }));
    });
  }
}

/** A reader of a branch's pull requests that answers `pulls` and keeps what it was asked. */
const readerOf = (pulls: ReturnType<BranchPullsReader>) => {
  const asked: string[][] = [];
  const branchPulls: BranchPullsReader = (repository, branch) => { asked.push([repository, branch]); return pulls; };
  return { asked, branchPulls };
};
const OTHER_BRANCH = "admin/other";

test("HEY-593: a number of another branch's pull request is refused, naming it and this branch's own open one", () => {
  const { asked, branchPulls } = readerOf([{ number: 3, state: "MERGED" }, { number: 4, state: "CLOSED" }, { number: 9, state: "OPEN" }]);
  const result = edit({ ref: OTHER_BRANCH, branchPulls });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.match(result.refused, new RegExp(`PR #7's head is \`${OTHER_BRANCH}\``));
  assert.ok(result.refused.includes(`\`${BRANCH}\`'s own pull request in ${SECOND} is #9: run \`pr:open edit 9\`. `), result.refused);
  assert.deepEqual(asked, [[SECOND, BRANCH]]);
  assert.deepEqual(result.sent, []);
});

test("HEY-593: with no open pull request of this branch, the refusal says so", () => {
  const { branchPulls } = readerOf([{ number: 3, state: "MERGED" }]);
  const result = edit({ ref: OTHER_BRANCH, branchPulls });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.ok(result.refused.includes(`\`${BRANCH}\` has no open pull request in ${SECOND}. `), result.refused);
  assert.doesNotMatch(result.refused, /#3/);
});

test("HEY-593: a failed read of this branch's pull request is said with its first line, and the edit is still refused", () => {
  const result = edit({ ref: OTHER_BRANCH, branchPulls: () => { throw new Error("HTTP 502\nmore"); } });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.ok(result.refused.includes(`\`${BRANCH}\`'s own pull request in ${SECOND} could not be read (HTTP 502). `), result.refused);
  assert.doesNotMatch(result.refused, /more/);
  assert.deepEqual(result.sent, []);
});

test("HEY-593: with no reader of the branch's pull requests, the refusal says nothing of them", () => {
  const result = edit({ ref: OTHER_BRANCH });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.doesNotMatch(result.refused, /own pull request|no open pull request/);
});

const NO_READ: [string, EditOverrides][] = [
  ["an edit that passes", {}],
  ["the right branch at another commit", { oid: "def5678" }],
  ["a detached HEAD", { git: gitAt(`https://github.com/${SECOND}.git`, "HEAD"), ref: OTHER_BRANCH }],
  ["a branch git cannot read", { git: gitAt(`https://github.com/${SECOND}.git`, ""), ref: OTHER_BRANCH }],
];

for (const [name, over] of NO_READ) {
  test(`HEY-593: ${name} reads no pull request of the branch`, () => {
    const { asked, branchPulls } = readerOf([{ number: 9, state: "OPEN" }]);
    const result = edit({ ...over, branchPulls });
    assert.deepEqual(asked, [], result.refused);
    assert.doesNotMatch(result.refused, /own pull request|no open pull request/);
  });
}

for (const [name, environment] of [["a ticket run", { ATOMAUT_TICKET: KEY }], ["a row", {}]] as const) {
  test(`HEY-593: the CLI entry of ${name} hands \`main\` the reader of a branch's pull requests`, async () => {
    const given: MainOptions[] = [];
    await runFromCli(environment, { run: (options) => { given.push(options); return 0; }, readTicket: async () => ticket() });
    assert.equal(given[0]?.dependencies?.branchPulls, defaultBranchPulls);
  });
}
