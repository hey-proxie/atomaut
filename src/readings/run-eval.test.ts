import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { EvalEntry } from "../run-eval/set.types.ts";
import { runPath } from "../run-eval/store.ts";
import type { StoredRun } from "../run-eval/store.types.ts";
import { compareMain } from "../run-eval/stored-runs-commands.ts";
import { evaluateTicket } from "../run-eval/ticket-evaluation.ts";
import { SCHEMA } from "../ticket-mode/config-schema/config-schema.ts";
import { OPTIONS, world } from "./run-eval.test.support.ts";
import type { StoreOptions, TicketResult } from "./run-eval.ts";
import { main, report, setFile } from "./run-eval.ts";
import type { RunEvalDependencies } from "./run-eval.types.ts";

/** The revision of a run from a tree with uncommitted changes. */
const DIRTY_REVISION = { sha: "b".repeat(40), dirty: true };

test("two worlds never share a base sha, so a test that crosses them fails at once rather than at a second boundary (A11-465)", () => {
  assert.notEqual(world().baseSha, world().baseSha);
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

/** A sha the fakes run from: what `scripts/evals/run-eval.ts` reads with `git rev-parse HEAD`. */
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
  const withoutSetValue = await refusal(["--set"]);
  assert.match(withoutSetValue.said, /unknown or incomplete argument: --set/);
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
