// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker, the worker, the tests and the reviewer are `RunEvalDependencies` fakes; `git` and the stand-ins are real, against local repositories in temporary directories
/**
 * The eval on real git and the real stand-in programs: the worker's worktree, its push, its pull request and its pre-PR review. The decisions are in `run-eval.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { barMain, evaluateTicket, main, type StoreOptions } from "./run-eval.ts";
import type { EndToEndOverrides, WorldCalls } from "./run-eval.types.ts";
import type { RunEvalDependencies } from "./run-eval.types.ts";
import { buildSource, runShellWorker } from "../run-eval/shell-worker-fixture.ts";
import { LOCAL_REVIEW_TOKENS_FILE } from "../run-eval/local-review.ts";
import { runPath, storeRun } from "../run-eval/store.ts";
import type { StoredRun } from "../run-eval/store.types.ts";
import { SCHEMA } from "../ticket-mode/config-schema/config-schema.ts";
import { ATTEMPTS_FILE, PULL_BODY_FILE } from "../run-eval/sandbox.ts";
import type { Git } from "../run-eval/sandbox.types.ts";
import type { EvalEntry } from "../run-eval/set.types.ts";
import { DEFAULT_KEYWORDS, type Ticket } from "../ticket-mode/ticket-source/source.ts";

const git: Git = (arguments_, cwd) => fixtureGit(cwd, ...arguments_);
const TICKET: Ticket = { key: "A11-1", title: "Fix the thing", description: "It works.", url: "https://linear.app/a11ign/issue/A11-1", branch: "admin/a11-1-fix",
  status: "Done", statusOrder: 0, team: "A11", project: null, priority: 2, parent: null };

/** What the worker does: make its worktree with the brief's command, write `files`, commit, push and open a pull request, all through the offline environment. */
const WORKS = (files: Record<string, string>) => [
  "eval-worktree agent-org >/dev/null", "cd agent-org",
  ...Object.entries(files).map(([file, text]) => `printf '%s' '${text}' > ${file}`),
  "git add --all", "git -c user.name=w -c user.email=w@example.invalid commit --quiet -m work", "git push --quiet origin HEAD",
  String.raw`printf 'Closes A11-1\n' > ../body.md`, "gh pr create --title 'fix: the thing' --body-file ../body.md >/dev/null",
].join(" && ");

/** The pre-PR review's program: it appends a review of 1,234 tokens to the record its stand-in names, as `scripts/eval-review-local.ts` does through `countingReview`, and is convinced. */
const FAKE_REVIEWER = ["sh", "-c", String.raw`while [ $# -gt 0 ]; do [ "$1" = --record ] && record="$2"; shift; done; printf 'started\n1234\n' >> "$record/${LOCAL_REVIEW_TOKENS_FILE}"`, "fake-reviewer"];


/** The one source repository the cases share, built once and copied. */
const sources = copiedRepository("run-eval-source-", (root) => {
  const source = join(root, "source");
  return { source, ...buildSource(source, "world") };
});

/** A source repository with the base and the merged answer, and fakes for everything the eval reads and runs. `over` replaces any of them. */
function world(over: EndToEndOverrides = {}) {
  const root = temporaryDirectory("run-eval-test-");
  const { source, baseSha, merged } = sources();
  let clock = 1_000;
  const calls: WorldCalls = { work: [], tests: [], reviews: [] };
  const dependencies: RunEvalDependencies = {
    readTicket: async (_key, directory) => {
      writeFileSync(join(directory, "plan.md"), "# The plan\n");
      return { ticket: TICKET, attachments: [join(directory, "plan.md")], parent: null };
    },
    readMergedDiff: () => merged,
    sourceOf: () => source,
    git,
    work: async (options) => {
      calls.work.push(options);
      clock += 90_000;
      runShellWorker(over.worker ?? WORKS({ "a.ts": "one\ntwo\n", "extra.ts": "creep\n" }), options);
      return JSON.stringify({ type: "result", modelUsage: { opus: { inputTokens: 100, outputTokens: 50 } } });
    },
    test: async (options) => (calls.tests.push(options), true),
    review: async (options) => (calls.reviews.push(options), "Looks right.\nVERDICT: convinced\n"),
    reviewer: FAKE_REVIEWER,
    host: { plugins: [], drafts: false, prReview: null, localReview: false, lessons: [], keywords: DEFAULT_KEYWORDS, binDir: "/home/x/.local/bin" },
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GH_TOKEN: "must-not-reach-the-worker" },
    now: () => clock,
    ...over,
  };
  const entry: EvalEntry = { repo: "a11ign/agent-org", ticket: "A11-1", baseSha, mergedPr: 7 };
  return { root, deps: dependencies, entry, calls, baseSha };
}

const OPTIONS = (workDirectory: string) => ({ model: "sonnet", effort: "medium", workDir: workDirectory });

/** A sha the fakes run from: what `scripts/run-eval.ts` reads with `git rev-parse HEAD`. */
const SHA = "0d450e9".padEnd(40, "0");
const CLEAN = { sha: SHA, dirty: false };

/**
 * The command's options: the board's model and effort, results stored under `root`, a cap no fake reaches, and the real schema's switches.
 * @param root the folder the results are stored under
 * @param over the options to change
 */
const DEFAULTS = (root: string, over: Partial<StoreOptions> = {}) => ({
  defaults: { model: "opus", effort: "high" }, store: { resultsDir: join(root, "results"), revision: { sha: SHA, dirty: false }, tokenCap: 1_000_000, ...over }, schema: SCHEMA,
});

/**
 * A set of `count` tickets, each the world's one ticket under another key, written to `root/set.json`.
 * @param root the folder the set is written to
 * @param entry the world's one ticket
 * @param count how many tickets the set holds
 */
function setOf(root: string, entry: EvalEntry, count: number): string {
  const path = join(root, "set.json");
  writeFileSync(path, JSON.stringify(Array.from({ length: count }, (_, at) => ({ ...entry, ticket: `A11-${at + 1}` }))));
  return path;
}

const readStored = (path: string): StoredRun => JSON.parse(readFileSync(path, "utf8")) as StoredRun;

/** One line of the outcome log: a ticket run whose worker spent `cacheRead` tokens of cache reads in its reviewed round. */
const outcome = (cacheRead: number) => ({ v: 1, run: "A11-9@1", ticket: "A11-9", model: "opus", effort: "medium", repos: [], labels: [], prs: [], at: 1, final: "ready-pr", needsYou: 0, wallMs: 1, tokens: {},
  rounds: [1, cacheRead].map((read) => ({ startedAt: 0, endedAt: 1, outcome: "reviewed", tokens: { opus: { input: 0, output: 0, cacheRead: read, cacheWrite5m: 0, cacheWrite1h: 0 } } })) });

test("nothing leaves the machine: the push lands in the eval's local origin and the pull request is recorded", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.deepEqual(result.notes, []);
  assert.deepEqual([result.scores.similarity, result.scores.outside, result.scores.verdict, result.scores.tokens], [1 / 2, ["extra.ts"], "convinced", 150], "scored from the real diff of a real worktree");
  assert.deepEqual(calls.tests.map(({ cwd }) => cwd), [join(result.dir, "folder", "agent-org")]);
  assert.equal(git(["log", "-1", "--format=%s", "refs/heads/admin/a11-1-fix"], join(result.dir, "origin.git")).trim(), "work");
  assert.equal(readFileSync(join(result.dir, "record", PULL_BODY_FILE), "utf8"), "# fix: the thing\n\nCloses A11-1\n");
  assert.match(readFileSync(join(result.dir, "record", ATTEMPTS_FILE), "utf8"), /^gh pr create /m);
});

test("with tickets.localReview on, the worker's pre-PR reviews are run by the eval's reviewer and counted with their tokens; a worker that runs none has none (A11-440)", async () => {
  const twice = "eval-worktree agent-org >/dev/null && cd agent-org && eval-review-local && eval-review-local --base main";
  const { root, deps, entry } = world({ worker: twice });
  const on = await evaluateTicket(entry, { ...deps, host: { ...deps.host, localReview: true } }, OPTIONS(root));
  assert.match(readFileSync(join(on.dir, "ticket", "brief.md"), "utf8"), /^5b\. .*eval-review-local/m);
  assert.deepEqual(on.scores.localReviews, { count: 2, tokens: 2468 });
  assert.match(readFileSync(join(on.dir, "record", ATTEMPTS_FILE), "utf8"), /^eval-review-local --base main$/m);
  const offWorld = world();
  const off = await evaluateTicket(offWorld.entry, offWorld.deps, OPTIONS(offWorld.root));
  assert.deepEqual(off.scores.localReviews, { count: 0, tokens: 0 });
});

test("bar reads the stored off and on runs of tickets.localReview and the outcome log, prints the bar, and exits 0 when it is met, 1 when it is missed, 2 when refused (A11-440)", async () => {
  const { root, deps, entry } = world({ worker: `${WORKS({ "a.ts": "one\ntwo\n" })} && eval-review-local` });
  const set = setOf(root, entry, 1);
  const resultsDirectory = join(root, "results");
  assert.equal(await main(["--set", set, "--key", "tickets.localReview=on"], { ...deps, host: { ...deps.host, localReview: true } }, { ...DEFAULTS(root), out: () => {}, workDir: root }), 0);
  const on = readStored(runPath(resultsDirectory, "set", { revision: CLEAN, key: { name: "tickets.localReview", on: true } }));
  storeRun(resultsDirectory, { ...on, key: { name: "tickets.localReview", on: false }, results: on.results.map((result) => ({ ...result, scores: { ...result.scores, verdict: "not convinced" } })) });
  const outcomesFile = join(root, "outcomes.jsonl");
  const bar = (argv: string[]) => {
    let printed = "";
    let said = "";
    return { code: barMain(argv, { resultsDir: resultsDirectory, outcomesFile, out: (text) => (printed += text), err: (text) => (said += text) }), printed, said };
  };
  writeFileSync(outcomesFile, `${JSON.stringify(outcome(1234))}\n`);
  const met = bar(["--set", "set", "0d450e9@tickets.localReview=off", "0d450e9@tickets.localReview=on"]);
  assert.equal(met.code, 0, met.said);
  assert.match(met.printed, /^first-pass verdict: 0 → 1 convinced of 1 \(\+1\): better$/m);
  assert.match(met.printed, /^reviewer tokens of the pre-PR reviews: 1,234 in 1 reviews on 1 of 1 tickets: within the 1,234 of the rounds saved$/m, "the fake reviewer's 1,234 tokens, from the run");
  writeFileSync(outcomesFile, `${JSON.stringify(outcome(1233))}\n`);
  const missed = bar(["--set", "set", "0d450e9@tickets.localReview=off", "0d450e9@tickets.localReview=on"]);
  assert.equal(missed.code, 1);
  assert.match(missed.printed, /^reviewer tokens .*: 1 MORE than the 1,233 of the rounds saved$/m);
  assert.match(bar(["--set", "set", "0d450e9@tickets.localReview=on", "0d450e9@tickets.localReview=off"]).said, /^REFUSED: the bar needs a run with tickets\.localReview=off/m);
  assert.match(bar(["--set", "set", "0d450e9"]).said, /bar takes --set and two runs/);
});
