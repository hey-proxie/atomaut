/**
 * Nothing here reads or writes the real `/tmp` families: each test builds its own root, so the tool cannot reach a host scratchpad from it.
 * A project directory is shared by every session's scratchpad, so removing it would take live scratchpads with it, and it is never a family member.
 * An absent pull request authorises a removal, so a listing read short must never look empty.
 * Assertions name paths and reasons rather than totals, because the population moves between runs and a count taken at two times cannot be compared.
 * The process-held case spawns a real child holding a real fd, since a stub would prove nothing about what `/proc` reports.
 * Path matching is by substring on purpose, because an argv carries a path mid-string and over-refusing is the safer error.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACTIVITY_WINDOW_MS, REVIEW_PREFIXES, SCRATCHPAD_ROOT,
  classifyEntry, familyOf, formatDryRunReport, formatAppliedReport, heldEntries, newestMtimeMs, openPullRequests,
  processStrings, removePath, selfSessions, sweepablePaths,
} from "../prune-tmp.ts";
import { REMOVAL_LOG_ENV } from "../worktree/worktree-removal.ts";
import { temporaryDirectory, temporaryDirectoryForFile } from "../lib/tmp-fixture.ts";
import { age, DEAD_SESSION, HOUR_MS, makeRoot, PROJECT, pruneTemporary, rootWithDeadScratchpad, scratchpad } from "./fixtures/prune-temporary-fixture.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { fakePull } from "../plugins/fakes/code-host-pulls.ts";

afterEach(() => forgetActivation());

/**
 * Puts a fake code host in place with the pull requests `open` open, and returns a `run` that answers the open-pull listing from its world, cut at the limit as `--limit` cuts it.
 * @param open the numbers of the pull requests left open
 */
function listingOf(open: number[]) {
  const host = createFakeCodeHost();
  substituteCodeHost(host);
  for (const number of open) fakePull(host.rowsWorld, number);
  const run = (args: string[]): string => JSON.stringify((host.rows!.openPullFieldsOf({ repo: host.rowsWorld.repo, fields: args[2], run: () => "" }) as unknown[]).slice(0, Number(args[1])));
  return { run, host };
}

process.env[REMOVAL_LOG_ENV] = join(temporaryDirectoryForFile("removal-log-"), "worktree-removals");

const CLI = fileURLToPath(new URL("../prune-tmp.ts", import.meta.url));

/** The session that runs the sweep. No process names its uuid and nothing holds it open, so the own-scratchpad refusal is the only guard against a sweep deleting its own working directory. */
const LIVE_SESSION = "5913388d-3a80-4a63-9453-b4c7583486f6";

/** Authorities with nothing live in them -- each test names the one it is actually about. */
const NOTHING_LIVE = {
  openPrs: new Set<number>(), held: new Set<string>(), selfSessions: new Set<string>(),
  now: Date.now(), mtime: () => Date.now() - 100 * HOUR_MS,
};

function leftover(root: string, name: string): string {
  const path = join(root, name);
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "output.log"), "review output\n");
  return path;
}

test("familyOf reads the pull request number out of every spelling the host actually uses", () => {
  const cases: [string, number][] = [
    ["rv1831", 1831], ["rv1541-eslint.out", 1541], ["rv-2087-settle-closed-rows.mjs.pristine", 2087],
    ["rv-2125.wake.pristine", 2125], ["review-base-1819", 1819], ["review-base-1819b", 1819],
    ["reviewer-source-2045", 2045], ["npm-cache-1837", 1837],
  ];
  for (const [name, pr] of cases) {
    assert.deepEqual(familyOf(name), { family: "review", pr }, `${name} should carry pull request #${pr}`);
  }
});

test("`rv2-` is reviewer-2's prefix, so rv2-1554 is pull request 1554 and never pull request 2", () => {
  assert.deepEqual(familyOf("rv2-1554-corpus.mjs.orig"), { family: "review", pr: 1554 });
  assert.deepEqual(familyOf("npm-cache-rv2-2184"), { family: "review", pr: 2184 });
  assert.ok(REVIEW_PREFIXES.indexOf("rv2-") < REVIEW_PREFIXES.indexOf("rv"),
    "rv2- must be tried before rv, or rv2-1554 reads as pull request 2");
  assert.ok(REVIEW_PREFIXES.indexOf("npm-cache-rv2-") < REVIEW_PREFIXES.indexOf("npm-cache-"));
});

test("a scratchpad is the uuid level and nothing shallower -- the project directory is shared", () => {
  assert.deepEqual(familyOf(`${SCRATCHPAD_ROOT}/${PROJECT}/${DEAD_SESSION}`),
    { family: "scratchpad", session: DEAD_SESSION, project: PROJECT });
  assert.deepEqual(familyOf(`${SCRATCHPAD_ROOT}/${PROJECT}`), { family: "unknown" });
  assert.deepEqual(familyOf(SCRATCHPAD_ROOT), { family: "unknown" });
  assert.deepEqual(familyOf(`${SCRATCHPAD_ROOT}/${PROJECT}/not-a-uuid`), { family: "unknown" });
  assert.deepEqual(familyOf(`${SCRATCHPAD_ROOT}/${PROJECT}/${DEAD_SESSION}/scratchpad`), { family: "unknown" });
});

test("a prefix with no number behind it names no pull request, so it is unrecognised", () => {
  for (const name of ["rv", "rv-", "review-base-", "npm-cache-", "board.json", "tsx-1000"]) {
    assert.deepEqual(familyOf(name), { family: "unknown" }, `${name} must not be claimed by a family`);
  }
});

test("a scratchpad whose session is dead classifies REMOVE, and says why", () => {
  const root = makeRoot();
  const path = scratchpad(root, DEAD_SESSION);
  const verdict = classifyEntry(path, root, NOTHING_LIVE);
  assert.equal(verdict.verdict, "remove");
  assert.equal(verdict.path, path);
  assert.match(verdict.reason, /no live session claims it/);
  assert.match(verdict.reason, /nothing has written here for 100\.0h/);
});

test("a review leftover whose pull request is CLOSED classifies REMOVE, naming the pull request", () => {
  const root = makeRoot();
  const path = leftover(root, "rv-2087-settle-closed-rows.mjs.pristine");
  const verdict = classifyEntry(path, root, { ...NOTHING_LIVE, openPrs: new Set([2049, 2166]) });
  assert.equal(verdict.verdict, "remove");
  assert.match(verdict.reason, /pull request #2087 is closed/);
});

test("REFUSED: the sweeping session's OWN scratchpad, named by CLAUDE_CODE_SESSION_ID", () => {
  const root = makeRoot();
  const path = scratchpad(root, LIVE_SESSION);
  const verdict = classifyEntry(path, root,
    { ...NOTHING_LIVE, selfSessions: selfSessions({ CLAUDE_CODE_SESSION_ID: LIVE_SESSION }) });
  assert.equal(verdict.verdict, "refuse");
  assert.equal(verdict.path, path);
  assert.equal(verdict.reason,
    `this is the sweeping session's OWN scratchpad (CLAUDE_CODE_SESSION_ID=${LIVE_SESSION})`);
});

test("REFUSED: a review clone for an OPEN pull request, naming the number", () => {
  const root = makeRoot();
  const path = leftover(root, "rv-2049-acceptance.log");
  const verdict = classifyEntry(path, root, { ...NOTHING_LIVE, openPrs: new Set([2049]) });
  assert.equal(verdict.verdict, "refuse");
  assert.equal(verdict.path, path);
  assert.equal(verdict.reason, "pull request #2049 is OPEN -- this is somebody's current review");
});

test("REFUSED: a path a REAL running process holds open, read through the REAL /proc", () => {
  const root = makeRoot();
  const held = scratchpad(root, DEAD_SESSION);
  const other = scratchpad(root, "1284648c-2242-4e93-b448-b33d52294c79");
  const file = join(held, "scratchpad", "notes.txt");
  const child = spawn(process.execPath,
    ["-e", `const fs=require("node:fs");fs.openSync(${JSON.stringify(file)},"r");setTimeout(()=>{},60000)`],
    { stdio: "ignore" });
  try {
    waitFor(() => heldEntries([held], processStrings()) !== "unknown"
      && (heldEntries([held], processStrings()) as Set<string>).has(held));
    assertHeldRefusedBeside(held, other, root);
  } finally {
    child.kill("SIGKILL");
  }
});

function assertHeldRefusedBeside(held: string, other: string, root: string): void {
  const strings = processStrings();
  const verdict = classifyEntry(held, root, { ...NOTHING_LIVE, held: heldEntries([held, other], strings) });
  assert.equal(verdict.verdict, "refuse");
  assert.equal(verdict.reason,
    "a running process holds this open, names it in its argv, or is standing in it");
  assert.equal(classifyEntry(other, root, { ...NOTHING_LIVE, held: heldEntries([held, other], strings) }).verdict,
    "remove");
}

test("REFUSED: a path written inside the window, however dead its session looks", () => {
  const root = makeRoot();
  const path = scratchpad(root, DEAD_SESSION);
  const now = Date.now();
  const verdict = classifyEntry(path, root,
    { ...NOTHING_LIVE, now, mtime: () => now - (ACTIVITY_WINDOW_MS - HOUR_MS) });
  assert.equal(verdict.verdict, "refuse");
  assert.match(verdict.reason, /written 23\.0h ago, inside the 24\.0h window/);
});

test("REFUSED: every authority that cannot answer refuses, and none of them defaults to removable", () => {
  const root = makeRoot();
  const review = leftover(root, "rv-2087-x");
  const pad = scratchpad(root, DEAD_SESSION);
  const cases: [string, object, RegExp][] = [
    [review, { openPrs: "unknown" }, /open pull request list could not be read, so #2087 cannot be called closed/],
    [pad, { held: "unknown" }, /\/proc could not be listed/],
    [pad, { mtime: () => "unknown" }, /newest write time could not be read, so it is not known to be cold/],
  ];
  for (const [path, override, reason] of cases) assertRefusedUnder({ root, path, override, reason });
});

function assertRefusedUnder({ root, path, override, reason }: { root: string; path: string; override: object; reason: RegExp; }): void {
  const verdict = classifyEntry(path, root, { ...NOTHING_LIVE, ...override } as never);
  assert.equal(verdict.verdict, "refuse", `${path} under ${JSON.stringify(Object.keys(override))}`);
  assert.match(verdict.reason, reason);
}

test("REFUSED: a name no family owns, and anything outside the root that was walked", () => {
  const root = makeRoot();
  const stranger = join(root, "board.json");
  writeFileSync(stranger, "{}");
  const unknown = classifyEntry(stranger, root, NOTHING_LIVE);
  assert.equal(unknown.verdict, "refuse");
  assert.match(unknown.reason, /unrecognised: no family owns this name/);
  const outside = classifyEntry("/etc/passwd", root, NOTHING_LIVE);
  assert.equal(outside.verdict, "refuse");
  assert.match(outside.reason, /outside .* -- this tool removes nothing it did not walk/);
  assert.equal(classifyEntry(join(root, "..", "elsewhere"), root, NOTHING_LIVE).verdict, "refuse");
});

test("an `rv-*` glob sees a fraction of what the classifier does -- the row's own finding, as a control", () => {
  const root = makeRoot();
  const names = ["rv1831", "rv1541-eslint.out", "rv-2087-x", "rv2-1554-corpus.mjs.orig",
    "review-base-1819", "reviewer-source-2045", "npm-cache-1837", "npm-cache-rv2-2184"];
  for (const name of names) leftover(root, name);
  scratchpad(root, DEAD_SESSION);
  const globbed = readdirSync(root).filter((name) => name.startsWith("rv-"));
  const classified = sweepablePaths(root);
  assert.equal(globbed.length, 1, "the glob the hand cleanup implies matches one of these eight");
  assert.equal(classified.length, names.length + 1, "the classifier reaches all eight, plus the scratchpad");
  assert.ok(classified.some((path) => path.includes(SCRATCHPAD_ROOT)),
    "no `/tmp/rv-*` pattern reaches a session scratchpad");
});

test("openPullRequests answers `unknown` for every way of failing to read the list, never a short one", () => {
  assert.equal(openPullRequests({ run: () => { throw new Error("gh: command not found"); } }), "unknown");
  assert.equal(openPullRequests({ run: () => "not json" }), "unknown");
  assert.equal(openPullRequests({ run: () => '{"number":1}' }), "unknown", "an object is not a listing");
  assert.equal(openPullRequests({ run: () => '[{"number":"2049"}]' }), "unknown", "a non-integer number");
  let limit = 0;
  listingOf([]);
  openPullRequests({ run: (args) => { limit = Number(args[1]); return "[]"; } });
  assert.ok(limit >= 300, "the limit must sit far above any plausible open count");
  const atTheLimit = listingOf(Array.from({ length: limit }, (_u, i) => i + 1));
  assert.equal(openPullRequests({ run: atTheLimit.run }), "unknown", "a listing at the limit is truncated");
  atTheLimit.host.rowsWorld.pulls.delete(limit);
  assert.equal((openPullRequests({ run: atTheLimit.run }) as Set<number>).size, limit - 1, "CONTROL: one under the limit is a complete read");
  assert.deepEqual(openPullRequests({ run: listingOf([2049, 2166]).run }), new Set([2049, 2166]));
  assert.deepEqual(openPullRequests({ run: listingOf([]).run }), new Set());
  const merged = listingOf([2049, 2166]);
  merged.host.rowsWorld.pulls.get(2166)!.merged = true;
  assert.deepEqual(openPullRequests({ run: merged.run }), new Set([2049]));
});

test("processStrings answers `unknown` when /proc cannot be listed, not an empty set", () => {
  assert.equal(processStrings(join(makeRoot(), "no-such-proc")), "unknown");
  assert.equal(heldEntries(["/tmp/anything"], "unknown"), "unknown");
  assert.ok(Array.isArray(processStrings()), "the real /proc is readable on this host");
});

test("heldEntries matches at a path boundary, so /tmp/rv-21 is not held by a process naming /tmp/rv-210", () => {
  const strings = ["node --out=/tmp/rv-210/log.txt"];
  const held = heldEntries(["/tmp/rv-21", "/tmp/rv-210"], strings) as Set<string>;
  assert.deepEqual([...held], ["/tmp/rv-210"]);
  assert.deepEqual([...(heldEntries(["/tmp/rv-21"], ["/tmp/rv-21"]) as Set<string>)], ["/tmp/rv-21"]);
  assert.deepEqual([...(heldEntries(["/tmp/rv-21"], ["cd /tmp/rv-21/sub && x"]) as Set<string>)], ["/tmp/rv-21"]);
});

test("newestMtimeMs reads INSIDE the directory, because the top-level mtime understates liveness", () => {
  const root = makeRoot();
  const path = scratchpad(root, DEAD_SESSION);
  const tasks = join(path, "tasks");
  mkdirSync(tasks);
  writeFileSync(join(tasks, "live.json"), "{}");
  const old = new Date(Date.now() - 200 * HOUR_MS);
  utimesSync(path, old, old);
  utimesSync(join(path, "scratchpad"), old, old);
  assert.ok(newestMtimeMs(path) !== "unknown" && Date.now() - (newestMtimeMs(path) as number) < HOUR_MS,
    "the fresh `tasks/` inside must win over the stale directory mtime");
  assert.equal(newestMtimeMs(join(root, "gone")), "unknown");
});

test("pruneTmp's dry run removes NOTHING and its --apply removes only what it classified removable", () => {
  const root = makeRoot();
  const dead = scratchpad(root, DEAD_SESSION);
  const live = scratchpad(root, LIVE_SESSION);
  const closed = leftover(root, "rv-2087-x");
  const open = leftover(root, "rv-2049-y");
  for (const path of [dead, live, closed, open]) age(path, 100);
  const deps = {
    env: { CLAUDE_CODE_SESSION_ID: LIVE_SESSION }, procRoot: join(root, "no-proc-here"),
    run: listingOf([2049]).run,
  };
  const blind = pruneTemporary(root, { ...deps, dryRun: true });
  assert.equal(blind.removable.length, 0, "an unreadable /proc must not authorise a single removal");
  assert.deepEqual(
    Object.fromEntries(blind.refused.map((entry) => [entry.path, /\/proc could not be listed/.test(entry.reason)])),
    { [dead]: true, [closed]: true, [open]: true, [live]: false });

  const dry = pruneTemporary(root, { ...deps, procRoot: "/proc", dryRun: true });
  assert.deepEqual(dry.removable.map((entry) => entry.path).sort(), [closed, dead].sort());
  assert.deepEqual(dry.removed, [], "a dry run removes nothing");
  assert.ok([dead, live, closed, open].every(existsSync), "nothing on disk moved");
  assert.equal(dry.examined, 4);

  const applied = pruneTemporary(root, { ...deps, procRoot: "/proc", dryRun: false });
  assert.deepEqual(applied.removed.sort(), [closed, dead].sort());
  assert.deepEqual(applied.failed, []);
  assert.equal(existsSync(dead), false);
  assert.equal(existsSync(closed), false);
  assert.ok(existsSync(live), "the live session's scratchpad must still be there after --apply");
  assert.ok(existsSync(open), "the open pull request's leftover must still be there after --apply");
  assert.ok(applied.refused.some((entry) => entry.path === live
    && entry.reason.includes(`CLAUDE_CODE_SESSION_ID=${LIVE_SESSION}`)));
  assert.ok(applied.refused.some((entry) => entry.path === open && entry.reason.includes("#2049 is OPEN")));
});

test("a removal that fails is reported as still-there, never counted as removed", () => {
  const { root, dead } = rootWithDeadScratchpad();
  const report = pruneTemporary(root, {
    dryRun: false, procRoot: "/proc", env: {}, run: () => "[]",
    remove: () => { throw new Error("EBUSY: resource busy or locked"); },
  });
  assert.deepEqual(report.removed, []);
  assert.deepEqual(report.failed.map((entry) => entry.path), [dead]);
  assert.match(report.failed[0].reason, /EBUSY/);
  assert.ok(existsSync(dead));
  assert.match(formatAppliedReport(report), /could NOT be removed and are still there/);
});

test("the delete re-checks containment itself, because no walk can hand it a path to refuse", () => {
  const root = makeRoot();
  const outside = temporaryDirectory("prune-tmp-elsewhere-");
  try {
    assertOutsideRefused(root, outside);
    assertInsideRemoved(root);
  } finally {
    rmSync(outside, { recursive: true, force: true });
  }
});

function assertOutsideRefused(root: string, outside: string): void {
  let asked: string | null = null;
  const failure = removePath(outside, root, (target) => { asked = target; });
  assert.match(String(failure), /refused at the delete: .* is not under /);
  assert.equal(asked, null, "the remove must not even be attempted");
  assert.ok(existsSync(outside), "and nothing outside the root moved");
}

function assertInsideRemoved(root: string): void {
  const inside = scratchpad(root, DEAD_SESSION);
  assert.equal(removePath(inside, root), null);
  assert.equal(existsSync(inside), false);
}

test("formatReport prints the examined count and every refusal's reason, rather than counting them", () => {
  const root = makeRoot();
  age(scratchpad(root, LIVE_SESSION), 100);
  age(scratchpad(root, DEAD_SESSION), 100);
  const report = pruneTemporary(root, {
    dryRun: true, procRoot: "/proc", env: { CLAUDE_CODE_SESSION_ID: LIVE_SESSION }, run: () => "[]",
  });
  const printed = formatDryRunReport(report);
  assert.match(printed, /WOULD REMOVE 1 of 2 classified path\(s\)/);
  assert.match(printed, /nothing has been removed; pass --apply/);
  assert.match(printed, new RegExp(`${LIVE_SESSION}.*\\[scratchpad\\] -- this is the sweeping session's OWN`));
  assert.ok(!/removed 1 of/.test(printed), "a dry run must never print the word the applied run prints");
});

/**
 * A `gh` on PATH that answers a fixed open-pull-request listing, so the CLI test calls no real API.
 * @param root the disposable tmp root the fake binary is written under
 * @param json the listing the fake `gh` prints
 */
function fakeGh(root: string, json: string): string {
  const bin = join(root, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "gh"), `#!/bin/sh\nprintf '%s' '${json}'\n`);
  chmodSync(join(bin, "gh"), 0o755);
  return bin;
}

test("the CLI defaults to the listing, and only --apply removes -- the argv path, run as a process", () => {
  const root = makeRoot();
  const dead = scratchpad(root, DEAD_SESSION);
  const open = leftover(root, "rv-2049-y");
  for (const path of [dead, open]) age(path, 100);
  const env = { ...process.env, PATH: `${fakeGh(root, '[{"number":2049}]')}:${process.env.PATH}` };

  const listed = spawnSync(process.execPath, [CLI, `--tmp=${root}`], { encoding: "utf8", env });
  assert.equal(listed.status, 0, listed.stderr);
  assert.match(listed.stdout, /WOULD REMOVE 1 of 2 classified path\(s\)/);
  assert.match(listed.stdout, new RegExp(`${open}\\s+\\[review\\] -- pull request #2049 is OPEN`));
  assert.ok(existsSync(dead), "the default run must not have removed anything");

  const removed = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--apply"], { encoding: "utf8", env });
  assert.equal(removed.status, 0, removed.stderr);
  assert.match(removed.stdout, /removed 1 of 2 classified path\(s\)/);
  assert.equal(existsSync(dead), false);
  assert.ok(existsSync(open), "--apply must still refuse the open pull request's leftover");
});

test("the CLI refuses a flag it does not read, and a --tmp that is not there", () => {
  const root = makeRoot();
  const typo = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--dry-run"], { encoding: "utf8" });
  assert.notEqual(typo.status, 0, "a flag this command ignores must not run the default and report success");
  assert.match(typo.stderr + typo.stdout, /--dry-run/);
  const missing = spawnSync(process.execPath, [CLI, `--tmp=${join(root, "nope")}`], { encoding: "utf8" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /does not exist -- nothing was read or written/);
});

/**
 * Spins until `ready` holds or the deadline passes, since the child process needs a moment to open its fd.
 * @param ready the check that the child's fd is visible in `/proc`
 * @param timeoutMs how long to wait, in milliseconds
 */
function waitFor(ready: () => boolean, timeoutMs = 10_000): void {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (ready()) return;
    spawnSync(process.execPath, ["-e", "setTimeout(()=>{},50)"]);
  }
  assert.fail("the child process never appeared in /proc holding its fd");
}
