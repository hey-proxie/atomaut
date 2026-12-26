// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` is never reached: the GitHub plugin runs over an injected `exec`, and every batch is a fake.
/**
 * a11ign/a11ign#3566, slice 4: THE CLAIM'S PRE-WRITE READS WAIT TOGETHER, NOT ONE AFTER THE OTHER.
 *
 * `claimRow` checks a row before it writes anything: its body (the template fields), its `blockedBy` edge, the rows this session already holds, the
 * row's Region and then every declared code repository's open pull requests. Each was one synchronous `gh`, so a claim waited for the SUM of them
 * (a read-only `check` counted 8 distinct `pr list` and 5 `issue view` of the one row, about 6.7 s). The fix moves WHEN they wait
 * (`readWithFirstWaveTogether`, the gate's seam from slices 2, 3 and 5) and nothing else, so what is pinned is:
 *   - the control: a `run` handed in (a test's stand-in for `gh`) is NOT batched, and reads one call at a time in today's order;
 *   - the pre-write reads the rehearsal can foresee go out in ONE batch, the same calls the one-at-a-time claim made, none added and none dropped
 *     (a refused one replays as the throw it was and is retried exactly as before);
 *   - what it cannot foresee (the claimed-rows list, which is asked only once the row's Region names a file) still runs on its own, through `run`;
 *   - NOTHING FROM THE FIRST WRITE ON IS BATCHED: the label reads either side of the claiming write stay fresh and sequential, and a write is never
 *     rehearsed;
 *   - the import of the batch helper from the gate runs nothing and makes no cycle (condition 4 of the Region).
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { claimRow, CLAIM_LABEL } from "../../row-claim-program.ts";
import { connectionOf, readsRowsByLabel } from "../row-state/rows-by-label-fixtures.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { fakePluginDependencies } from "../../plugins/fakes/dependencies.ts";
import { createCodeHost } from "../../../plugins/github/code-host/code-host.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import type { GhAnswer, GhCall, Act, SaidAloud } from "../../row-claim.types.ts";
import type { FailedChild, RowFakeOptions, StderrRestore } from "./row-claim-reads-together.types.ts";

afterEach(() => forgetActivation());

const here = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const REST = "\n## Acceptance\n\n```bash\ntrue\n```\n\n## Open-check\n\nTRUE ALREADY\n";
const NO_REGION = `## Region\n\nNo file declared here.\n${REST}`;
const WITH_REGION = `## Region\n\n\`\`\`\nsrc/the-claimed-file.mjs\n\`\`\`\n${REST}`;

const hasAll = (arguments_: string[], ...words: string[]) => words.every((word) => arguments_.includes(word));
const fieldsOf = (arguments_: string[]) => arguments_[arguments_.indexOf("--json") + 1] ?? "";
const isWrite = (arguments_: string[]) => arguments_[0] === "label" || (arguments_[0] === "issue" && arguments_[1] === "edit")
  || (arguments_[0] === "api" && arguments_[1] === "--method");
/**
 * Whether a call reads the row's labels and state over REST. The labels are read before the batch, since `decideClaim` waits on them.
 * @param arguments_ the `gh` arguments of the call
 */
const isLabelRead = (arguments_: string[]) => arguments_[0] === "api" && /^repos\/[^/]+\/[^/]+\/issues\/3566$/.test(arguments_[1] ?? "");

/**
 * Runs the claim one at a time and batched with `word` refused, and compares what each said and which reads each made.
 * @param word the argv word that makes a call of the fake `gh` fail
 */
/**
 * The lines of a claim's stderr that say INCONCLUSIVE, counted.
 * @param lines the stderr lines to count from
 */
const inconclusive = (lines: string[]) => lines.filter((line) => /INCONCLUSIVE/.test(line)).length;

function assertRefusedReadReplays(word: string): void {
  const sequential: GhCall[] = [];
  const { result: sequentialResult, said: saidBefore } = saidAloud(() => claim({ run: sequentialRun(sequential, { refuse: [word] }) }));
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const { result: together, said } = saidAloud(() => claim({ run: sequentialRun(left, { refuse: [word] }), batch: fakeBatch(batches, { refuse: [word] }) }));
  assert.deepEqual(together, sequentialResult, `${word}: the claim says what the one-at-a-time claim says`);
  assert.equal(inconclusive(said), inconclusive(saidBefore), `${word}: a refused read is said aloud as often as it was`);
  if (word === "pr") assert.equal(inconclusive(said), 1, "pr: and it IS said once (positive control for the comparison)");
  const all = [...batches[0], ...beforeFirstWrite(left)].map(keyOf).toSorted(compareCodeUnits);
  const today = beforeFirstWrite(sequential).map(keyOf).toSorted(compareCodeUnits);
  if (word === "pr") assertOnlyPullRequestExtras(all, today);
  else assert.deepEqual(all, today, `${word}: the same calls in all, the repeat of a refused read going out again exactly as before`);
}

/**
 * With a refused pull-request list, the batch asks the later repositories' lists too, and nothing the one-at-a-time claim made is dropped.
 * @param all the keys of every read the batched claim made, sorted
 * @param today the keys of every read the one-at-a-time claim made, sorted
 */
function assertOnlyPullRequestExtras(all: string[], today: string[]): void {
  assert.deepEqual(today.filter((key) => !all.includes(key)), [], "no read the one-at-a-time claim made is dropped");
  const extra = all.filter((key) => !today.includes(key));
  assert.ok(extra.length > 0 && extra.every((key) => key.startsWith('["pr","list"')), "the extra reads are the later repositories' pull-request lists, nothing else");
}

/**
 * What a test hands the claim as its `run`: nothing it may reach `gh` through, since the claim's `gh` is the code host's. The code host is the GitHub plugin's own over an `exec` that notes each call and
 * answers by argv, ONE AT A TIME: this file is about WHEN the claim's reads wait, in the command language the plugin builds, so it runs the plugin's operations and not the fake's.
 * @param seen the calls the claim makes, in order, appended as they happen
 * @param options what the fake `gh` answers, as `ghAnswer` takes it
 */
function sequentialRun(seen: GhCall[], options: RowFakeOptions = {}) {
  substituteCodeHost(createCodeHost(fakePluginDependencies({ exec: (_file, arguments_) => {
    seen.push({ args: [...arguments_], repo: undefined });
    return execOutcome([...arguments_], options);
  } })));
  return noGh as never;
}

/**
 * The outcome of one `gh` call the fake answers: its stdout, or the failed child's status, stdout and stderr.
 * @param arguments_ the `gh` arguments the claim passed
 * @param options what the fake `gh` answers, as `ghAnswer` takes it
 */
function execOutcome(arguments_: string[], options: RowFakeOptions) {
  try {
    return { status: 0, stdout: ghAnswer(arguments_, options), stderr: "" };
  } catch (error) {
    const failed = error as FailedChild;
    return { status: failed.status ?? 1, stdout: failed.stdout ?? "", stderr: failed.stderr ?? "" };
  }
}

/**
 * What `gh` answers, by argv: a row with nothing in its way, whose body is `options.body`.
 * @param arguments_ the `gh` arguments the claim passed
 * @param options the row's body and labels, and the words that make a call fail
 */
function ghAnswer(arguments_: string[], options: RowFakeOptions = {}): string {
  if ((options.refuse ?? []).some((word) => arguments_.includes(word))) {
    throw Object.assign(new Error("Command failed: gh"), { status: 1, stderr: "HTTP 502", stdout: "" });
  }
  if (isLabelRead(arguments_)) return JSON.stringify({ number: 3566, title: "A row", labels: options.labels ?? [], state: "open" });
  if (arguments_[0] === "issue" && arguments_[1] === "view") return issueViewAnswer(arguments_, options);
  if (readsRowsByLabel(arguments_) !== null) return connectionOf([]);
  if (isWrite(arguments_)) return "";
  return "[]";
}

/**
 * What `gh issue view` answers: the edge, the body and labels, or the row's state.
 * @param arguments_ the `gh` arguments the claim passed
 * @param options the row's body and labels
 */
function issueViewAnswer(arguments_: string[], options: RowFakeOptions): string {
  if (fieldsOf(arguments_) === "blockedBy") return JSON.stringify({ blockedBy: { nodes: [] } });
  if (fieldsOf(arguments_).split(",").includes("body")) return JSON.stringify({ body: options.body ?? NO_REGION, labels: (options.labels ?? []) });
  return JSON.stringify({ number: 3566, title: "A row", labels: options.labels ?? [], state: "OPEN" });
}

/**
 * A `run` that is never to reach `gh`: the claim's `git` and board snapshot only.
 * @param command the command the claim tried to run through it
 */
const noGh = (command: string): string => { throw new Error(`a claim reached \`${command}\` through its run: GitHub is the code host's`); };

/**
 * A batch that answers as `ghAnswer` does and notes every call it was handed, one entry per BATCH.
 * The batch asks every call even after one is refused, so a refused pull-request list can add the later repositories' lists, which the one-at-a-time claim stops short of.
 * @param batches the list each batch's calls are noted in
 * @param options what the fake answers, as `ghAnswer` takes it
 */
function fakeBatch(batches: GhCall[][], options: RowFakeOptions = {}) {
  return (calls: GhCall[]): GhAnswer[] => {
    batches.push(calls);
    return calls.map((call) => {
      try { return { stdout: ghAnswer(call.args, options) }; } catch { return { failed: true as const, stdout: "", stderr: "HTTP 502", status: 1 }; }
    });
  };
}

/**
 * What the claim said aloud while it ran: B4 names a refused pull-request list, and a refusal swallowed into an empty answer would say nothing.
 * @param act the claim to run while stderr is recorded
 */
function saidAloud<T>(act: Act<T>): SaidAloud<T> {
  const said: string[] = [];
  const restore = recordStderrInto(said);
  try { return { result: act(), said }; } finally { restore(); }
}

/**
 * Sends what is written to stderr into `said`, until the returned function puts stderr back.
 * @param said the list each written chunk is appended to
 */
function recordStderrInto(said: string[]): StderrRestore {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string | Uint8Array) => { said.push(String(chunk)); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = write; };
}

const claim = (dependencies: Record<string, unknown>) => claimRow(3566, "worker-3566", { moveStatus: () => ({ moved: true }), ...dependencies } as never);
const shape = (call: GhCall) => `${call.args.slice(0, 2).join(" ")} ${fieldsOf(call.args)}`.trim();
const keyOf = (call: GhCall) => JSON.stringify(call.args);
const beforeFirstWrite = (calls: GhCall[]) => calls.slice(0, calls.findIndex((call) => isWrite(call.args)));

test("POSITIVE CONTROL: the one-at-a-time claim reads the body, the edge, the held rows and each repository's pull requests BEFORE its first write", () => {
  const seen: GhCall[] = [];
  const result = claim({ run: sequentialRun(seen) });
  assert.equal(result.claimed, true, "a clear row is claimed, so the reads below are the ones a claim makes");
  const reads = beforeFirstWrite(seen).map(shape);
  assert.ok(reads.some((read) => read.startsWith("issue view") && read.split(" ").pop()?.split(",").includes("body")), "the body is read");
  assert.ok(reads.some((read) => read.endsWith("blockedBy")), "the edge is read");
  assert.ok(beforeFirstWrite(seen).some((call) => readsRowsByLabel(call.args)?.label === CLAIM_LABEL), "the held rows are listed");
  assert.ok(reads.some((read) => read.startsWith("pr list")), "each declared repository's pull requests are listed");
  assert.ok(isWrite(seen[beforeFirstWrite(seen).length].args), "the write follows the reads");
});

test("CONTROL: a run handed in is not batched -- its calls arrive one at a time, with no rehearsal pass", () => {
  const seen: GhCall[] = [];
  claim({ run: sequentialRun(seen) });
  const keys = beforeFirstWrite(seen).map(keyOf);
  assert.equal(new Set(keys).size, keys.length, "no call twice: the read-once cache folded the repeats, and a rehearsal pass would repeat them");
});

test("the pre-write reads go out in ONE batch, and they are the calls the one-at-a-time claim made", () => {
  const sequential: GhCall[] = [];
  claim({ run: sequentialRun(sequential) });
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const result = claim({ run: sequentialRun(left), batch: fakeBatch(batches) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1, "one batch, not one per read");
  const batched = batches[0].map(keyOf);
  const wanted = beforeFirstWrite(sequential).slice(1).map(keyOf);
  assert.deepEqual([...batched].toSorted(compareCodeUnits), [...wanted].toSorted(compareCodeUnits), "the same reads, none added and none dropped");
  assert.ok(batches[0].some((call) => call.args[0] === "pr"), "the pull-request lists are in it");
  assert.equal(batches[0].filter((call) => hasAll(call.args, "view")).length, 2, "the row's body and its edge, once each");
  assert.deepEqual(left.filter((call) => batched.includes(keyOf(call))), [], "a read the batch answered is not asked again");
});

test("NOTHING FROM THE FIRST WRITE ON IS BATCHED: the label reads either side of the write stay fresh, and no write is in the batch", () => {
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  claim({ run: sequentialRun(left), batch: fakeBatch(batches) });
  assert.deepEqual(batches[0].filter((call) => isWrite(call.args)), [], "a write is never rehearsed or batched");
  const labelReads = left.filter((call) => isLabelRead(call.args));
  assert.ok(labelReads.length >= 2, "the labels are read before the checks and again right before the write, each through `run`");
  assert.deepEqual(batches[0].filter((call) => isLabelRead(call.args)), [], "and neither is in the batch");
  assert.equal(isLabelRead(left[0].args), true, "the first thing the claim asks is still the labels, on its own");
});

test("the claimed-rows list is ONE read in the first wave: B2's held rows ask it, and B4's Regions are compared from that same answer", () => {
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const sequential: GhCall[] = [];
  claim({ run: sequentialRun(sequential, { body: WITH_REGION }) });
  claim({ run: sequentialRun(left, { body: WITH_REGION }), batch: fakeBatch(batches, { body: WITH_REGION }) });
  const isClaimedListRead = (call: GhCall) => readsRowsByLabel(call.args)?.label === CLAIM_LABEL;
  assert.equal(sequential.filter(isClaimedListRead).length, 1, "today's claim asks the claimed rows once, for B2 and B4 together");
  assert.equal(batches[0].filter(isClaimedListRead).length, 1, "the rehearsal foresaw it at B2, whose read needs no Region");
  assert.deepEqual(left.filter(isClaimedListRead), [], "so B4's comparison was answered from it and nothing was asked again");
  assert.deepEqual([...batches[0], ...beforeFirstWrite(left)].map(keyOf).toSorted(compareCodeUnits), beforeFirstWrite(sequential).map(keyOf).toSorted(compareCodeUnits),
    "every read of the one-at-a-time claim still happens exactly once");
});

test("a REFUSED read replays as the throw it was and is retried as before: the same verdict, no read dropped", () => {
  for (const word of ["blockedBy", "body", "pr"]) assertRefusedReadReplays(word);
});

test("RESUMING a row this session already holds asks the body and the edge together, and nothing about eligibility", () => {
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const mine = [{ name: CLAIM_LABEL }, { name: "session:worker-3566" }];
  const result = claim({ run: sequentialRun(left, { labels: mine }), batch: fakeBatch(batches, { labels: mine }) });
  assert.equal(result.claimed, true);
  assert.equal(batches.length, 1);
  assert.deepEqual(batches[0].map(shape).toSorted(compareCodeUnits), ["issue view blockedBy", "issue view body,labels"]);
  assert.deepEqual(left.filter((call) => call.args[0] === "pr" || call.args[1] === "list"), [], "a resume spends no round trip on a front that was never new");
});

test("a refusal BEFORE the write is still a refusal, with nothing written", () => {
  const body = "## Template\n";
  const batches: GhCall[][] = [];
  const left: GhCall[] = [];
  const result = claim({ run: sequentialRun(left, { body }), batch: fakeBatch(batches, { body }) });
  const sequential: GhCall[] = [];
  const same = claim({ run: sequentialRun(sequential, { body }) });
  assert.deepEqual(result, same);
  assert.deepEqual(left.filter((call) => isWrite(call.args)), sequential.filter((call) => isWrite(call.args)), "the writes are the one-at-a-time claim's own");
});

test("THE IMPORT: the batch helper's module is already in the claim's closure, loads without running the gate, and never reaches the claim back", () => {
  const sources = new Map<string, string>();
  const closure = new Set<string>();
  const visit = (file: string) => {
    if (closure.has(file) || !existsSync(file)) return;
    closure.add(file);
    const source = readFileSync(file, "utf8");
    sources.set(file, source);
    for (const [, from] of source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^"';]*?from\s+"(\.{1,2}\/[^"]+\.ts)"/g)) visit(resolve(dirname(file), from));
  };
  visit(resolve(here, "work-gate/reads/read-memo-and-exit.ts"));
  assert.ok(closure.size > 10, "the closure walk found the helper's imports (positive control for the emptiness below)");
  assert.equal(closure.has(resolve(here, "row-claim-program.ts")), false, "the helper's closure never imports the claim: no cycle");
  const loaded = spawnSync(process.execPath, ["--input-type=module", "-e",
    `const gate = await import(${JSON.stringify(resolve(here, "work-gate/reads/read-memo-and-exit.ts"))}); process.stdout.write(typeof gate.readWithFirstWaveTogether + typeof gate.runBatch);`],
  { encoding: "utf8", timeout: 60_000, env: { ...process.env, GH_REPO: "", GH_TOKEN: "" } });
  assert.equal(loaded.status, 0, loaded.stderr);
  assert.equal(loaded.stdout, "functionfunction", "importing it prints nothing of its own: `main` runs only when the file is the entry point");
});

test("THE WIRING: the claim reads its pre-write checks through the gate's seam and reads the labels outside it", () => {
  const source = readFileSync(resolve(here, "row-claim-program.ts"), "utf8");
  assert.match(source, /import \{[^}]*readWithFirstWaveTogether[^}]*\} from "\.\/work-gate\/reads\/read-memo-and-exit\.ts"/);
  assert.match(source, /batch = defaultBatchFor\(run\)/);
  assert.match(source, /function defaultBatchFor\([^)]*\)[^{]*\{\s*return run === defaultRun \? runBatch : undefined;/);
  const writer = source.slice(source.indexOf("\nfunction writeRowLabels("), source.indexOf("\nfunction completeClaim("));
  assert.match(writer, /readWithFirstWaveTogether\(/);
  const gate = source.slice(source.indexOf("\nfunction claimGate("), source.indexOf("\n/**", source.indexOf("\nfunction claimGate(")));
  assert.match(gate, /fetchLabels\(issueNumber, \{ repo \}\)/, "the claim gate makes the first label read");
  assert.ok(writer.indexOf("claimGate(") < writer.indexOf("readWithFirstWaveTogether("), "the first label read is not part of the rehearsal");
});
