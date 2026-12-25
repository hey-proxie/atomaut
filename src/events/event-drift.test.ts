// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the probes and the incident rows are the fake code host's (A11-160, step 9); no program is ever run
/**
 * Every test drives `refreshTickSnapshot` against the fake code host with the filer injected, so no `gh` is reached.
 * The host is set before the dynamic import of `event-drift.ts`, because `ci-failure-class.ts` resolves its checkout when it is imported.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Run } from "../ci-failure-class/shared-failure-groups.types.ts";
import type { AskedProbe, Accepts, Drift, GhRun, HeldTag, HostState, ProbeReading, ReconcileOptions, ReconcileReadOptions } from "./event-drift.types.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { ProbeFacts } from "../plugins/contracts/code-host-rows-readouts.types.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";

const SCRATCH = temporaryDirectoryForFile("event-drift-");
const PROJECT = join(SCRATCH, "project");
cpSync(fileURLToPath(new URL("../packaging/fixtures/org-health/project", import.meta.url)), PROJECT, { recursive: true });
const HOST_FILE = join(SCRATCH, "host.json");
writeFileSync(HOST_FILE, JSON.stringify({ schema: 1, home: SCRATCH, binDir: join(SCRATCH, "bin"), primary: "fixture", projects: [{ id: "fixture", checkout: PROJECT }],
  gh: { workers: join(SCRATCH, "workers"), leads: join(SCRATCH, "leads"), leadsHeader: [], leadsWorkspaces: [] } }));
process.env.ATOMAUT_HOST = HOST_FILE;
const { countSuppressed, fileDrift, groupOf, probeName, readSuppressed, suppressedPath } = await import("./event-drift.ts");
const { refreshTickSnapshot, probePaths } = await import("../ticks/tick-snapshot.ts");
const { SHARED_FAILURE_LABEL } = await import("../ci/ci-failure-class.ts");

const SEC = 1000;
const DAY = "2026-10-11";
const T0 = Date.parse("2026-10-11T19:00:00Z");
const REPO = "a11ign/agent-org";
const RECONCILE_SECONDS = 20 * 60;
const [ISSUES, RUNS] = probePaths(REPO);
const healthy = (changed: string[] = []) => ({ changed: new Set(changed), healthy: true, reconcileEverySeconds: RECONCILE_SECONDS });

/**
 * What an issues list or an Actions answer lists: one item per `updated_at`; the newest of them and how many there are.
 * @param updated the `updated_at` of each item listed
 */
const listOf = (...updated: string[]): ProbeFacts => ({ newest: updated.toSorted(compareCodeUnits).at(-1) ?? null, count: updated.length });
const ISSUES_BODY = listOf("2026-10-11T18:00:00Z", "2026-10-11T17:00:00Z");
const ISSUES_NEW_ITEM = listOf("2026-10-11T19:05:00Z", "2026-10-11T18:00:00Z", "2026-10-11T17:00:00Z");
const ISSUES_NEWER = listOf("2026-10-11T19:50:00Z", "2026-10-11T19:05:00Z", "2026-10-11T18:00:00Z", "2026-10-11T17:00:00Z");
const RUNS_BODY = listOf("2026-10-11T18:30:00Z");
const RUNS_NEW_RUN = listOf("2026-10-11T19:06:00Z", "2026-10-11T18:30:00Z");

/** The fake code host of the running test: one per test, so the incident rows a reconcile files are still there at the next reconcile. */
const hostState: HostState = { current: null };
const hostOfTest = () => (hostState.current ??= createFakeCodeHost());
afterEach(() => { forgetActivation(); hostState.current = null; });

/**
 * `steady`'s reading of a path: the tag held since the baseline, and the content it was read with.
 * @param path the probe's path
 */
const steadyReading = (path: string): ProbeReading => ({ tag: "t1", facts: path.includes("/actions/runs") ? RUNS_BODY : ISSUES_BODY });
/**
 * The probes' answers: the reading chosen per path. Installed by a refresh, as the fake code host's world.
 * @param readingFor the reading chosen for the path asked
 */
const gh = (readingFor: GhRun): GhRun => readingFor;
/** Every probe asked of the code host since a test last emptied this, across the hosts it installed: the path and the tag held. */
const asked: AskedProbe[] = [];

/**
 * `steady`, but the probe at `path` answers `reading` instead.
 * @param path the probe's path
 * @param reading what the probe answers
 */
const instead = (path: string, reading: ProbeReading): GhRun => gh((p) => (p === path ? reading : steadyReading(p)));
const steady = gh(steadyReading);
const issuesMoved = instead(ISSUES, { tag: "t2", facts: ISSUES_NEW_ITEM });
const runsMoved = instead(RUNS, { tag: "t2", facts: RUNS_NEW_RUN });
/** A new ETag over the SAME items: how an anonymous and an authenticated read of one list differ. */
const sameBodyNewTag = instead(ISSUES, { tag: "t2", facts: ISSUES_BODY });
/**
 * Every repository in `repos` has a new issue at the top of its list.
 * @param repos the repositories that moved
 */
const everyMoved = (repos: string[]): GhRun => gh((path) => (repos.some((r) => probePaths(r)[0] === path) ? { tag: "t2", facts: ISSUES_NEW_ITEM } : steadyReading(path)));

/**
 * A filer that records each pass's drifts and answers `isAccepted` (a refused filing is `false`).
 * @param isAccepted answers each filing: `true` when it is accepted
 */
const filer = (isAccepted: Accepts = () => true) => {
  const filed: Drift[][] = [];
  return { filed, fileDrift: (drifts: readonly Drift[]) => { filed.push([...drifts]); return isAccepted(); } };
};

/** The runner `fileDrift` is handed: the fake code host acts on its world, so nothing is ever run. */
const NO_GH: Run = () => { throw new Error("the fake code host runs nothing"); };

/**
 * The incident rows `fileDrift` files, as the fake code host's world keeps them: the open and closed rows are read from it, a filing adds one, a join edits one. `fileDrift` is the real one, run over
 * the world, so a join and a fold are read back from the rows and not assumed. `rows` are the incident rows the world holds now, in the order they were filed.
 */
function incidentStore() {
  const world = hostOfTest().rowsWorld;
  const logs: string[] = [];
  return {
    get rows() { return world.rows.values().filter((row) => row.labels.includes(SHARED_FAILURE_LABEL)).toArray(); },
    logs,
    close: (number: number, atMs: number) => {
      const row = world.rows.get(number)!;
      row.state = "CLOSED";
      row.closedAt = new Date(atMs).toISOString();
    },
    fileDrift: (drifts: readonly Drift[]) => fileDrift(drifts, { run: NO_GH, log: (line) => { logs.push(line); } }),
  };
}

/**
 * A cache directory that has been read once at T0 (baseline: no drift is possible on a first reading).
 * @param repos the repositories read at the baseline
 */
function baselined(repos: string[] = [REPO]) {
  const directory = temporaryDirectory("event-drift-");
  answering(steady, repos);
  refreshTickSnapshot({ repos, homeRepo: REPO, configDir: directory, nowMs: T0, events: healthy() });
  return directory;
}
/**
 * Installs the test's fake code host answering 200 with the reading `readingFor` names for each path of `repos` (and refusing the probes of any other repository).
 * @param readingFor the reading each probe path is answered with
 * @param repos the repositories whose probes answer
 */
function answering(readingFor: GhRun, repos: string[]): void {
  const { readouts } = hostOfTest().rowsWorld.tail;
  readouts.probeAsks = asked;
  readouts.probes.clear();
  for (const repository of repos) for (const path of probePaths(repository)) readouts.probes.set(path, { status: 200, etag: `"${readingFor(path).tag}"`, facts: readingFor(path).facts });
  substituteCodeHost(hostOfTest());
}
const reconcileAll = (directory: string, repos: string[], { run, at, injectedFiler, changed = [] }: ReconcileOptions) => {
  answering(run, repos);
  return refreshTickSnapshot({ repos, homeRepo: REPO, configDir: directory, nowMs: T0 + at * SEC, events: healthy(changed), fileDrift: injectedFiler.fileDrift });
};
const reconcile = (directory: string, run: GhRun, { at, f, changed = [] }: ReconcileReadOptions) => reconcileAll(directory, [REPO], { run, at, injectedFiler: f, changed });

test("POSITIVE CONTROL: a probe whose tag AND content moved at a reconcile with no event files one incident naming the repository, the window and the probe", () => {
  const directory = baselined();
  const injectedFiler = filer();
  const lines = reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS, f: injectedFiler });
  assert.equal(injectedFiler.filed.length, 1);
  assert.deepEqual(injectedFiler.filed[0], [{ repo: REPO, probe: "issues list", windowStartS: T0 / SEC, nowS: T0 / SEC + RECONCILE_SECONDS }]);
  assert.match(lines[0], /MISSED DELIVERY inferred from the issues list probe, incident filed/);
  const later = filer();
  reconcile(baselined(), runsMoved, { at: RECONCILE_SECONDS, f: later });
  assert.equal(later.filed[0][0].probe, "actions/runs", "the other probe names itself");
});

test("NEGATIVE CONTROL: a probe that moved with an event naming the repository is not drift, and an unchanged probe is not either", () => {
  const withEvent = filer();
  const lines = reconcile(baselined(), issuesMoved, { at: RECONCILE_SECONDS, f: withEvent, changed: [REPO.toUpperCase()] });
  assert.deepEqual(withEvent.filed, [], "an event in the queue explains the move, whatever case GitHub spells the repository in");
  assert.doesNotMatch(lines[0], /MISSED DELIVERY/);
  const quiet = filer();
  reconcile(baselined(), steady, { at: RECONCILE_SECONDS, f: quiet });
  assert.deepEqual(quiet.filed, []);
});

test("POSITIVE CONTROL (agent-org#1431): an event that named the repository after its baseline explains the move at the due reconcile, so no drift is filed; the next baseline is that reconcile's read", () => {
  const directory = baselined();
  const injectedFiler = filer();
  reconcile(directory, issuesMoved, { at: 60, f: injectedFiler, changed: [REPO] });
  const due = reconcile(directory, issuesMoved, { at: 60 + RECONCILE_SECONDS, f: injectedFiler });
  assert.deepEqual(injectedFiler.filed, [], "the baseline is older than the event, but the event named the repository after it was read");
  assert.doesNotMatch(due[0], /MISSED DELIVERY/);
  assert.match(due[0], /CHANGED \(no event\)/);
  reconcile(directory, instead(ISSUES, { tag: "t3", facts: ISSUES_NEWER }), { at: 60 + 2 * RECONCILE_SECONDS, f: injectedFiler });
  assert.deepEqual(injectedFiler.filed, [[{ repo: REPO, probe: "issues list", windowStartS: (T0 + (60 + RECONCILE_SECONDS) * SEC) / SEC, nowS: (T0 + (60 + 2 * RECONCILE_SECONDS) * SEC) / SEC }]]);
});

test("the window of a drift starts at the time its baseline was READ, even when a later tick re-read the content on the poll path while the receiver was down (agent-org#1431)", () => {
  const directory = baselined();
  const injectedFiler = filer();
  answering(steady, [REPO]);
  refreshTickSnapshot({ repos: [REPO], homeRepo: REPO, configDir: directory, nowMs: T0 + 60 * SEC, events: { ...healthy(), healthy: false }, fileDrift: injectedFiler.fileDrift });
  const lines = reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS, f: injectedFiler });
  assert.deepEqual(injectedFiler.filed, [[{ repo: REPO, probe: "issues list", windowStartS: (T0 + 60 * SEC) / SEC, nowS: T0 / SEC + RECONCILE_SECONDS }]], "the content was read at T0+60, not at the T0 the window was last moved");
  assert.match(lines[0], /MISSED DELIVERY inferred from the issues list probe, incident filed/);
});

test("NEGATIVE CONTROL: a tag that moved over the SAME content is not drift and files nothing, while the probe still says CHANGED", () => {
  const directory = baselined();
  const injectedFiler = filer();
  const lines = reconcile(directory, sameBodyNewTag, { at: RECONCILE_SECONDS, f: injectedFiler });
  assert.deepEqual(injectedFiler.filed, [], "a new ETag over the same items is not a missed delivery");
  assert.doesNotMatch(lines[0], /MISSED DELIVERY/);
  assert.match(lines[0], /CHANGED \(no event\)/);
});

test("a tag that moved over the same content is counted for the day, not filed, and the content is carried so the next such tag is counted too", () => {
  const directory = baselined();
  reconcile(directory, sameBodyNewTag, { at: RECONCILE_SECONDS, f: filer() });
  reconcile(directory, instead(ISSUES, { tag: "t3", facts: ISSUES_BODY }), { at: 2 * RECONCILE_SECONDS, f: filer() });
  const tally = readSuppressed(suppressedPath(join(directory, "read-cache")));
  assert.equal(tally[DAY], 2);
});

test("the tally keeps the last 14 UTC days and nothing older", () => {
  const path = join(temporaryDirectory("event-drift-tally-"), "suppressed.json");
  for (let day = 0; day < 16; day++) countSuppressed(path, Date.parse("2026-10-01T12:00:00Z") + day * 24 * 3600 * SEC, 1);
  const kept = Object.keys(readSuppressed(path));
  assert.equal(kept.length, 14);
  assert.equal(kept[0], "2026-10-16");
  assert.equal(kept.at(-1), "2026-10-03");
});

test("a repository not yet due is not probed at all, and a first reading is a baseline, never drift", () => {
  const directory = baselined();
  asked.length = 0;
  const injectedFiler = filer();
  reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS - 1, f: injectedFiler });
  assert.deepEqual([asked.length, injectedFiler.filed.length], [0, 0], "inside the window a quiet tick still asks GitHub nothing");
  const fresh = filer();
  answering(issuesMoved, [REPO]);
  refreshTickSnapshot({ repos: [REPO], homeRepo: REPO, configDir: temporaryDirectory("event-drift-first-"), nowMs: T0, events: healthy(), fileDrift: fresh.fileDrift });
  assert.deepEqual(fresh.filed, [], "no tag was held, so there is nothing the probe moved from");
});

test("a tag held WITHOUT the content it was read with (a file written before this check) is a baseline: a move is not confirmed by content", () => {
  const directory = baselined();
  const path = join(directory, "read-cache", "etags.json");
  const tags = JSON.parse(readFileSync(path, "utf8"));
  for (const held of Object.values(tags) as HeldTag[]) delete held.facts;
  writeFileSync(path, JSON.stringify(tags));
  const injectedFiler = filer();
  const lines = reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS, f: injectedFiler });
  assert.deepEqual(injectedFiler.filed, []);
  assert.match(lines[0], /CHANGED \(no event\)/);
});

test("a moved tag whose body listed nothing the code host could confirm is not confirmed, so it is not drift", () => {
  const injectedFiler = filer();
  const lines = reconcile(baselined(), instead(ISSUES, { tag: "t2", facts: undefined }), { at: RECONCILE_SECONDS, f: injectedFiler });
  assert.deepEqual(injectedFiler.filed, []);
  assert.match(lines[0], /CHANGED/);
});

test("the probe pair runs ONCE at a due reconcile, and the same drift is not filed again by the next ticks; a second reconcile that finds the repository moved again joins the OPEN row", () => {
  const directory = baselined();
  asked.length = 0;
  const store = incidentStore();
  reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS, f: store });
  assert.equal(asked.length, 2);
  assert.equal(store.rows.length, 1, "the first reconcile files one row");
  const first = store.rows[0].body;
  reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS + 60, f: store });
  reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS + 120, f: store });
  assert.equal(store.rows.length, 1, "per tick it is filed once: the window moved when it was");
  assert.equal(asked.length, 2, "and the following ticks asked nothing");
  reconcile(directory, instead(ISSUES, { tag: "t3", facts: ISSUES_NEWER }), { at: 2 * RECONCILE_SECONDS, f: store });
  assert.equal(store.rows.length, 1, "a second reconcile that finds the same repository moved again joins the open row and files no second one");
  assert.deepEqual(store.rows.map((row) => row.state), ["OPEN"]);
  assert.equal(store.rows[0].body, first, "and the join leaves the first window in the row's Step, as it was filed");
  assert.match(first, /reconcile window 2026-10-11T19:00:00Z to 2026-10-11T19:20:00Z/);
});

test("a repository set that moves again within the quiet window after its row CLOSED is folded into that row; after the window it files a row of its own", () => {
  const directory = baselined();
  const store = incidentStore();
  reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS, f: store });
  const closedAt = 2 * RECONCILE_SECONDS;
  store.close(store.rows[0].number, T0 + closedAt * SEC);
  reconcile(directory, instead(ISSUES, { tag: "t3", facts: ISSUES_NEWER }), { at: closedAt, f: store });
  assert.equal(store.rows.length, 1, "inside the quiet window the closed row takes it: no row is filed");
  assert.deepEqual(store.rows.map((row) => row.state), ["CLOSED"]);
  assert.match(store.logs.join(""), new RegExp(`${REPO} moved again within the quiet window after incident #${store.rows[0].number} closed; folded into it, no row filed`));
  const ISSUES_NEWEST = listOf("2026-10-12T10:00:00Z", "2026-10-11T19:50:00Z");
  const late = closedAt + 24 * 60 * 60 + RECONCILE_SECONDS;
  reconcile(directory, instead(ISSUES, { tag: "t4", facts: ISSUES_NEWEST }), { at: late, f: store });
  assert.equal(store.rows.length, 2, "past the quiet window the next move is a row of its own");
  assert.deepEqual(store.rows.map((row) => row.state), ["CLOSED", "OPEN"]);
});

test("a DIFFERENT repository set that drifts while the first row is open files its own row, and the first row is left as it was", () => {
  const OTHER = "a11ign/other";
  const directory = baselined([REPO, OTHER]);
  const store = incidentStore();
  reconcileAll(directory, [REPO, OTHER], { run: issuesMoved, at: RECONCILE_SECONDS, injectedFiler: store });
  assert.equal(store.rows.length, 1, "the first pass drifts one repository: one row");
  const first = store.rows[0].body;
  const bothMoved = gh((path) => (path === ISSUES || path === probePaths(OTHER)[0] ? { tag: "t3", facts: ISSUES_NEWER } : steadyReading(path)));
  reconcileAll(directory, [REPO, OTHER], { run: bothMoved, at: 2 * RECONCILE_SECONDS, injectedFiler: store });
  assert.equal(store.rows.length, 2, "the set is not the first set, so it is a row of its own");
  assert.equal(store.rows[0].body, first, "and the first row is not rewritten");
  assert.match(store.rows[1].body, new RegExp(`${REPO}: issues list; ${OTHER}: issues list moved`));
});

test("a closed-row read that fails files nothing and reports the filing as not made, so the next tick retries it", () => {
  const drift: Drift = { repo: REPO, probe: "issues list", windowStartS: T0 / SEC, nowS: T0 / SEC + RECONCILE_SECONDS };
  const logs: string[] = [];
  hostOfTest().rowsWorld.failures.set("sharedFailureRowsOf", new Error("HTTP 502"));
  substituteCodeHost(hostOfTest());
  const filed = fileDrift([drift], { run: NO_GH, log: (line) => { logs.push(line); }, record: () => { throw new Error("recorded without reading the rows"); } });
  assert.equal(filed, false);
  assert.match(logs.join(""), /could not read the incident rows \(HTTP 502\); the next tick retries/);
});

test("seven repositories drifted in one pass are filed as ONE incident naming every one of them", () => {
  const SEVEN = Array.from({ length: 7 }, (_, i) => `a11ign/repo-${i + 1}`);
  const directory = baselined(SEVEN);
  const injectedFiler = filer();
  const lines = reconcileAll(directory, SEVEN, { run: everyMoved(SEVEN), at: RECONCILE_SECONDS, injectedFiler: injectedFiler });
  assert.equal(injectedFiler.filed.length, 1, "one fileDrift call for the pass");
  assert.deepEqual(injectedFiler.filed[0].map((d) => d.repo), SEVEN);
  assert.equal(lines.filter((line) => /incident filed/.test(line)).length, 7);
  const { signature } = groupOf(injectedFiler.filed[0]);
  for (const repository of SEVEN) assert.match(signature.check, new RegExp(`${repository}: issues list`));
});

test("a filing `gh` refused is retried the next tick and not lost; once filed it is not filed again", () => {
  const directory = baselined();
  let isAccept = false;
  const injectedFiler = filer(() => isAccept);
  const first = reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS, f: injectedFiler });
  assert.match(first[0], /incident NOT filed, retried next tick/);
  isAccept = true;
  const second = reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS + 60, f: injectedFiler });
  assert.equal(injectedFiler.filed.length, 2, "the window stayed open, so the probe read CHANGED against the same tag again");
  assert.equal(groupOf(injectedFiler.filed[0]).key, groupOf(injectedFiler.filed[1]).key, "and it is the same window: recordIncident joins a row that was in fact created");
  assert.match(second[0], /incident filed/);
  reconcile(directory, issuesMoved, { at: RECONCILE_SECONDS + 120, f: injectedFiler });
  assert.equal(injectedFiler.filed.length, 2);
});

test("the default filer reaches `recordIncident` with the group and reports its refusal as `false`", () => {
  const drift: Drift = { repo: REPO, probe: "issues list", windowStartS: T0 / SEC, nowS: T0 / SEC + RECONCILE_SECONDS };
  const seen: string[] = [];
  substituteCodeHost(hostOfTest());
  const run = NO_GH;
  assert.equal(fileDrift([drift], { run, log: () => {}, record: (group, dependencies) => { seen.push(group.key); assert.equal(dependencies.run, run); return 982; } }), true);
  assert.equal(fileDrift([drift], { run, log: () => {}, record: () => null }), false);
  assert.deepEqual(seen, [`event-drift:${REPO}`], "keyed by the repository set, with no window");
  assert.equal(probeName(ISSUES), "issues list");
});

test("the incident text names every repository, the window and the probe, says it is inferred, and names both false-drift sources (printed for the PR)", () => {
  const drifts: Drift[] = [
    { repo: REPO, probe: "actions/runs", windowStartS: T0 / SEC, nowS: T0 / SEC + RECONCILE_SECONDS },
    { repo: "a11ign/other", probe: "issues list", windowStartS: T0 / SEC, nowS: T0 / SEC + RECONCILE_SECONDS },
  ];
  const { signature, key } = groupOf(drifts);
  assert.equal(groupOf([drifts[1], drifts[0]]).key, key, "the group does not depend on the order the pass found them in");
  const text = [`key: ${key}`, `check: ${signature.check}`, `step: ${signature.step}`, `line: ${signature.line}`].join("\n");
  console.log(text);
  assert.match(signature.check, /a11ign\/agent-org: actions\/runs; a11ign\/other: issues list moved/);
  assert.match(signature.step, /2026-10-11T19:00:00Z to 2026-10-11T19:20:00Z/);
  assert.match(signature.line, /INFERRED from the probe, not seen/);
  assert.match(signature.line, /Project board edit/);
  assert.match(signature.line, /after this probe within the same tick/);
});
