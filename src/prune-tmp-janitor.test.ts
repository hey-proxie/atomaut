// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `pruneTmp` here is handed a fake `run` and `--fixtures-only` never reads the pull request list; the one `gh`-reaching family (review leftovers) is not run, and nothing imported reaches the real `gh`
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: git -- `installTmpfiles` and `toolForm` never run `git`; the orphan check that does (`orphanOrigin`) is not imported here
/**
 * a11ign/a11ign#3849: the janitor's families, the fixtures a process holds or a test is still using, and the removal budget of a run, as the
 * tests of the tool read them. The shared fixtures live in packaging/prune-tmp/janitor-fixture.ts; the aged family, the timer and the rules are split
 * out beside it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE, HOST, CLI, HOUR_MS, NOW, fresh, run, procHolding, fixture, FIXTURE_PREFIXES, FIXTURE_WINDOW_MS, MAX_REMOVALS_PER_RUN, classifyEntry, familyOf, fixturePaths, formatDryRunReport, formatAppliedReport } from "./packaging/prune-tmp/janitor-fixture.ts";
import { testEach } from "./lib/test-each.ts";

test("#3849: a directory carrying a fixture prefix is the `fixture` family, and a near miss is not", () => {
  assert.deepEqual(familyOf("verify-stamp-test-Ab12Cd"), { family: "fixture", prefix: "verify-stamp-test-" });
  assert.deepEqual(familyOf("host-units-2184-xYz789"), { family: "fixture", prefix: "host-units-" });
  assert.equal(familyOf("host-unitsX").family, "unknown", "the prefix ends at its dash");
  assert.equal(familyOf("host-units-").family, "unknown", "a prefix with nothing after it names no directory a test made");
  assert.equal(familyOf("board.json").family, "unknown");
  assert.equal(familyOf("tsx-1000").family, "unknown");
  assert.equal(familyOf("host-units-abc/inner").family, "unknown", "only a DIRECT child of the tmp root is a fixture");
  assert.ok(FIXTURE_PREFIXES.length >= 7, "the seven families #3848 names are all listed");
});

test("#3849: a fixture older than an hour that no process holds is removable, and the reason says so", () => {
  const root = fresh("old");
  const old = fixture(root, "closes-check-old111", { hoursOld: FIXTURE_WINDOW_MS / HOUR_MS + 1 });
  const verdict = classifyEntry(old, root, { openPrs: new Set(), held: new Set(), selfSessions: new Set(), now: NOW });
  assert.equal(verdict.verdict, "remove");
  assert.match(verdict.reason, /closes-check-\* test fixture no process holds/);
});

test("#3849: a fixture younger than an hour is REFUSED, with the reason", () => {
  const root = fresh("young");
  const young = fixture(root, "closes-check-young1", { hoursOld: 0.25 });
  const verdict = classifyEntry(young, root, { openPrs: new Set(), held: new Set(), selfSessions: new Set(), now: NOW });
  assert.equal(verdict.verdict, "refuse");
  assert.match(verdict.reason, /less than 1\.0h ago, so a test may still be using it/);
});

testEach("a fixture a running process holds is REFUSED, and its neighbour is judged on its own", [
  {
    name: "#3849: a fixture a running process names is REFUSED however old it is, and its neighbour goes",
    label: "held",
    heldName: "host-units-held1",
    otherName: "host-units-free1",
    otherHours: 30,
    check: (held: string, other: string, report: ReturnType<typeof run>) => {
      assert.ok(existsSync(held), "a held fixture must still be there");
      assert.equal(existsSync(other), false, "the same age, not held, must be gone: the refusal is the HELD check and not the age");
      assert.match(report.refused.find((entry) => entry.path === held)!.reason, /a running process holds this/);
    },
  },
  {
    name: "A11-60: a leaked-family fixture younger than an hour, or one a process holds, is kept and says why",
    label: "leaked-keep",
    heldName: "installed-layout-held1",
    otherName: "patch-target-young1",
    otherHours: 0.25,
    check: (held: string, young: string, report: ReturnType<typeof run>) => {
      assert.ok(existsSync(young), "a young fixture stays");
      assert.ok(existsSync(held), "a held fixture stays");
      assert.match(report.refused.find((entry) => entry.path === young)!.reason, /less than 1\.0h ago/);
      assert.match(report.refused.find((entry) => entry.path === held)!.reason, /a running process holds this/);
    },
  },
], (scenario) => {
  const root = fresh(scenario.label);
  const held = fixture(root, scenario.heldName, { hoursOld: 30 });
  const other = fixture(root, scenario.otherName, { hoursOld: scenario.otherHours });
  const report = run(root, { procRoot: procHolding(held) });
  scenario.check(held, other, report);
});

const LEAKED = [
  "installed-layout-", "engineer-route-", "triage-route-", "outside-nightly-project-", "outside-nightly-stub-",
  "patch-target-", "patch-verdict-", "patch-vars-", "patch-stage-", "patch-naming-", "control-host-run-",
  "provision-role-", "agreement-", "poll-5xx-", "refusal-owners-step-", "verify-present-agent-org-",
  "urls-input-", "consumer-gate-pin-remote-", "corpus-verify-", "auto-arm-cross-repo-",
  "nvda-spec-", "nvda-zip-", "nvda-nospec-",
];

test("A11-60: each prefix the 2026-10-17 pile carried is a fixture family with a random suffix, and the bare prefix is not", () => {
  for (const prefix of LEAKED) {
    assert.equal(familyOf(`${prefix}Ab12Cd`).family, "fixture", `${prefix} with a suffix`);
    assert.equal(familyOf(prefix).family, "unknown", `${prefix} with nothing after it`);
  }
});

test("A11-60: a name next to a leaked prefix, and not under it, is unrecognised", () => {
  assert.equal(familyOf("patch-targetsAb12Cd").family, "unknown", "the prefix ends at its dash");
  assert.equal(familyOf("patchtarget-Ab12Cd").family, "unknown", "a name that drops the dash is not the fixture");
});

test("A11-60: a /tmp of 3N leaked-family fixtures needs three runs, and a fourth finds nothing and says so", () => {
  const root = fresh("leaked-threeN");
  for (let i = 0; i < 3 * MAX_REMOVALS_PER_RUN; i += 1) {
    fixture(root, `${LEAKED[i % LEAKED.length]}${String(i).padStart(4, "0")}`);
  }
  for (let pass = 1; pass <= 3; pass += 1) {
    assert.equal(run(root).removed.length, MAX_REMOVALS_PER_RUN, `run ${pass} removes exactly N`);
  }
  assert.equal(readdirSync(root).length, 0);
  const fourth = run(root);
  assert.equal(fourth.removed.length, 0);
  assert.match(formatAppliedReport(fourth), /nothing to remove: 0 classified path\(s\) found/);
});

test("#3849: a file, or a symlink, with a fixture's name is not walked at all", () => {
  const root = fresh("kinds");
  writeFileSync(join(root, "host-units-afile"), "x");
  const elsewhere = fresh("elsewhere");
  symlinkSync(elsewhere, join(root, "host-units-alink"));
  assert.deepEqual(fixturePaths(root), [], "only directories count: the fixtures make directories");
});

test("#3849: a symlink INSIDE a fixture is unlinked and never followed", () => {
  const root = fresh("link");
  const outside = fresh("outside");
  writeFileSync(join(outside, "keep"), "do not delete");
  const directory = fixture(root, "ingest-state-link1", { hoursOld: 9 });
  symlinkSync(outside, join(directory, "node_modules"));
  const longAgo = new Date(NOW - 9 * HOUR_MS);
  for (const path of [directory, outside, join(outside, "keep")]) utimesSync(path, longAgo, longAgo);
  run(root);
  assert.equal(existsSync(directory), false);
  assert.equal(readFileSync(join(outside, "keep"), "utf8"), "do not delete", "the tree behind the link is the primary checkout's, in the real case");
});

function assertPassRemovesN(root: string, pass: number, left: number): void {
  const report = run(root);
  assert.equal(report.removed.length, MAX_REMOVALS_PER_RUN, `run ${pass} removes exactly N`);
  assert.equal(readdirSync(root).length, left, `after run ${pass}`);
}

test("#3849: a /tmp of 3N fixtures needs three runs, each removing N and no more", () => {
  const root = fresh("threeN");
  for (let i = 0; i < 3 * MAX_REMOVALS_PER_RUN; i += 1) fixture(root, `trace-weekly-${String(i).padStart(4, "0")}`);
  const left = [3 * MAX_REMOVALS_PER_RUN, 2 * MAX_REMOVALS_PER_RUN, MAX_REMOVALS_PER_RUN, 0];
  for (let pass = 1; pass <= 3; pass += 1) assertPassRemovesN(root, pass, left[pass]);
  assert.equal(readdirSync(root).length, 0);
});

test("#3849: a run over an empty /tmp removes nothing and says so", () => {
  const root = fresh("empty");
  const report = run(root);
  assert.equal(report.removed.length, 0);
  assert.equal(report.candidates, 0);
  assert.match(formatAppliedReport(report), /^tmp-entries: 0\nnothing to remove: 0 classified path\(s\) found/);
  fixture(root, "ingest-state-one", { hoursOld: 5 });
  assert.doesNotMatch(formatAppliedReport(run(root)), /nothing to remove/);
});

/**
 * The first line of a text.
 * @param text the text whose first line is read
 */
const first = (text: string) => text.split("\n", 1)[0];

/** The text an applied run of the janitor over `root` prints. */
const appliedText = (root: string) => formatAppliedReport(run(root));

test("#3868: every report begins with ONE `tmp-entries: <N>` line, the count of the root's own entries, in a dry run, an applied run and an empty one", () => {
  const root = fresh("count");
  for (let i = 0; i < 7; i += 1) fixture(root, i < 3 ? `trace-weekly-${i}` : `unclassified-${i}`);
  const dry = run(root, { dryRun: true });
  assert.equal(first(formatDryRunReport(dry)), "tmp-entries: 7");
  assert.equal(readdirSync(root).length, 7, "the dry run removed nothing");
  assert.equal(first(appliedText(root)), "tmp-entries: 7", "an applied run reads the root as it began");
  assert.equal(readdirSync(root).length, 4, "and removes the 3 it classified");
  const next = formatAppliedReport(run(root));
  assert.equal(first(next), "tmp-entries: 4", "the next run reads what the last one left");
  assert.equal(next.match(/^tmp-entries:/gm)?.length, 1, "ONE line");
  assert.match(next, /^tmp-entries: 4\nnothing to remove/, "the nothing-to-remove report carries it too");
});

test("#3868: a run over an empty directory reads `tmp-entries: 0`, and one that cannot be read says `unknown` rather than 0", () => {
  assert.match(appliedText(fresh("zero")), /^tmp-entries: 0\n/);
  const missing = join(BASE, "no-such-root");
  assert.match(appliedText(missing), /^tmp-entries: unknown\n/);
});

test("#3868: the CLI prints the count on its first line", () => {
  const root = fresh("cli-count");
  fixture(root, "watch-cli-cnt1", { hoursOld: 6 });
  mkdirSync(join(root, "other"));
  const environment = { ...process.env, ATOMAUT_HOST: HOST };
  const listed = spawnSync(process.execPath, [CLI, `--tmp=${root}`, "--fixtures-only"], { encoding: "utf8", env: environment });
  assert.equal(listed.status, 0, listed.stderr);
  assert.equal(listed.stdout.split("\n", 1)[0], "tmp-entries: 2");
});
