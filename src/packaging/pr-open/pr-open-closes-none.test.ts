// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `main` here is handed `claimedRows`, `git`, `run`, `runAcceptance` and `prHead` as seams, so nothing reaches the real `gh`
/**
 * This is its own file because the token-less acceptance job refuses the coverage of `pr-open.test.ts`.
 * Claim records come from the real writer, `claimRecordComment`, so a change to the record's format reaches this test rather than a hand-copied string.
 */
import { test, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { main, EXIT_NOTHING_SENT } from "../../pulls/pr-open.ts";
import { claimRecordComment } from "../../row-claim-program.ts";
import { REPO } from "../../project/project-identity.ts";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { lookupClaimedRowsOfTrackers, type ClaimedRow, type ClaimedRows } from "../../closes-mismatch-check-program.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { Drive, DriveOptions } from "./pr-open-closes-none.types.ts";

beforeEach(() => substituteCodeHost(createFakeCodeHost()));
afterEach(() => forgetActivation());

const BRANCH = "agent/a-pull-request-that-agent-org-744";
const OTHER = homeProjectDeclaration().tracker.map((tracker) => tracker.repo).find((repository) => repository !== REPO) ?? "a11ign/agent-org";
const ACCEPTANCE_FILE = ".acceptance/agent~a-pull-request-that-agent-org-744.md";

const claim = () => ({ body: claimRecordComment({ session: "worker-agent-org-744", branch: BRANCH, worktree: "../wt" }),
  createdAt: "2026-10-10T09:00:00Z", author: { login: "a11ign-ai-workers" } });
const rowOf = (repository: string, number: number): ClaimedRow => ({ number, repo: repository, comments: [claim()], unreadable: false });

const NONE_BODY = "## Acceptance\n\nnode -e \"process.exit(0)\"\n\nCloses: none -- the live reading is a later step\nMutation: none -- these tests drive the claimed-row step\n";
const CLOSES_BODY = NONE_BODY.replace("Closes: none -- the live reading is a later step", () => `Closes ${OTHER}#744`);

/**
 * `main` with every seam injected; `options.trackers` maps a tracker's repository to its rows, or `null` for one that cannot be read.
 * @param body the pull request body under test
 * @param options what the drive is set up with
 * @param options.trackers the open claimed rows of each tracker's repository, or null for one that cannot be read
 * @param options.branch the branch the pull request is opened from
 * @param options.wired whether the claimedRows seam is given to main
 */
function drive(body: string, { trackers, branch = BRANCH, wired = true }: DriveOptions): Drive {
  const sent: string[][] = [];
  const asked: string[] = [];
  const out: string[] = [];
  const error: string[] = [];
  let acceptance = 0;
  const claimedRows = (prRepository: string): ClaimedRows => {
    asked.push(prRepository);
    return lookupClaimedRowsOfTrackers(Object.keys(trackers), (repository) => trackers[repository]);
  };
  const code = main(["create", "--draft", "--body", `${body}\nDraft-because: a test of the wrapper, not a review\n`], {
    run: (arguments_: string[]) => { if (!arguments_.includes("--add-label")) sent.push(arguments_); },
    git: (arguments_: string[]) => {
      if (arguments_[0] === "diff") return ([arguments_.includes("--diff-filter=A") ? ACCEPTANCE_FILE : "src/row-file.ts"]).join("\0");
      if (arguments_[0] === "remote") return `git@github.com:${REPO}.git`;
      if (arguments_.includes("--abbrev-ref")) return branch;
      if (arguments_.includes("--short")) return "abc1234";
      return "deadbeef";
    },
    prHead: () => ({ ref: branch, oid: "deadbeef" }),
    runAcceptance: () => { acceptance += 1; return 0; },
    readFile: () => body,
    owner: () => "ceo",
    login: () => "a11ign-ai-workers",
    ...(wired ? { claimedRows } : {}),
    out: (line: string) => { out.push(line); },
    err: (line: string) => { error.push(line); },
  });
  return { code, sent, acceptance, asked, out: out.join(""), err: error.join("") };
}

const BOTH = { [REPO]: [] as ClaimedRow[], [OTHER]: [rowOf(OTHER, 744)] };

test("#744 positive control: `Closes: none` on a branch a claim of the OTHER tracker names is REFUSED at the command, and nothing is sent", () => {
  const result = drive(NONE_BODY, { trackers: BOTH });
  assert.equal(result.code, EXIT_NOTHING_SENT);
  assert.deepEqual(result.sent, [], "nothing was sent to GitHub");
  assert.equal(result.acceptance, 0, "refused BEFORE the Acceptance ran");
  assert.ok(result.err.includes(`claimed branch of open row ${OTHER}#744`), result.err);
  assert.ok(result.err.includes(`declare \`Closes ${OTHER}#744\``), "the remedy names the row in full");
  assert.match(result.err, /file what remains \(a live reading, a decision, a later step\) as its own row/);
});

test("#744: the same branch declaring `Closes <row>` is not refused, and asks nothing", () => {
  const result = drive(CLOSES_BODY, { trackers: BOTH });
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.asked, [], "a body that is not `none` costs no read");
});

test("#744 negative control: `Closes: none` on a branch no claim names is accepted with its `-- <reason>`: a PR that finishes no row is not stopped", () => {
  const result = drive(NONE_BODY, { trackers: BOTH, branch: "dependabot/pnpm/yaml-2.8.0" });
  assert.equal(result.code, 0, result.err);
  assert.equal(result.asked.length, 1, "the claim records were asked");
  assert.ok(result.sent.some((arguments_) => arguments_[1] === "create"), "and the pull request was sent");
});

test("#744: an unreadable tracker is `could not tell`, named and never `no claim` -- and a match in a readable one still refuses", () => {
  const unread = drive(NONE_BODY, { trackers: { [REPO]: [], [OTHER]: null }, branch: "agent/an-unrelated-change-9" });
  assert.equal(unread.code, 0, unread.err);
  assert.ok(unread.out.includes(`could not read the open claimed rows of ${OTHER}`), unread.out);
  assert.match(unread.out, /UNCHECKED/);
  const match = drive(NONE_BODY, { trackers: { [REPO]: [rowOf(REPO, 4770)], [OTHER]: null } });
  assert.equal(match.code, EXIT_NOTHING_SENT);
  assert.ok(match.err.includes("claimed branch of open row #4770") || match.err.includes(`${REPO}#4770`), match.err);
});

test("#744: with no `claimedRows` wired (every direct caller of `main`) the step is off and nothing is read", () => {
  const result = drive(NONE_BODY, { trackers: BOTH, wired: false });
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.asked, []);
});
