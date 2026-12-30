/** The fakes the run-eval tests share: everything the eval reads and runs, git included. */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { DEFAULT_KEYWORDS } from "../plugins/contracts/tracker-records.ts";
import type { Ticket } from "../plugins/contracts/tracker-records.types.ts";
import { memoryGit } from "../run-eval/git-memory.ts";
import { PULL_BODY_FILE } from "../run-eval/sandbox.ts";
import type { EvalEntry } from "../run-eval/set.types.ts";
import type { RunEvalDependencies, WorldCalls, WorldOverrides } from "./run-eval.types.ts";

const TICKET: Ticket = { key: "A11-1", title: "Fix the thing", description: "It works.", url: "https://linear.app/a11ign/issue/A11-1", branch: "admin/a11-1-fix",
  status: "Done", statusOrder: 0, team: "A11", project: null, priority: 2, parent: null };

const BASE = { "a.ts": "one\n" };
const MERGED_DIFF = "diff --git a/a.ts b/a.ts\n@@ -1 +1,2 @@\n one\n+two\n";

/** What the worker does, standing for the shell one: a worktree holding the base commit's files with `files` written over them. */
export const WORKS = (files: Record<string, string>) => (folder: string) => {
  writeFileSync(join(folder, "..", "record", PULL_BODY_FILE), "# fix: the thing\n\nCloses A11-1\n");
  const tree = join(folder, "agent-org");
  mkdirSync(tree, { recursive: true });
  const written = Object.entries({ ...BASE, ...files });
  for (const [file, text] of written) writeFileSync(join(tree, file), text);
};

/** How many worlds this file has made: each world's base commit is its own. */
const worlds = { made: 0 };

/** A clock that moves only when a fake moves it. */
const fakeClock = () => {
  let at = 1000;
  return { now: () => at, tick: (ms: number) => { at += ms; } };
};

/** What the fakes of one world share: the git of the commit `baseSha`, what was asked of them, and the worker's clock. */
const stateOf = (baseSha: string) => ({ git: memoryGit({ [baseSha]: BASE }), clock: fakeClock(), calls: ({ work: [], tests: [], reviews: [] } as WorldCalls) });

/** The fakes for what the eval reads. */
const readsOf = (): Pick<RunEvalDependencies, "readTicket" | "readMergedDiff" | "sourceOf"> => ({
  readTicket: async (_key, directory) => {
    writeFileSync(join(directory, "plan.md"), "# The plan\n");
    return { ticket: TICKET, attachments: [join(directory, "plan.md")], parent: null };
  },
  readMergedDiff: () => MERGED_DIFF,
  sourceOf: () => "source",
});

/**
 * The fakes for what the eval runs: the worker, the tests and the reviewer.
 * @param state what the world's fakes share
 * @param state.calls where each call is recorded
 * @param state.clock the clock the worker advances
 * @param over what the test replaces, its `worker` included
 */
const runsOf = ({ calls, clock }: ReturnType<typeof stateOf>, over: WorldOverrides): Pick<RunEvalDependencies, "work" | "test" | "review" | "reviewer"> => ({
  work: async (options) => {
    calls.work.push(options);
    clock.tick(90_000);
    (over.worker ?? WORKS({ "a.ts": "one\ntwo\n", "extra.ts": "creep\n" }))(options.cwd);
    return JSON.stringify({ type: "result", modelUsage: { opus: { inputTokens: 100, outputTokens: 50 } } });
  },
  test: async (options) => (calls.tests.push(options), true),
  review: async (options) => (calls.reviews.push(options), "Looks right.\nVERDICT: convinced\n"),
  reviewer: ["fake-reviewer"],
});

/** The machine the eval runs on: its host settings and environment. */
const machineOf = (): Pick<RunEvalDependencies, "host" | "env"> => ({
  host: { plugins: [], drafts: false, prReview: null, localReview: false, lessons: [], keywords: DEFAULT_KEYWORDS, binDir: "/home/x/.local/bin" },
  env: { PATH: process.env.PATH, HOME: process.env.HOME, GH_TOKEN: "must-not-reach-the-worker" },
});

/** Stand-ins for everything the eval reads and runs, git included. `over` replaces any of them. */
export function world(over: WorldOverrides = {}) {
  const root = temporaryDirectory("run-eval-test-");
  const baseSha = String(++worlds.made).padStart(40, "0");
  const state = stateOf(baseSha);
  const dependencies: RunEvalDependencies = { ...readsOf(), ...runsOf(state, over), ...machineOf(), git: state.git, now: () => state.clock.now(), ...over };
  const entry: EvalEntry = { repo: "a11ign/agent-org", ticket: "A11-1", baseSha, mergedPr: 7 };
  return { root, deps: dependencies, entry, calls: state.calls, baseSha };
}

export const OPTIONS = (workDirectory: string) => ({ model: "sonnet", effort: "medium", workDir: workDirectory });
