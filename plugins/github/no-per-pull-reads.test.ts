import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const FOLDER = new URL(".", import.meta.url).pathname;

/** What reads a pull request by itself: `gh pr view|list|diff`, a GraphQL query for one pull request by its number, the REST read of `pulls/<n>`, and the read of a pull request's head ref. */
const PER_PULL_READ = /"pr",\s*"(?:view|list|diff)"|pullRequest\(number|\/pulls\/\$\{|refs\/pull\/\$\{/;

/**
 * The modules that may read a pull request by themselves, each with its reason. A write is not a read and needs no line here, and an entry that no longer reads a pull request fails the test.
 * A pull request's state is read once per repository per sweep (`pulls/pull-snapshot.ts`), and every reader reads it from there. What is named here reads a pull request by itself and cannot be the snapshot's:
 * the snapshot itself, the head's file behind `PullSnapshots.headHoldsMergeBot`, a merged pull request's diff (content, not state), and the operations the board makes on an event, not on every sweep, which a snapshot of the whole repository cannot serve.
 */
const ALLOWED: Readonly<Record<string, string>> = {
  "merge-flow/merge-queue/arm-state.ts": "`holdFromQueue`, done on an event (HEY-305): whether the pull request is armed or queued, read before it is disarmed and again after, which a snapshot taken before the writes cannot answer",
  "pulls/pull-snapshot/queries.ts": "the snapshot: the one query per repository, and the read by number of a pull request that is not open or was opened since, remembered",
  "merge-flow/merge-flow/merge-bot.ts": "the merge bot's file on a head (`refs/pull/<n>/head`), asked through `PullSnapshots.headHoldsMergeBot`, which asks once per head",
  "pulls/merged-findings.ts": "the diff of a merged pull request: the REST read of `pulls/<n>` asked for a diff, through the conditional reads, so it costs nothing after the first (a diff is content, not state, and is not in a snapshot)",
  "pulls/pull-merge.ts": "`readPullMerge` (HEY-171), done on an event: one `gh pr view` for the state, the merge time and the merge commit of a finished run's pull request, at most every ten minutes for each pull request and once for each merge the run log holds, where the snapshot holds neither the time nor the commit",
  "pulls/set-draft.ts": "`setDraft` (HEY-561), done on an event: one `gh pr view` for the draft state right after it was changed, which a snapshot taken before the write cannot answer",
  "pulls/pull-notice.ts": "`setPullNotice` (HEY-679), done on an event: one `gh pr view` for the comments when what a held pull request waits for changes, to edit the notice already there; the snapshot holds no comment's id",
  "pulls/past-pull.ts": "`pastPullOf` (HEY-637), asked by `atomaut eval capture`, a command a person runs on a finished ticket: its commits, diff and comments, once, which no snapshot holds",
  "closed-work.ts": "`readClosedWork`, done on an event: read once for a pull request that was closed",
  "stack/stack-merge.ts": "`stackMergeFactsOf`, done on an event: read for the approved and green pull requests of a stack",
  "merge-flow/equal-patch-approval.ts": "`readEqualPatchApproval` (A11-482), done on an event: read only for a settled head with no review whose reviewer's approval sits at another commit, once per head when it answers and at most every five minutes when it cannot (its reviews, base and diffs are not in a snapshot)",
  "stack/stack-retarget/base-reads.ts": "`sweepRetargets`, done on an event: read for the finished runs stacked on a blocker's branch",
  "stack/stack-live-check.ts": "the live check of the stacked retarget, a command a person runs on a real repository, which reads back the pull requests it just made",
};

/** What changes a pull request or sends a method: a line that has it is a write. */
const WRITE = /"-X"|"--method"|"(?:edit|close|merge|create|comment)"/;

/**
 * The source modules of the plugin outside `rows/`, as paths relative to the plugin: not tests, not fixtures, not shell.
 * @param directory the folder to walk, the plugin's own by default
 * @param prefix the path of `dir` relative to the plugin, with a trailing slash
 */
function modules(directory = FOLDER, prefix = ""): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isDirectory()) return entry.name === "rows" || entry.name === "node_modules" ? [] : modules(join(directory, entry.name), `${prefix}${entry.name}/`);
    return entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts") && entry.name !== "pull-snapshot-fixture.ts" ? `${prefix}${entry.name}` : [];
  });
}

const textOf = (path: string): string => readFileSync(join(FOLDER, path), "utf8");

/**
 * The lines of a module that read a pull request by itself: those that match {@link PER_PULL_READ} and are no write.
 * @param path the module's path relative to the plugin
 */
const readingLines = (path: string): string[] => textOf(path).split("\n").filter((line) => PER_PULL_READ.test(line) && !WRITE.test(line));

test("A11-365: no module outside the snapshot reads a pull request by itself", () => {
  const files = modules();
  assert.ok(files.length > 30, "POSITIVE CONTROL: the walk found the plugin's modules");
  const reading = files.filter((file) => readingLines(file).length > 0);
  assert.deepEqual(reading.filter((file) => !Object.hasOwn(ALLOWED, file)), [], "a module that reads a pull request by number or lists them reads it from the snapshot (`PullSnapshots`) instead");
});

test("A11-365: each module named as allowed still reads a pull request that way, so the list holds only what it has a reason for", () => {
  for (const file of Object.keys(ALLOWED)) assert.ok(readingLines(file).length > 0, `${file} no longer reads a pull request by itself: take it off the list`);
});

test("A11-365: the readers of a pull request are the snapshot's: each takes `PullSnapshots` and none asks `gh` for a pull request", () => {
  for (const file of ["reviews/reviews.ts", "pulls/pull-feedback.ts", "pulls/pull-feedback/changed-files.ts", "reviews/replies.ts", "pulls/open-pulls.ts", "pulls/dependency-pulls.ts", "pulls/merged-findings.ts"]) {
    assert.match(textOf(file), /PullSnapshots/, `${file} reads from the snapshots`);
    assert.doesNotMatch(textOf(file), /readHeadHoldsMergeBot/, `${file} asks the head's file through the snapshots, which ask it once`);
  }
  assert.deepEqual(readingLines("code-host/code-host.ts"), [], "and the code host makes no read of a pull request of its own");
});

test("A11-365: row mode's call sites that read a pull request by itself are held at their number, which only falls", () => {
  const directory = join(FOLDER, "rows");
  const sites = readdirSync(directory, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
    .reduce((count, name) => count + readFileSync(join(directory, name), "utf8").split("\n").filter((line) => PER_PULL_READ.test(line)).length, 0);
  const BASELINE = 70;
  assert.ok(sites <= BASELINE, `row mode reads a pull request by itself at ${sites} sites, up from ${BASELINE}: read it from the snapshot (plugins/github/pulls/pull-snapshot.ts) or from the list the caller already has`);
  assert.ok(sites >= BASELINE - 10, `row mode is down to ${sites} sites from ${BASELINE}: lower BASELINE to ${sites} so it cannot grow back`);
});
