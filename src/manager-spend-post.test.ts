// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `gh` and `atomaut` are fake executables on a PATH this file builds; the real script runs under bash against them and nothing reaches GitHub or the host
/**
 * agent-org#912: the daily manager-spend reading (`plugins/github/host/manager-spend-post.sh`, `host/manager-spend-post.{service,timer}.in`).
 *
 * The script is run for real, under bash, with a fake `gh` that records every comment it is asked to post and a fake `atomaut` that prints a
 * fixture reading and records the arguments it was given. The store is a fixture file in the state directory (under the fake HOME for a host that
 * declares no `stateDir`), one JSON event per line with `at` in
 * milliseconds, which is the shape the trace store keeps. The day is yesterday in UTC, as the script computes it (TZ is pinned to UTC for both).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { temporaryDirectory } from "./lib/tmp-fixture.ts";
import { hostFileWithoutStateDirectory } from "./lib/undeclared-host-fixture.ts";
import { compareCodeUnits } from "./lib/code-unit-order.ts";
import type { SpendRun, SpendSetup } from "./manager-spend-post.types.ts";

const SHIPPED_DIR = fileURLToPath(new URL("../host/", import.meta.url));
/**
 * The script runs `gh`, so it lives in the GitHub plugin; the clock and the service stay in `host/`.
 */
const PLUGIN_HOST_DIR = fileURLToPath(new URL("../plugins/github/host/", import.meta.url));
const SCRIPT = join(PLUGIN_HOST_DIR, "manager-spend-post.sh");
const CLOCK = (name: string) => readFileSync(join(SHIPPED_DIR, name), "utf8");
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;


/** Yesterday in UTC, which is the day the script reports, and the instant that day ends. */
const YESTERDAY = new Date(Date.now() - DAY_MS).toISOString().slice(0, 10);
const DAY_END = Date.parse(`${YESTERDAY}T00:00:00Z`) + DAY_MS;

const event = (at: number) => JSON.stringify({ id: `e${at}`, at, kind: "manager-wake" });
/** A store fed through the day's end: one wake in the day, and one after it. A quiet day with events after it is a valid reading. */
const FED = `${[event(DAY_END - 2 * HOUR_MS), event(DAY_END + HOUR_MS)].join("\n")}\n`;
const READING = `### Manager spend, ${YESTERDAY} (UTC)\n\n**2 manager wakes** (fixture)\n`;
const DECLARED = { tracker: [{ repo: "acme/widgets" }], units: { traceWeeklyIssue: 4242 } };


const run = (setup: SpendSetup): SpendRun => execute(fixture(setup));

/** Where the state of the case in `directory` is: the declared `stateDir` when its host has one, else the default under its HOME. */
const stateDirectoryOf = (directory: string) => (existsSync(join(directory, "declared-state")) ? join(directory, "declared-state") : join(directory, ".cache", "atomaut"));

/** Runs the real script in `directory` against the host file `host`, as the timer would. Comments and trace calls accumulate across runs in one `directory`, as they do on a host. */
function execute(directory: string, host: string = hostFileOf(directory)): SpendRun {
  const result = spawnSync("bash", [SCRIPT], {
    encoding: "utf8", cwd: directory,
    env: { PATH: `${join(directory, "bin")}:/usr/bin:/bin`, HOME: directory, TZ: "UTC", ATOMAUT_PROJECT: join(directory, "project.json"), ATOMAUT_HOST: host },
  });
  const lines = (name: string) => (existsSync(join(directory, name)) ? readFileSync(join(directory, name), "utf8").split("\n").filter(Boolean) : []);
  const comments = readdirSync(join(directory, "comments")).toSorted(compareCodeUnits).map((name) => readFileSync(join(directory, "comments", name), "utf8"));
  const marker = existsSync(join(stateDirectoryOf(directory), "manager-spend-post", YESTERDAY));
  return { directory, status: result.status, stderr: result.stderr, stdout: result.stdout, comments, trace: lines("trace.log"), gh: lines("gh.log"), marker };
}

/** The host file the unit's `ATOMAUT_HOST` names for the case in `directory`: the run's laid one, with no `stateDir` or with the case's own. */
function hostFileOf(directory: string): string {
  const path = hostFileWithoutStateDirectory();
  if (!existsSync(join(directory, "declared-state"))) return path;
  const declared = JSON.parse(readFileSync(path, "utf8"));
  writeFileSync(path, JSON.stringify({ ...declared, stateDir: join(directory, "declared-state") }));
  return path;
}

/**
 * Builds the fake world for one case: the `declaration`, the `store` (in the `stateDir` or not), the `reading`, and the two fake executables (`ghFails`, `traceFails`).
 * `hasStateDirectory` is the case's `stateDir` option: when it is set, the host declares a state directory and the store is written in it.
 *
 * The script calls a bare `node`, and the PATH names only system directories, so the node running this file is linked in as `node`.
 */
function fixture({ declaration = DECLARED, store = FED, reading = READING, ghFails = false, traceFails = false, stateDir: hasStateDirectory = false }: SpendSetup): string {
  const directory = temporaryDirectory("manager-spend-post-");
  const bin = join(directory, "bin");
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, "node"));
  mkdirSync(join(directory, "comments"));
  writeFileSync(join(directory, "reading"), reading);
  if (ghFails) writeFileSync(join(directory, "gh-fails"), "");
  if (traceFails) writeFileSync(join(directory, "trace-fails"), "");
  if (hasStateDirectory) mkdirSync(join(directory, "declared-state"));
  if (store !== null) {
    mkdirSync(join(stateDirectoryOf(directory), "trace"), { recursive: true });
    writeFileSync(join(stateDirectoryOf(directory), "trace", "events.ndjson"), store);
  }
  if (declaration !== null) writeFileSync(join(directory, "project.json"), JSON.stringify(declaration));
  writeFileSync(join(bin, "gh"), `#!/bin/sh
echo "$@" >> "${directory}/gh.log"
[ -f "${directory}/gh-fails" ] && { echo "HTTP 502" >&2; exit 1; }
while [ $# -gt 0 ]; do [ "$1" = "--body-file" ] && file="$2"; shift; done
n=$(ls "${directory}/comments" | wc -l)
cp "$file" "${directory}/comments/$(printf '%03d' "$n").md"
`);
  writeFileSync(join(bin, "atomaut"), `#!/bin/sh
echo "$@" >> "${directory}/trace.log"
[ -f "${directory}/trace-fails" ] && { echo "trace blew up" >&2; exit 1; }
cat "${directory}/reading"
`);
  chmodSync(join(bin, "gh"), 0o755);
  chmodSync(join(bin, "atomaut"), 0o755);
  return directory;
}


test("agent-org#912: POSITIVE CONTROL -- yesterday's reading is posted once, on the DECLARED repository and issue, and the day's marker is written after the post", () => {
  const result = run({});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.comments.length, 1, "one post, for this declaration, this store and this reading");
  assert.equal(result.comments[0], READING, "the reading is posted as `trace` printed it, not reshaped");
  assert.match(result.comments[0].split("\n", 1)[0], new RegExp(String.raw`^### Manager spend, ${YESTERDAY} \(UTC\)$`), "the comment names the day it reports");
  assert.ok(result.gh.some((line) => /^issue comment 4242 --repo acme\/widgets --body-file \S+$/.test(line)), `the comment goes to acme/widgets#4242: ${JSON.stringify(result.gh)}`);
  assert.deepEqual(result.trace, [`trace -- manager-spend --day ${YESTERDAY} --store ${join(result.directory, ".cache", "atomaut", "trace", "events.ndjson")}`], "the reading is of the day named, from the store the script checked");
  assert.ok(result.marker, "the marker is written only after the post succeeds");
});

test("HEY-127: a host that declares a `stateDir` has the store read from it and the marker written in it, not under HOME", () => {
  const result = run({ stateDir: true });
  const declared = join(result.directory, "declared-state");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.trace, [`trace -- manager-spend --day ${YESTERDAY} --store ${join(declared, "trace", "events.ndjson")}`]);
  assert.ok(existsSync(join(declared, "manager-spend-post", YESTERDAY)), "the marker is in the declared state directory");
  assert.ok(!existsSync(join(result.directory, ".cache", "atomaut")), "nothing was read or written under HOME's default");
});

test("HEY-127: a host declaration that cannot be read posts nothing and says the state directory cannot be resolved", () => {
  const directory = fixture({});
  writeFileSync(join(directory, "host.json"), "{ not json");
  const result = execute(directory, join(directory, "host.json"));
  assert.notEqual(result.status, 0, "the unit must FAIL");
  assert.match(result.stderr, /manager-spend-post: the state directory cannot be resolved/);
  assert.deepEqual([result.comments.length, result.trace.length], [0, 0], "nothing read or posted from a guessed directory");
});


test("agent-org#912: NEGATIVE CONTROL -- a second run the same day posts nothing, and does not read the store's reading again", () => {
  const first = run({});
  assert.equal(first.comments.length, 1, "POSITIVE CONTROL first: one post");
  const second = execute(first.directory);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(second.comments.length, 1, "still one comment: the second run posted nothing");
  assert.equal(second.trace.length, 1, "and did not run `trace` a second time");
  assert.match(second.stdout, new RegExp(`the reading of ${YESTERDAY} is already posted .*: posting nothing`));
});

test("agent-org#912: a refused post writes NO marker, so the next run retries and posts the reading once it is accepted", () => {
  const directory = fixture({ ghFails: true });
  const refused = execute(directory);
  assert.notEqual(refused.status, 0, "a refused post is a failed unit");
  assert.match(refused.stderr, new RegExp(`posting the reading of ${YESTERDAY} on acme/widgets#4242 failed; no marker is written`));
  assert.equal(refused.comments.length, 0);
  assert.equal(refused.marker, false, "no marker: the day is not counted as posted");

  rmSync(join(directory, "gh-fails"));
  const retried = execute(directory);
  assert.equal(retried.status, 0, retried.stderr);
  assert.equal(retried.comments.length, 1, "the retry posts the reading");
  assert.ok(retried.marker);
});


function assertNoStoreRefused(name: string, store: string | null) {
  const result = run({ store });
  assert.notEqual(result.status, 0, `${name}: the unit must FAIL`);
  assert.match(result.stderr, /is absent or holds no events: an empty store is no reading/, name);
  assert.deepEqual([result.comments.length, result.trace.length, result.marker], [0, 0, false], `${name}: nothing read, nothing posted, no marker`);
}

test("agent-org#912: NEGATIVE CONTROL -- an EMPTY or ABSENT store posts nothing, exits non-zero, and says the store holds no events", () => {
  for (const [name, store] of [["an empty store", ""], ["no store at all", null]] as const) {
    assertNoStoreRefused(name, store);
  }
});

test("agent-org#912: NEGATIVE CONTROL -- a STALE store (newest event before the reported day ends) posts nothing, exits non-zero, and says it is stale", () => {
  const stale = run({ store: `${event(DAY_END - 2 * DAY_MS)}\n${event(DAY_END - 1)}\n` });
  assert.notEqual(stale.status, 0, "a store fed only up to the day's last millisecond before its end is stale");
  assert.match(stale.stderr, /is stale: its newest event is at .*, before .* ends, so its reading would be short; nothing posted/);
  assert.deepEqual([stale.comments.length, stale.trace.length, stale.marker], [0, 0, false], "nothing read, nothing posted, no marker");

  const exactlyFed = run({ store: `${event(DAY_END)}\n` });
  assert.equal(exactlyFed.status, 0, `a newest event at the instant the day ends is fed through it: ${exactlyFed.stderr}`);
  assert.equal(exactlyFed.comments.length, 1);
});


function assertUndeclaredRefused(name: string, declaration: unknown, message: RegExp) {
  const result = run({ declaration });
  assert.notEqual(result.status, 0, `${name}: the unit must FAIL`);
  assert.match(result.stderr, message, name);
  assert.deepEqual([result.comments.length, result.trace.length], [0, 0], `${name}: nothing read or posted on a guess`);
}

test("agent-org#912: NEGATIVE CONTROL -- a project with NO traceWeeklyIssue (or no repository, or a malformed issue) posts nothing, and says so", () => {
  const cases: Array<[string, unknown, RegExp]> = [
    ["no file at all", null, /ENOENT|does not declare|no such file/i],
    ["no units.traceWeeklyIssue", { tracker: [{ repo: "acme/widgets" }], units: {} }, /does not declare units\.traceWeeklyIssue \(the record issue, a positive integer\)/],
    ["no tracker repository", { units: { traceWeeklyIssue: 4242 } }, /does not declare tracker\[0\]\.repo/],
    ["an issue that is a string", { tracker: [{ repo: "acme/widgets" }], units: { traceWeeklyIssue: "4242" } }, /does not declare units\.traceWeeklyIssue/],
  ];
  for (const [name, declaration, message] of cases) {
    assertUndeclaredRefused(name, declaration, message);
  }
});


test("agent-org#912: NEGATIVE CONTROL -- a reading that fails posts nothing, exits non-zero, and writes no marker", () => {
  const result = run({ traceFails: true });
  assert.notEqual(result.status, 0, "a reading that fails is a failed unit");
  assert.match(result.stderr, /atomaut trace -- manager-spend exited non-zero/);
  assert.deepEqual([result.comments.length, result.marker], [0, false]);
});


test("agent-org#912: the timer fires daily at 07:45 London, catches up when asleep, and does NOT start its service at install", () => {
  const timer = CLOCK("manager-spend-post.timer.in");
  assert.match(timer, /^OnCalendar=\*-\*-\* 07:45:00 Europe\/London$/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(timer, /^Requires=/m, "a Requires= would post a reading at every `host:install`");
});

test("agent-org#912: the service is a oneshot that runs the script as the org's account, and nothing but the timer starts it", () => {
  const service = CLOCK("manager-spend-post.service.in");
  assert.match(service, /^Type=oneshot$/m);
  assert.match(service, /^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/manager-spend-post\.sh$/m);
  assert.match(service, /^Environment=GH_CONFIG_DIR=@@workersDir@@\/gh$/m, "the workers account, never the person's");
  assert.match(service, /^TimeoutStartSec=\d+$/m, "a hung run fails rather than holding the next day's slot");
  assert.doesNotMatch(service, /^\[Install\]/m, "an [Install] would post a reading at every boot");
});
