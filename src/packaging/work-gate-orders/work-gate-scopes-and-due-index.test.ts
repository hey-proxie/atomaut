// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host is the fake (the open rows are its world's, and the arguments of the pull request reads are its stand-in lines), every `run` is a recorder that answers from a table, so the real `gh` is never reached; the memory, the tick's scopes and the due-index are files in this run's private TMPDIR
/**
 * An instant the previous tick already looked at is not due again.
 * An aged backlog row falls due one millisecond after the age, since the age check is strictly greater than `AGED_BACKLOG_MS`.
 * A failed conditional read falls back to the listing the gate always made.
 */
import { test, after, afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DUE_INDEX_ENTRY as GATE_DUE_INDEX_ENTRY, readOpenRows } from "../../work-gate/reads.ts";
import { MAX_UNCHANGED_SECONDS, OPEN_ROWS_LIMIT, defaultRun, isAmbientRun, isGhRun, readPrs, readWithFirstWaveTogether, standingFor } from "../../work-gate/reads/read-memo-and-exit.ts";
import { readPrList, writePrList, type PrEntry } from "../../pulls/pr-list-memory.ts";
import { writeTickScopes } from "../../ticks/tick-scopes.ts";
import { dueRepos, readDueIndex, writeDueIndex } from "../../readings/due-index.ts";
import type { DueEntry } from "../../readings/due-index.types.ts";
import { dueEntriesOf, recordDueInstants } from "../../work-gate/due-index-write.ts";
import { DUE_INDEX_ENTRY, TICK_SCOPES_ENV } from "../../work-tick-program.ts";
import { REPO } from "../../project/project-identity.ts";
import { BACKLOG_LABEL } from "../../project/project-vocabulary.ts";
import { AGED_BACKLOG_MS } from "../../work-gate/causes/rows-backlog.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { EnvironmentRead, OpenRowSeed, ReadRun, RecorderAnswers, StderrCaughtRead } from "./work-gate-scopes-and-due-index.types.ts";

const OTHER = "a11ign/a11y-witness";
const NOW = 2_000_000_000;
const READ_AT = NOW - 60_000;
const MAX_AGE_MS = MAX_UNCHANGED_SECONDS * 1000;

const made: string[] = [];
const directory = (): string => {
  const path = mkdtempSync(join(tmpdir(), "work-gate-scopes-"));
  made.push(path);
  return path;
};
after(() => {
  for (const path of made) rmSync(path, { recursive: true, force: true });
});

const fake = { host: createFakeCodeHost() };
beforeEach(() => {
  fake.host = createFakeCodeHost();
  substituteCodeHost(fake.host);
});
afterEach(() => forgetActivation());

/**
 * The calls a recorder was given, named by what they ask: the open list at a page size, or one pull request.
 * @param calls the argument lists the recorder was called with
 */
const named = (calls: string[][]): string[] => calls.map(([verb, first]) => (verb === "fake-open-pull-list" ? `list ${first}` : (verb === "fake-pull-view" ? `view ${first}` : verb)));
const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : Number(a > b));

/**
 * A pull request as `pr list --json` shapes one: no `state`, and no paged files (`changedFiles` 0 is a complete list).
 * @param number the pull request's number
 * @param extra the fields that replace the defaults
 */
const pr = (number: number, extra: Record<string, unknown> = {}): PrEntry => ({
  number, isDraft: false, headRefOid: `sha${number}`, title: `PR ${number}`, files: [], changedFiles: 0, ...extra,
});

const seeded = (root: string, prs: PrEntry[], readAtMs = READ_AT) => {
  const memoryPath = join(root, "open-prs.json");
  writePrList({ path: memoryPath, repo: REPO, prs, readAtMs });
  return memoryPath;
};

const scopesFile = (root: string, scopes: Parameters<typeof writeTickScopes>[0]["scopes"]) => {
  const path = join(root, "tick-scopes.json");
  writeTickScopes({ path, scopes });
  return path;
};

const scopedRead = (scope: Parameters<typeof writeTickScopes>[0]["scopes"][number]) => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7)]);
  const tickScopesPath = scopesFile(root, [scope]);
  return { ...recorder({ list: [pr(7)], views: {} }), memoryPath, tickScopesPath };
};

/**
 * A recorder: the open list answers `list`, the view of pull request N answers `views[N]`, and anything else is a failure the test would see. The arguments are the code host's (the fake's are stand-in lines).
 * @param given the open list and the views the recorder answers from
 * @param given.list the pull requests the open list answers with
 * @param given.views the view answered for each pull request number
 */
function recorder({ list, views }: RecorderAnswers) {
  const calls: string[][] = [];
  const run = (arguments_: string[]): string => {
    calls.push(arguments_);
    if (arguments_[0] === "fake-open-pull-list") return JSON.stringify(list);
    if (arguments_[0] === "fake-pull-view") {
      if (!Object.hasOwn(views, Number(arguments_[1]))) throw new Error(`no view for #${arguments_[1]}`);
      return JSON.stringify(views[Number(arguments_[1])]);
    }
    throw new Error(`unexpected call ${arguments_.join(" ")}`);
  };
  return { run, calls };
}

test("POSITIVE CONTROL: a webhook tick naming one remembered pull request views that one and lists nothing", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7), pr(5)]);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]);
  const { run, calls } = recorder({ list: [], views: { 5: { ...pr(5, { title: "moved" }), state: "OPEN" } } });
  const prs = readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: readPrs ignores the scopes and reads whole -> a `pr list` call appears here and the test is red.
  assert.deepEqual(named(calls), ["view 5"]);
  assert.deepEqual(prs?.map((entry) => [entry.number, entry.title]), [[7, "PR 7"], [5, "moved"]]);
});

test("a pull request that closed or merged leaves the remembered list", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7), pr(5)]);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]);
  const { run } = recorder({ list: [], views: { 5: { ...pr(5), state: "MERGED" } } });
  const prs = readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: a merged entry kept in the list -> [7, 5] and the test is red.
  assert.deepEqual(prs?.map((entry) => entry.number), [7]);
});

test("a pull request opened since the list was read joins it", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7)]);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 9 }]);
  const { run } = recorder({ list: [], views: { 9: { ...pr(9), state: "OPEN" } } });
  const prs = readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: only entries already in the memory are patched -> [7] and the test is red.
  assert.deepEqual(prs?.map((entry) => entry.number), [9, 7]);
});

test("a tick with no remembered list reads whole, and remembers what it read", () => {
  const root = directory();
  const memoryPath = join(root, "open-prs.json");
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 3 }]);
  const { run, calls } = recorder({ list: [pr(3)], views: {} });
  const prs = readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  assert.deepEqual(named(calls), ["list 20"]);
  assert.deepEqual(prs?.map((entry) => entry.number), [3]);
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the whole read is not remembered -> the next tick finds nothing and reads whole again; this read is then "missing" and the test is red.
  const memory = readPrList({ path: memoryPath, repo: REPO, nowMs: NOW, maxAgeMs: MAX_AGE_MS });
  assert.equal(memory.ok, true);
  assert.equal(memory.ok && memory.readAtMs, NOW);
});

test("a remembered list older than the reconcile is read whole", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7)], NOW - MAX_AGE_MS - 1);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 7 }]);
  const { run, calls } = recorder({ list: [pr(7), pr(4)], views: {} });
  const prs = readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the age is not checked -> the single `pr view` appears and the test is red.
  assert.deepEqual(named(calls).map((call) => call.split(" ", 1)[0]), ["list"]);
  assert.deepEqual(prs?.map((entry) => entry.number), [7, 4]);
});

/**
 * What `readPrs` wrote to stderr while it ran.
 * @param read the read to run while stderr is caught
 */
function stderrOf(read: StderrCaughtRead): string {
  const sink = redirectStderr();
  try {
    read();
    return sink.text();
  } finally {
    sink.restore();
  }
}

function redirectStderr() {
  const write = process.stderr.write;
  let said = "";
  process.stderr.write = ((chunk: string | Uint8Array) => { said += String(chunk); return true; }) as typeof process.stderr.write;
  return { text: () => said, restore: () => { process.stderr.write = write; } };
}

test("a repository with no open pull requests says nothing about reading whole: an empty list is never remembered, so its old entry ages for as long as it stays empty", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7)], NOW - MAX_AGE_MS - 1);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 7 }]);
  const empty = recorder({ list: [], views: {} });
  const said = stderrOf(() => readPrs({ run: empty.run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW }));
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the line is written before the read, as it was -> it repeats each tick for the whole empty stretch (60 ticks on 2026-10-13) and the test is red.
  assert.equal(said, "");
  const full = recorder({ list: [pr(7)], views: {} });
  const spoke = stderrOf(() => readPrs({ run: full.run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW }));
  assert.match(spoke, /the open list is read whole \(too-old: /);
});

test("a commit scope names no remembered pull request, so the list is read whole", () => {
  const { run, calls, memoryPath, tickScopesPath } = scopedRead({ repo: REPO, kind: "sha", sha: "deadbeef" });
  readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: a sha scope is treated as nothing to read -> no `pr list`, and the test is red.
  assert.deepEqual(named(calls).map((call) => call.split(" ", 1)[0]), ["list"]);
});

test("a view that fails reads the whole list, never the half-patched memory", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7)]);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]);
  const { run, calls } = recorder({ list: [pr(5), pr(7)], views: {} });
  const prs = readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: a failed view answers the memory unpatched -> [7] and no second call, and the test is red.
  assert.deepEqual(named(calls).map((call) => call.split(" ", 1)[0]), ["view", "list"]);
  assert.deepEqual(prs?.map((entry) => entry.number), [5, 7]);
});

test("NEGATIVE CONTROL: poll mode (no scopes file) reads whole exactly as before, and writes no memory", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7)]);
  scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]);
  const { run, calls } = recorder({ list: [pr(8)], views: { 5: { ...pr(5), state: "OPEN" } } });
  const prs = readPrs({ run, conditional: null, home: true, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the scoped path runs without a scopes file -> a `pr view` appears here and the test is red.
  assert.deepEqual(named(calls), ["list 20"]);
  assert.deepEqual(prs?.map((entry) => entry.number), [8]);
  const memory = readPrList({ path: memoryPath, repo: REPO, nowMs: NOW, maxAgeMs: MAX_AGE_MS });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: poll mode remembers its list -> readAtMs moves to NOW and the test is red.
  assert.equal(memory.ok && memory.readAtMs, READ_AT);
});

test("NEGATIVE CONTROL: another repository's read stays whole even when a scopes file names pull requests", () => {
  const { run, calls, memoryPath, tickScopesPath } = scopedRead({ repo: REPO, kind: "pr", number: 7 });
  readPrs({ run, conditional: null, home: false, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the home check is dropped -> the memory answers with no call and the test is red.
  assert.deepEqual(named(calls).map((call) => call.split(" ", 1)[0]), ["list"]);
});

function withTickScopesEnvironment(tickScopesPath: string, read: EnvironmentRead) {
  const restore = overrideTickScopesEnvironment(tickScopesPath);
  try {
    read();
  } finally {
    restore();
  }
}

function overrideTickScopesEnvironment(value: string) {
  const before = process.env[TICK_SCOPES_ENV];
  process.env[TICK_SCOPES_ENV] = value;
  return () => {
    if (before === undefined) delete process.env[TICK_SCOPES_ENV];
    else process.env[TICK_SCOPES_ENV] = before;
  };
}

test("the tick's variable is read from the environment, under the name the tick hands it", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7), pr(5)]);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]);
  withTickScopesEnvironment(tickScopesPath, () => {
    const { run, calls } = recorder({ list: [], views: { 5: { ...pr(5), state: "OPEN" } } });
    readPrs({ run, conditional: null, home: true, memoryPath, nowMs: NOW });
    // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
    // Mutation: the gate reads a different variable name than `work-tick.ts` hands it -> a whole `pr list` appears here and the test is red.
    assert.deepEqual(named(calls), ["view 5"]);
  });
});

test("the due-index file is the one the tick reads", () => {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the gate writes its due-index under another name -> the tick never sees a dated wait come due and the test is red.
  assert.equal(DUE_INDEX_ENTRY, "due-index.json");
});

test("a dated wait's instant reaches the due-index and comes due at that instant", () => {
  const root = directory();
  const path = join(root, "due-index.json");
  const rows = [
    { number: 11, body: "Not-before: 2026-10-12T16:00:00Z", labels: [], createdAt: "2026-10-01T00:00:00Z" },
    { number: 12, body: "Fleet-hold-until: 2026-10-13T08:00:00Z", labels: [], createdAt: "2026-10-01T00:00:00Z" },
    { number: 13, body: "", labels: [{ name: BACKLOG_LABEL }], createdAt: "2026-10-10T00:00:00Z" },
    { number: 14, body: "no date here", labels: [], createdAt: "2026-10-10T00:00:00Z" },
  ];
  const agedAt = Date.parse("2026-10-10T00:00:00Z") + AGED_BACKLOG_MS + 1;
  const entries: DueEntry[] = [
    { number: 11, dueAtMs: Date.parse("2026-10-12T16:00:00Z"), kind: "not-before" },
    { number: 12, dueAtMs: Date.parse("2026-10-13T08:00:00Z"), kind: "fleet-hold-until" },
    { number: 13, dueAtMs: agedAt, kind: "aged-backlog" },
  ];
  assert.deepEqual(dueEntriesOf(rows), entries);
  recordDueInstants({ path, repo: REPO, rows });
  const read = readDueIndex(path);
  assert.equal(read.status, "ok");
  assert.deepEqual(read.index[REPO], entries);
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the aged backlog instant drops its one millisecond -> the row is due at the boundary itself, not one ms after, and this is red.
  assert.deepEqual(dueRepos({ index: read.index, afterMs: null, nowMs: Date.parse("2026-10-11T00:00:00Z") }), []);
  assert.deepEqual(dueRepos({ index: read.index, afterMs: null, nowMs: Date.parse("2026-10-12T16:00:00Z") }), [REPO]);
  assert.deepEqual(dueRepos({ index: read.index, afterMs: Date.parse("2026-10-12T16:00:00Z"), nowMs: Date.parse("2026-10-12T16:30:00Z") }), []);
});

test("writing one repository's due instants keeps the others' and drops its own when it has none", () => {
  const root = directory();
  const path = join(root, "due-index.json");
  writeDueIndex({ path, repo: OTHER, entries: [{ number: 2, dueAtMs: 5, kind: "not-before" }] });
  recordDueInstants({ path, repo: REPO, rows: [{ number: 11, body: "Not-before: 2026-10-12T16:00:00Z", labels: [], createdAt: "2026-10-01T00:00:00Z" }] });
  assert.deepEqual(Object.keys(readDueIndex(path).index ?? {}).toSorted(byCodeUnit), [OTHER, REPO].toSorted(byCodeUnit));
  recordDueInstants({ path, repo: REPO, rows: [] });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: an empty write keeps the repository's old entries -> REPO is still listed and the test is red.
  assert.deepEqual(Object.keys(readDueIndex(path).index ?? {}), [OTHER]);
});

test("a scope list of [] serves the remembered list as it is, with no call", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7), pr(5)]);
  const tickScopesPath = scopesFile(root, []);
  const { run, calls } = recorder({ list: [], views: {} });
  const got = readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: an empty scope list is read as "unknown" -> a whole `pr list` is asked for and both assertions are red.
  assert.deepEqual(calls, []);
  assert.deepEqual(got?.map((each: any) => each.number).toSorted((a: number, b: number) => a - b), [5, 7]);
});

test("a refused read is null, never an empty list, on the whole path and after a failed view", () => {
  const root = directory();
  assert.equal(readPrs({ run: refuse, conditional: null, home: true, tickScopesPath: scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]), memoryPath: join(root, "none.json"), nowMs: NOW }), null);
  const memoryPath = seeded(root, [pr(5)]);
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: a refused whole read after a failed view returns the remembered list -> a stale list is served as a reading and this is red.
  assert.equal(readPrs({ run: refuse, conditional: null, home: true, tickScopesPath: scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]), memoryPath, nowMs: NOW }), null);
});

test("the code host holds the view the narrowed read asks for, and the gate spawns none of its own", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(12), pr(5)]);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 12 }]);
  const { run, calls } = recorder({ list: [], views: { 12: { ...pr(12), state: "OPEN" } } });
  readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  assert.deepEqual(named(calls), ["view 12"]);
  assert.match(calls[0]![2]!, /,state$/);
});

/**
 * A refusal: the open rows are the code host's, so the `run` the gate hands the read is never used.
 * @param commandArguments the arguments of a call that must never run
 */
const noRun = (commandArguments: string[]): string => { throw new Error(`the fake code host acts on its own state: no gh is run for ${commandArguments.join(" ")}`); };
const refuse = (): string => { throw new Error("HTTP 403: rate limit"); };
/** Opens `rows` in the world the active code host holds. */
const open = (rows: OpenRowSeed[]): void => {
  for (const row of rows) fake.host.rowsWorld.rows.set(row.number, { ...row, state: "OPEN", closedAt: null, comments: [], blockedBy: [], onBoard: false, boardStatus: null });
};
const DATED: OpenRowSeed[] = [{ number: 11, title: "t", labels: [], body: "Not-before: 2026-10-12T16:00:00Z", createdAt: "2026-10-01T00:00:00Z" }];

test("the due-index file the gate names is the one the tick reads", () => {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the gate's copy of the name drifts from `work-tick.ts` -> the tick reads an index nothing writes and this is red.
  assert.equal(GATE_DUE_INDEX_ENTRY, DUE_INDEX_ENTRY);
});

test("POSITIVE CONTROL: in webhook mode the open rows the gate reads reach the due-index, and the tick's dueRepos reads them back", () => {
  const root = directory();
  const dueIndexPath = join(root, "due-index.json");
  open(DATED);
  const rows = readOpenRows({ run: noRun, conditional: null, webhook: true, dueIndexPath });
  assert.equal(rows?.length, 1);
  const read = readDueIndex(dueIndexPath);
  assert.equal(read.status, "ok");
  const at = Date.parse("2026-10-12T16:00:00Z");
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: readOpenRows never records -> the index is missing, `read.index[REPO]` is undefined and this is red.
  assert.deepEqual(read.index[REPO], [{ number: 11, dueAtMs: at, kind: "not-before" }]);
  assert.deepEqual(dueRepos({ index: read.index, afterMs: at - 1000, nowMs: at + 1000 }), [REPO]);
  assert.deepEqual(dueRepos({ index: read.index, afterMs: at - 2000, nowMs: at - 1000 }), []);
});

test("NEGATIVE CONTROL: poll mode makes the same call, returns the same rows and writes no index", () => {
  const root = directory();
  const dueIndexPath = join(root, "due-index.json");
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the write ignores the mode -> the file exists and this is red.
  open(DATED);
  assert.deepEqual(readOpenRows({ run: noRun, conditional: null, webhook: false, dueIndexPath })?.map(({ number, body }) => ({ number, body })), DATED.map(({ number, body }) => ({ number, body })));
  assert.equal(readDueIndex(dueIndexPath).status, "missing");
});

test("a list at the row cap may be cut, so it records nothing and keeps what an earlier pass wrote", () => {
  const root = directory();
  const dueIndexPath = join(root, "due-index.json");
  writeDueIndex({ path: dueIndexPath, repo: REPO, entries: [{ number: 9, dueAtMs: 7, kind: "not-before" }] });
  open(Array.from({ length: OPEN_ROWS_LIMIT }, (_, index) => ({ number: index + 1, title: "t", labels: [], body: "", createdAt: "2026-10-01T00:00:00Z" })));
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the cap check is dropped -> the cut list replaces the entries with none and this is red.
  assert.equal(readOpenRows({ run: noRun, conditional: null, webhook: true, dueIndexPath })?.length, OPEN_ROWS_LIMIT);
  assert.deepEqual(readDueIndex(dueIndexPath).index?.[REPO], [{ number: 9, dueAtMs: 7, kind: "not-before" }]);
});

test("a due-index that cannot be written is said and the rows are still returned", () => {
  const root = directory();
  const said = stderrOf(() => {
    writeFileSync(join(root, "blocker"), "");
    open(DATED);
    const rows = readOpenRows({ run: noRun, conditional: null, webhook: true, dueIndexPath: join(root, "blocker", "due-index.json") });
    assert.equal(rows?.length, 1);
  });
  assert.match(said, /the due instants could not be recorded/);
});

test("the gate's own reads are ambient, and a lane aimed at another repository is not, so only the checkout's repository is narrowed or recorded", () => {
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the first wave's wrappers are not marked ambient -> the production path (`readTrackerLanes` reads through them) never narrows or records, and this is red.
  const seen: ReadRun[] = [];
  readWithFirstWaveTogether((read) => { seen.push(read); return null; }, { run: defaultRun, batch: (calls) => calls.map(() => ({ stdout: "[]" })) });
  assert.equal(seen.length, 2, "the rehearsal and the real pass");
  assert.deepEqual(seen.map(isAmbientRun), [true, true]);
  assert.equal(isAmbientRun(defaultRun), true);
  const aimed = standingFor(defaultRun, (arguments_: string[]) => defaultRun(arguments_, "other/repo"));
  assert.equal(isGhRun(aimed), true);
  assert.equal(isAmbientRun(aimed), false);
  assert.equal(isAmbientRun(() => "[]"), false);
});

test("NEGATIVE CONTROL: an empty list of rows (the first wave's rehearsal answer) records nothing and keeps what an earlier pass wrote", () => {
  const root = directory();
  const dueIndexPath = join(root, "due-index.json");
  writeDueIndex({ path: dueIndexPath, repo: REPO, entries: [{ number: 9, dueAtMs: 7, kind: "not-before" }] });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the emptiness check is dropped -> the stand-in `[]` replaces the entries with none and this is red.
  assert.deepEqual(readOpenRows({ run: noRun, conditional: null, webhook: true, dueIndexPath }), []);
  assert.deepEqual(readDueIndex(dueIndexPath).index?.[REPO], [{ number: 9, dueAtMs: 7, kind: "not-before" }]);
});

test("NEGATIVE CONTROL: an empty whole list is never remembered, so a stand-in `[]` cannot be served as the repository's list", () => {
  const root = directory();
  const memoryPath = join(root, "open-prs.json");
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]);
  const { run } = recorder({ list: [], views: {} });
  // eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
  // Mutation: the emptiness check is dropped -> the memory holds `[]` for the repository and this is red.
  assert.deepEqual(readPrs({ run, conditional: null, home: true, tickScopesPath, memoryPath, nowMs: NOW }), []);
  const memory = readPrList({ path: memoryPath, repo: REPO, nowMs: NOW, maxAgeMs: MAX_AGE_MS });
  assert.equal(memory.ok, false);
});

test("the narrowed path never consults the conditional reader, and the whole path hands it the read as before", () => {
  const root = directory();
  const memoryPath = seeded(root, [pr(7), pr(5)]);
  const tickScopesPath = scopesFile(root, [{ repo: REPO, kind: "pr", number: 5 }]);
  const asked: string[] = [];
  const conditional = { ask: (path: string) => { asked.push(path); throw new Error("no REST read on the narrowed path"); }, dir: root, now: NOW, repo: REPO };
  const { run, calls } = recorder({ list: [pr(8)], views: { 5: { ...pr(5), state: "OPEN" } } });
  const narrowed = readPrs({ run, conditional, home: true, tickScopesPath, memoryPath, nowMs: NOW });
  assert.deepEqual(narrowed?.map((entry) => entry.number), [7, 5].toSorted((a, b) => b - a));
  assert.deepEqual(asked, []);
  assert.deepEqual(named(calls), ["view 5"]);
  const stale = join(root, "none.json");
  const whole = recorder({ list: [pr(8)], views: {} });
  assert.deepEqual(readPrs({ run: whole.run, conditional, home: true, tickScopesPath, memoryPath: stale, nowMs: NOW })?.map((entry) => entry.number), [8]);
  assert.notDeepEqual(asked, []);
});
