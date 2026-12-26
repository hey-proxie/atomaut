// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the tracker, the merged diff, git, the worker, the tests and the reviewer are `RunEvalDependencies` stand-ins; `run-eval.e2e.test.ts` runs the real ones
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { REVIEWER_EFFORT, REVIEWER_MODEL } from "../review/review-eval.ts";
import { compareMain, evaluateTicket, failureOf, main, report, setFile, WORKER_FAILED_FILE, ticketReviewPrompt, type StoreOptions, type TicketResult } from "./run-eval.ts";
import type { RunEvalDependencies } from "./run-eval.types.ts";
import { runPath } from "../run-eval/store.ts";
import type { StoredRun } from "../run-eval/store.types.ts";
import { SCHEMA } from "../ticket-mode/config-schema/config-schema.ts";
import { PULL_BODY_FILE } from "../run-eval/sandbox.ts";
import type { Git } from "../run-eval/sandbox.types.ts";
import type { EvalEntry } from "../run-eval/set.types.ts";
import { DEFAULT_KEYWORDS, type Ticket } from "../ticket-mode/ticket-source/source.ts";
import { memoryGit } from "../run-eval/git-memory.ts";
import type { WorldCalls, WorldOverrides } from "./run-eval.types.ts";

const TICKET: Ticket = { key: "A11-1", title: "Fix the thing", description: "It works.", url: "https://linear.app/a11ign/issue/A11-1", branch: "admin/a11-1-fix",
  status: "Done", statusOrder: 0, team: "A11", project: null, priority: 2, parent: null };

const BASE = { "a.ts": "one\n" };
const MERGED_DIFF = "diff --git a/a.ts b/a.ts\n@@ -1 +1,2 @@\n one\n+two\n";

/** What the worker does, standing for the shell one: a worktree holding the base commit's files with `files` written over them. */
const WORKS = (files: Record<string, string>) => (folder: string) => {
  writeFileSync(join(folder, "..", "record", PULL_BODY_FILE), "# fix: the thing\n\nCloses A11-1\n");
  const tree = join(folder, "agent-org");
  mkdirSync(tree, { recursive: true });
  const written = Object.entries({ ...BASE, ...files });
  for (const [file, text] of written) writeFileSync(join(tree, file), text);
};

/** How many worlds this file has made: each world's base commit is its own. */
const worlds = { made: 0 };

/** The revision of a run from a tree with uncommitted changes. */
const DIRTY_REVISION = { sha: "b".repeat(40), dirty: true };

/** Stand-ins for everything the eval reads and runs, git included. `over` replaces any of them. */
function world(over: WorldOverrides = {}) {
  const root = temporaryDirectory("run-eval-test-");
  const baseSha = String(++worlds.made).padStart(40, "0");
  const git = memoryGit({ [baseSha]: BASE });
  let clock = 1_000;
  const calls: WorldCalls = { work: [], tests: [], reviews: [] };
  const dependencies: RunEvalDependencies = {
    readTicket: async (_key, directory) => {
      writeFileSync(join(directory, "plan.md"), "# The plan\n");
      return { ticket: TICKET, attachments: [join(directory, "plan.md")], parent: null };
    },
    readMergedDiff: () => MERGED_DIFF,
    sourceOf: () => "source",
    git,
    work: async (options) => {
      calls.work.push(options);
      clock += 90_000;
      (over.worker ?? WORKS({ "a.ts": "one\ntwo\n", "extra.ts": "creep\n" }))(options.cwd);
      return JSON.stringify({ type: "result", modelUsage: { opus: { inputTokens: 100, outputTokens: 50 } } });
    },
    test: async (options) => (calls.tests.push(options), true),
    review: async (options) => (calls.reviews.push(options), "Looks right.\nVERDICT: convinced\n"),
    reviewer: ["fake-reviewer"],
    host: { plugins: [], drafts: false, prReview: null, localReview: false, lessons: [], keywords: DEFAULT_KEYWORDS, binDir: "/home/x/.local/bin" },
    env: { PATH: process.env.PATH, HOME: process.env.HOME, GH_TOKEN: "must-not-reach-the-worker" },
    now: () => clock,
    ...over,
  };
  const entry: EvalEntry = { repo: "a11ign/agent-org", ticket: "A11-1", baseSha, mergedPr: 7 };
  return { root, deps: dependencies, entry, calls, baseSha };
}

test("two worlds never share a base sha, so a test that crosses them fails at once rather than at a second boundary (A11-465)", () => {
  assert.notEqual(world().baseSha, world().baseSha);
});

const OPTIONS = (workDirectory: string) => ({ model: "sonnet", effort: "medium", workDir: workDirectory });

test("a ticket is worked in a throwaway clone at its base sha, and scored on every column", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.deepEqual(result.notes, []);
  assert.equal(result.scores.tests, true);
  assert.equal(result.scores.verdict, "convinced");
  assert.equal(result.scores.similarity, 1 / 2, "the worker's +two matches; its +creep in extra.ts does not");
  assert.deepEqual(result.scores.outside, ["extra.ts"]);
  assert.equal(result.scores.tokens, 150);
  assert.equal(result.scores.wallMs, 90_000);
  const tree = join(result.dir, "folder", "agent-org");
  assert.deepEqual(calls.tests.map(({ cwd, command }) => ({ cwd, command })), [{ cwd: tree, command: "pnpm install --frozen-lockfile && pnpm run check:changed" }]);
  assert.equal(calls.tests[0].env.GIT_ALLOW_PROTOCOL, "file", "the tests run offline too, with the stand-ins first on PATH");
  assert.equal(calls.reviews.length, 1);
  assert.equal(calls.reviews[0].cwd, tree);
  assert.equal(existsSync(join(tree, ".agents", "skills", "row-review", "SKILL.md")), true, "the reviewer reviews with the shipped skill");
});

test("the worker runs headless with the current model and effort, the brief in its ticket directory, and the offline environment", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  const [{ cwd, args, env }] = calls.work;
  assert.equal(cwd, join(result.dir, "folder"));
  assert.deepEqual(args.slice(1, 5), ["-p", "--output-format", "json", "--strict-mcp-config"]);
  assert.deepEqual([args[args.indexOf("--model") + 1], args[args.indexOf("--effort") + 1]], ["sonnet", "medium"]);
  const brief = readFileSync(join(result.dir, "ticket", "brief.md"), "utf8");
  assert.match(brief, /^# A11-1: Fix the thing/);
  assert.match(brief, new RegExp(`${join(result.dir, "ticket", "plan.md")}`), "the ticket's attachments are listed");
  assert.equal(env.GIT_ALLOW_PROTOCOL, "file");
  assert.equal(env.GH_TOKEN, undefined);
  const settings = readFileSync(join(result.dir, "folder", ".claude", "settings.local.json"), "utf8");
  assert.deepEqual(Object.keys(JSON.parse(settings).hooks), ["SessionStart"], "only the hook that closes a command's input stays (HEY-430)");
});

test("the reviewer is the reviewer eval's, asked with the ticket as the spec, the worker's diff and its pull request", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  const [{ prompt, model, effort }] = calls.reviews;
  assert.deepEqual([model, effort], [REVIEWER_MODEL, REVIEWER_EFFORT]);
  assert.equal(prompt, ticketReviewPrompt({ ticket: join(result.dir, "ticket.md"), diff: join(result.dir, "worker.patch"), pullRequest: join(result.dir, "record", PULL_BODY_FILE) }));
  assert.match(readFileSync(join(result.dir, "worker.patch"), "utf8"), /^\+two$/m);
  assert.doesNotMatch(prompt, /merged/i, "the reviewer is not told there is an answer to compare with");
});

test("a worker that fails keeps its row: its tokens are unknown, its wall time is kept, and what it left is still scored", async () => {
  const { root, deps, entry } = world({ worker: (folder) => { WORKS({ "a.ts": "one\ntwo\n" })(folder); throw new Error("the fake worker failed: exit 3"); } });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.match(result.notes.join("\n"), /worker failed: the fake worker failed/);
  assert.equal(result.scores.tokens, null);
  assert.equal(result.scores.wallMs, 90_000);
  assert.equal(result.scores.similarity, 1, "its uncommitted change is its diff");
  assert.equal(result.scores.verdict, "convinced");
});

test("a worker that changed nothing is not reviewed, and scores 0 against the merged diff", async () => {
  const { root, deps, entry, calls } = world({ worker: () => {} });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.equal(calls.reviews.length, 0);
  assert.equal(result.scores.verdict, null);
  assert.equal(result.scores.similarity, 0);
  assert.match(result.notes.join("\n"), /no review: the worker changed nothing/);
});

test("a reply with no verdict, failing tests and a failing review are unknowns or fails with their reasons, never a skip", async () => {
  const noVerdict = world({ review: async () => "I could not decide." });
  const scored = await evaluateTicket(noVerdict.entry, noVerdict.deps, OPTIONS(noVerdict.root));
  assert.equal(scored.scores.verdict, null);
  const failing = world({ test: async () => false, review: async () => { throw new Error("codex: not logged in"); } });
  const result = await evaluateTicket(failing.entry, failing.deps, OPTIONS(failing.root));
  assert.equal(result.scores.tests, false);
  assert.equal(result.scores.verdict, null);
  assert.match(result.notes.join("\n"), /the review failed: codex: not logged in/);
});

test("a ticket whose merged diff or clone cannot be read is a row of unknowns, and its worker never starts", async () => {
  const unread = world({ readMergedDiff: () => { throw new Error("gh: HTTP 404\nmore"); } });
  const result = await evaluateTicket(unread.entry, unread.deps, OPTIONS(unread.root));
  assert.deepEqual(result.notes, ["reading the merged diff failed: gh: HTTP 404"]);
  assert.deepEqual(result.scores, { tests: null, verdict: null, similarity: null, outside: [], tokens: null, wallMs: 0 });
  assert.equal(unread.calls.work.length, 0);
  const missing = world();
  const noSha = await evaluateTicket({ ...missing.entry, baseSha: "f".repeat(40) }, missing.deps, OPTIONS(missing.root));
  assert.match(noSha.notes.join("\n"), /^the clone failed:/m);
  assert.equal(missing.calls.work.length, 0);
});

test("a worker's diff that cannot be read leaves similarity, outside and the verdict unknown, never a worker that changed nothing", async () => {
  const { root, deps, entry, calls } = world();
  const failingDiff: Git = (arguments_, cwd) => {
    if (arguments_[0] === "diff") throw new Error("fatal: bad object");
    return deps.git(arguments_, cwd);
  };
  const result = await evaluateTicket(entry, { ...deps, git: failingDiff }, OPTIONS(root));
  assert.deepEqual([result.scores.similarity, result.scores.outside, result.scores.verdict], [null, [], null]);
  assert.equal(calls.reviews.length, 0);
  assert.deepEqual(result.notes, ["reading the worker's diff failed: fatal: bad object"]);
});

test("a ticket whose folder cannot be made is a row of unknowns, and the run goes on", async () => {
  const { root, deps, entry } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(join(root, "no-such-dir")));
  assert.match(result.notes.join("\n"), /^making its folder failed: ENOENT/);
  assert.equal(result.scores.tests, null);
});

test("a ticket that cannot be read is a row of unknowns, and its worker never starts", async () => {
  const { root, deps, entry, calls } = world({ readTicket: async () => { throw new Error("the tracker has no ticket A11-1"); } });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.deepEqual(result.notes, ["reading the ticket failed: the tracker has no ticket A11-1"]);
  assert.equal(calls.work.length, 0);
});

test("the worker's environment names a host file that does not exist, so atomaut code it runs cannot reach the board's tracker", async () => {
  const { root, deps, entry, calls } = world();
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.equal(calls.work[0].env.ATOMAUT_HOST, join(result.dir, "no-host.json"));
  assert.equal(existsSync(join(result.dir, "no-host.json")), false);
});

test("an entry's own test command is the one run", async () => {
  const { root, deps, entry, calls } = world();
  await evaluateTicket({ ...entry, test: "npm test" }, deps, OPTIONS(root));
  assert.equal(calls.tests[0].command, "npm test");
});

const row = (ticket: string, scores: Partial<TicketResult["scores"]>, notes: string[] = []): TicketResult => ({
  entry: { repo: "a11ign/agent-org", ticket, baseSha: "0".repeat(40), mergedPr: 1 }, dir: `/eval/${ticket}`, notes,
  scores: { tests: true, verdict: "convinced", similarity: 0.5, outside: [], tokens: 1000, wallMs: 60_000, ...scores },
});

test("the table shows tests, verdict, similarity, files outside, tokens and wall time per ticket and in total, `?` for an unknown", () => {
  const text = report([row("A11-1", {}), row("A11-2", { tests: false, verdict: null, similarity: null, outside: ["x.ts", "y.ts"], tokens: null, wallMs: 30_400 }, ["the review failed: x"])],
    { model: "opus", effort: "high", set: "first" });
  assert.equal(text, [
    "worker eval of first (opus, effort high)",
    "ticket  tests  verdict        similarity  outside  tokens             wall",
    "A11-1   pass   convinced      0.50        0        1000               60s",
    "A11-2   fail   ?              ?           2        ?                  30s",
    "total   1/2    1/2 convinced  0.50        2        1000 (+1 unknown)  90s",
    "",
    "A11-1: /eval/A11-1",
    "A11-2: /eval/A11-2",
    "  the review failed: x",
    "",
  ].join("\n"));
});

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

test("the command runs each ticket of the named set in order and prints the table, with the board's model and effort unless told", async () => {
  const { root, deps, entry, calls } = world();
  const setPath = join(root, "set.json");
  writeFileSync(setPath, JSON.stringify([entry]));
  let printed = "";
  assert.equal(await main(["--set", setPath], deps, { ...DEFAULTS(root), out: (text) => (printed += text), workDir: root }), 0);
  assert.match(printed, /^worker eval of .*set\.json \(opus, effort high\)$/m);
  assert.match(printed, /^A11-1 +pass +convinced +0\.50 +1 +150 +90s$/m);
  assert.equal(await main([`--set=${setPath}`, "--model", "haiku", "--effort=low", "--replace"], deps, { ...DEFAULTS(root), out: () => {}, workDir: root }), 0);
  const last = calls.work.at(-1)?.args ?? [];
  assert.deepEqual([last[last.indexOf("--model") + 1], last[last.indexOf("--effort") + 1]], ["haiku", "low"]);
});

test("the command refuses, with exit 2, a missing or unknown argument, an unreadable set and an --only that names none of it", async () => {
  const { root, deps, entry } = world();
  writeFileSync(join(root, "set.json"), JSON.stringify([entry]));
  const refusal = async (argv: string[]) => {
    let said = "";
    const code = await main(argv, deps, { ...DEFAULTS(root), out: () => {}, err: (text) => (said += text), workDir: root, setsDir: root });
    return { code, said };
  };
  const bare = await refusal([]);
  assert.equal(bare.code, 2);
  assert.match(bare.said, /--set is required/);
  const withJobs = await refusal(["--set", "set", "--jobs", "3"]);
  assert.match(withJobs.said, /unknown or incomplete argument: --jobs/);
  const missingSet = await refusal(["--set"]);
  assert.match(missingSet.said, /unknown or incomplete argument: --set/);
  const missingSetFile = await refusal(["--set", "missing"]);
  assert.match(missingSetFile.said, /the set missing cannot be read/);
  const onlyUnknownTicket = await refusal(["--set", "set", "--only", "A11-9"]);
  assert.match(onlyUnknownTicket.said, /--only names no ticket of set/);
  const namedWithoutPath = await refusal(["--set", "set", "--only", "A11-1"]);
  assert.equal(namedWithoutPath.code, 0, "a set named without a path is read from the sets folder");
});

test("a set named without a path is the checked-in one in evals/sets", () => {
  assert.equal(setFile("first", "/repo/evals/sets"), "/repo/evals/sets/first.json");
  assert.equal(setFile("./mine.json", "/repo/evals/sets"), "./mine.json");
  assert.equal(setFile("other.json", "/repo/evals/sets"), "other.json");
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

test("a run of the whole set is stored by its set and sha, with its model, effort and every ticket's scores", async () => {
  const { root, deps, entry } = world();
  let printed = "";
  assert.equal(await main(["--set", setOf(root, entry, 2)], deps, { ...DEFAULTS(root), out: (text) => (printed += text), workDir: root }), 0);
  const path = runPath(join(root, "results"), "set", { revision: CLEAN, key: null });
  assert.equal(path, join(root, "results", "set", `${SHA}.json`));
  assert.match(printed, new RegExp(`^stored at ${path}$`, "m"));
  const stored = readStored(path);
  assert.deepEqual({ ...stored, results: undefined }, { v: 1, set: "set", sha: SHA, dirty: false, key: null, model: "opus", effort: "high", at: stored.at, stopped: null, results: undefined });
  assert.deepEqual(stored.results.map(({ entry: { ticket }, scores: { tests, verdict, tokens } }) => [ticket, tests, verdict, tokens]), [["A11-1", true, "convinced", 150], ["A11-2", true, "convinced", 150]]);
});

test("a run already stored at this sha is refused before any ticket starts, unless --replace; a run with --only is not stored", async () => {
  const { root, deps, entry, calls } = world();
  const set = setOf(root, entry, 2);
  await main(["--set", set], deps, { ...DEFAULTS(root), out: () => {}, workDir: root });
  const worked = calls.work.length;
  let said = "";
  assert.equal(await main(["--set", set], deps, { ...DEFAULTS(root), out: () => {}, err: (text) => (said += text), workDir: root }), 2);
  assert.match(said, /a run of .*set\.json at this sha is stored at .*; pass --replace to run it again/);
  assert.equal(calls.work.length, worked, "no worker started");
  let printed = "";
  assert.equal(await main(["--set", set, "--only", "A11-2"], deps, { ...DEFAULTS(root, { revision: DIRTY_REVISION }), out: (text) => (printed += text), workDir: root }), 0);
  assert.match(printed, /^not stored: --only runs part of the set$/m);
  const resultsDirectory = join(root, "results");
  assert.equal(existsSync(runPath(resultsDirectory, "set", { revision: DIRTY_REVISION, key: null })), false);
  assert.equal(await main(["--set", set, "--replace"], deps, { ...DEFAULTS(root), out: () => {}, workDir: root }), 0);
  assert.equal(calls.work.length, worked + 3, "--replace runs the set again");
});

test("the token cap reached mid-set stops the run before the next ticket starts, and it says and stores how far it got", async () => {
  const { root, deps, entry, calls } = world();
  let printed = "";
  assert.equal(await main(["--set", setOf(root, entry, 4)], deps, { ...DEFAULTS(root, { tokenCap: 300 }), out: (text) => (printed += text), workDir: root }), 1);
  assert.equal(calls.work.length, 2);
  assert.match(printed, /^stopped by the token cap: 2 of 4 tickets ran, 300 tokens spent of a cap of 300 \(tickets\.evalTokenCap\); not started: A11-3, A11-4$/m);
  assert.match(printed, /^total +2\/2 /m, "the totals are the tickets that ran");
  const stored = readStored(runPath(join(root, "results"), "set", { revision: CLEAN, key: null }));
  assert.deepEqual(stored.stopped, { ran: 2, of: 4, tokens: 300, cap: 300, notStarted: ["A11-3", "A11-4"] });
  assert.equal(stored.results.length, 2);
});

test("a run under the cap, one token short, starts its next ticket", async () => {
  const { root, deps, entry, calls } = world();
  assert.equal(await main(["--set", setOf(root, entry, 3)], deps, { ...DEFAULTS(root, { tokenCap: 301 }), out: () => {}, workDir: root }), 0);
  assert.equal(calls.work.length, 3);
});

test("a run with a switch on or off is stored under that setting, says it in its header, and a name that is no switch is refused before any ticket starts", async () => {
  const { root, deps, entry, calls } = world();
  const set = setOf(root, entry, 1);
  let printed = "";
  assert.equal(await main(["--set", set, "--key", "tickets.drafts=on"], deps, { ...DEFAULTS(root), out: (text) => (printed += text), workDir: root }), 0);
  assert.match(printed, /^worker eval of .*set\.json \(opus, effort high, tickets\.drafts on\)$/m);
  const draftsRun = runPath(join(root, "results"), "set", { revision: CLEAN, key: { name: "tickets.drafts", on: true } });
  assert.deepEqual(readStored(draftsRun).key, { name: "tickets.drafts", on: true });
  assert.equal(await main(["--set", set, "--key=tickets.drafts=off"], deps, { ...DEFAULTS(root), out: () => {}, workDir: root }), 0, "off is stored apart from on");
  let said = "";
  assert.equal(await main(["--set", set, "--key", "tickets.max=on"], deps, { ...DEFAULTS(root), out: () => {}, err: (text) => (said += text), workDir: root }), 2);
  assert.match(said, /--key tickets\.max is not a switch the eval hands its worker/);
  assert.equal(calls.work.length, 2);
});

test("compare prints two stored runs of a set side by side, each score's change per ticket and in total", async () => {
  const { root, deps, entry } = world();
  const set = setOf(root, entry, 2);
  await main(["--set", set], deps, { ...DEFAULTS(root), out: () => {}, workDir: root });
  const better = { ...deps, work: async (options: Parameters<RunEvalDependencies["work"]>[0]) => (await deps.work(options), JSON.stringify({ type: "result", modelUsage: { opus: { inputTokens: 60, outputTokens: 30 } } })) };
  await main(["--set", set], better, { ...DEFAULTS(root, { revision: { sha: "a1b2c3d".padEnd(40, "0"), dirty: false } }), out: () => {}, workDir: root });
  let printed = "";
  assert.equal(compareMain(["--set", set, "0d450e9", "a1b2c3d"], { resultsDir: join(root, "results"), out: (text) => (printed += text) }), 0);
  assert.match(printed, /^A: 0d450e9 \(opus, effort high, finished .*\)$/m);
  assert.match(printed, /^B: a1b2c3d \(opus, effort high, finished .*\)$/m);
  assert.match(printed, /^A11-1 +pass → pass +convinced → convinced +0\.50 → 0\.50 \(\+0\.00\) +1 → 1 \(\+0\) +150 → 90 \(-60\) +90s → 90s \(\+0s\)$/m);
  assert.match(printed, /^total +2 → 2 \(\+0\) of 2 +2 → 2 \(\+0\) convinced +0\.50 → 0\.50 \(\+0\.00\) +2 → 2 \(\+0\) +300 → 180 \(-120\) +180s → 180s \(\+0s\)$/m);
});

test("compare refuses, with exit 2, a run that is not stored, a ref that is not a run and a missing run", async () => {
  const { root } = world();
  const refusal = (argv: string[]) => {
    let said = "";
    return { code: compareMain(argv, { resultsDir: join(root, "results"), out: () => {}, err: (text) => (said += text) }), said };
  };
  assert.deepEqual(refusal(["--set", "first", "0d450e9", "a1b2c3d"]), { code: 2, said: "REFUSED: no stored run of first is 0d450e9 (stored: none)\n" });
  assert.match(refusal(["--set", "first", "HEAD", "a1b2c3d"]).said, /HEAD is not a run/);
  assert.match(refusal(["--set", "first", "0d450e9"]).said, /compare takes --set and two runs/);
});

test("A11-432 step 3: a worker that fails says why in its note, from its result's error or its stderr, and its output is kept in its record", async () => {
  const limit = JSON.stringify({ type: "result", is_error: true, result: "Claude AI usage limit reached|1794870000" });
  const { root, deps, entry } = world({
    work: async () => {
      throw Object.assign(new Error("claude exited 1"), { stdout: limit, stderr: "" });
    },
  });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.deepEqual(result.notes.filter((note) => note.startsWith("worker failed")), ["worker failed: claude exited 1 -- Claude AI usage limit reached|1794870000"]);
  assert.match(readFileSync(join(result.dir, "record", WORKER_FAILED_FILE), "utf8"), /usage limit reached/);
  assert.equal(failureOf("not json", "\nError: not logged in\nmore"), "Error: not logged in");
  assert.equal(failureOf(JSON.stringify({ type: "result", is_error: false, result: "done" }), ""), null, "a result that is not an error says nothing");
  assert.equal(failureOf(undefined, undefined), null);
});

test("a worker that fails after printing its result is counted at its tokens, so the token cap sees them", async () => {
  const { root, deps, entry } = world({
    work: async () => {
      throw Object.assign(new Error("claude exited 1"), { stdout: JSON.stringify({ type: "result", modelUsage: { opus: { inputTokens: 400, outputTokens: 100 } } }) });
    },
  });
  const result = await evaluateTicket(entry, deps, OPTIONS(root));
  assert.equal(result.scores.tokens, 500);
  assert.deepEqual(result.notes.filter((note) => note.startsWith("worker failed")), ["worker failed: claude exited 1"]);
  let printed = "";
  assert.equal(await main(["--set", setOf(root, entry, 2)], deps, { ...DEFAULTS(root, { tokenCap: 500 }), out: (text) => (printed += text), workDir: root }), 1);
  assert.match(printed, /^stopped by the token cap: 1 of 2 tickets ran/m);
});

