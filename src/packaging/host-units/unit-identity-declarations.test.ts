/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { PROJECT_ROOT, TOOL_ROOT } from "../host-units-project.ts";

import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { driftReport } from "../../host-units/host-check/host-check-report.ts";
import { ghSpawnReachedFrom, unitsSpendingGh } from "../../host-units/host-drift-findings-and-notes/gh-spawn-reach.ts";
import type { Finding } from "../../host-units/host-drift-findings-and-notes/index.types.ts";
import { orphanedUnits } from "../../host-units/host-drift-findings-and-notes/orphaned-units-findings.ts";
import { unitDrift, unitState } from "../../host-units/host-drift-findings-and-notes/systemd-unit-state.ts";
import { identityDrift } from "../../host-units/host-drift-findings-and-notes/unit-identity-findings.ts";
import { entriesFromCommand, execCommands, opaqueCommands, programCandidates, SHIPPED_DIR, shippedUnits } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { testEach } from "../../lib/test-each.ts";
import { directories, hasLine, NEVER_SHIPPED_HERE, RETIRED_HERE, shippedText, staleWithIdentity, WITHOUT_MESSAGING } from "./host-units-fixture.ts";

test("#1974: every shipped unit that spawns `gh` declares which account -- over the units on disk", () => {
  const spending = unitsSpendingGh({ declaredKeys: WITHOUT_MESSAGING });
  assert.ok(spending.length >= 3,
    `the population must not be empty or this check passes vacuously; found ${JSON.stringify(spending)}`);
  assert.deepEqual(spending.map((u) => u.unit).toSorted(compareCodeUnits),
    ["a11ign-board-report.service", "a11ign-confidence-post.service", "a11ign-corpus-release-nightly.service", "a11ign-kernel-reboot.service", "a11ign-manager-spend-post.service", "a11ign-tmp-prune.service", "a11ign-trace-ingest.service", "a11ign-trace-publish.service", "a11ign-trace-weekly.service",
      "a11ign-worktree-prune.service"],
    "every shipped .service that can reach `gh` -- the project's own, which reaches it only through the script it spawns, "
    + "and the dispatcher's, which was charged on UNKNOWN until its script was shipped");
  assert.deepEqual(identityDrift({ declaredKeys: WITHOUT_MESSAGING }), [],
    "a unit reaching a `gh` spawn with no Environment=GH_CONFIG_DIR= line inherits `~/.config/gh` -- a "
    + "person's account -- and spends a human's rate limit until it runs out");
});

testEach("#1974 NEGATIVE CONTROL: an undeclared gh-spawning unit IS a finding, and names its entry point", [
  { name: "the unit", check: (f: Finding) => assert.equal(f.unit, "a11ign-spends.service") },
  { name: "the problem", check: (f: Finding) => assert.equal(f.problem, "NO IDENTITY DECLARED") },
  { name: "the entry point", check: (f: Finding) => assert.match(f.detail, /close-rows-sweep\.ts/, "it names the entry point, not just the unit") },
  { name: "the line to add", check: (f: Finding) => assert.match(f.detail, /Environment=GH_CONFIG_DIR=/,
    "and the line to add -- a refusal nobody can follow is a refusal nobody acts on") },
], (testCase) => {
  const unit = "[Service]\nExecStart=/usr/bin/node packages/agent-org/src/close-rows-sweep/close-rows-sweep.ts\n";
  const [finding] = identityDrift({
    shippedDir: "/shipped",
    readDir: (() => ["a11ign-spends.service"]) as never,
    read: ((p: string) => (p.startsWith("/shipped") ? unit : "execFileSync(\"gh\", [])")) as never,
  });
  testCase.check(finding);
});

test("#1974 NEGATIVE CONTROL: the SAME unit with the declaration line is not a finding", () => {
  const unit = "[Service]\nExecStart=/usr/bin/node packages/agent-org/src/close-rows-sweep/close-rows-sweep.ts\n";
  assert.deepEqual(identityDrift({
    shippedDir: "/shipped",
    readDir: (() => ["a11ign-spends.service"]) as never,
    read: ((p: string) => (p.startsWith("/shipped")
      ? `${unit}Environment=GH_CONFIG_DIR=/home/agent/workers/gh\n`
      : "execFileSync(\"gh\", [])")) as never,
  }), [], "and the SAME unit with the line is not a finding -- the rule reads the declaration");
});

test("#1974: a `.timer` is not asked for an identity -- it starts a service, it spawns nothing", () => {
  assert.deepEqual(identityDrift({
    shippedDir: "/shipped",
    readDir: (() => ["a11ign-x.timer"]) as never,
    read: (() => "[Timer]\nOnUnitActiveSec=2min\n") as never,
  }), [], "charging a timer for its service's spawns would demand the line in two places");
});

test("#1974: systemd's Exec prefixes are stripped, or `-npm` resolves to nothing and the unit reads clean", () => {
  assert.deepEqual(execCommands("[Service]\nExecStartPre=-/usr/bin/npm run primary:update\n"
    + "ExecStart=/usr/bin/node a.mjs\nEnvironment=HOME=/home/agent\n"),
  ["/usr/bin/npm run primary:update", "/usr/bin/node a.mjs"]);
  assert.deepEqual(execCommands("[Service]\nExecStop=@/bin/true stop\n"), ["/bin/true stop"],
    "`@` (argv[0] override) too, and ExecStop -- every Exec directive, so a fourth kind is not a fourth incident");
});

test("#1974: `npm run <script>` is followed through package.json to the file it actually starts", () => {
  const entries = entriesFromCommand("/usr/bin/npm run work:tick", {
    repoRoot: "/repo",
    scripts: { "work:tick": "node packages/agent-org/src/work-gate.ts | node packages/agent-org/src/close-rows-sweep.ts" },
    exists: (() => true) as never,
  });
  assert.deepEqual(entries,
    ["/repo/packages/agent-org/src/work-gate.ts", "/repo/packages/agent-org/src/close-rows-sweep.ts"],
    "and BOTH sides of the pipeline -- `work:tick` is two programs and either of them can spend the pool");
  assert.deepEqual(entriesFromCommand("/usr/bin/npm run nope",
    { repoRoot: "/repo", scripts: {}, exists: (() => true) as never }), [],
  "an unknown script resolves to nothing rather than to a guess");
});

test("#2892: `pnpm run <script>` is followed exactly as `npm run` is, so a unit that moved is not scored opaque", () => {
  const dependencies = { repoRoot: "/repo", scripts: { "lab:watch": "node packages/lab/scripts/lab-watch.ts" },
    exists: (() => true) as never };
  assert.deepEqual(entriesFromCommand("%h/.local/bin/pnpm run lab:watch -- --post", dependencies),
    ["/repo/packages/lab/scripts/lab-watch.ts"]);
  assert.deepEqual(opaqueCommands("[Service]\nExecStart=%h/.local/bin/pnpm run lab:watch -- --post\n", dependencies), [],
    "a followable pnpm command is not opaque");
  assert.deepEqual(opaqueCommands("[Service]\nExecStart=%h/.local/bin/yarn run lab:watch\n", dependencies),
    ["%h/.local/bin/yarn run lab:watch"],
    "NEGATIVE CONTROL: a package manager the parser does not know stays opaque, so the answer above is pnpm's alone");
});

test("#1974: the `npm run` edge inside CODE is followed -- an import walk alone reports this unit clean", () => {
  const nightly = join(PROJECT_ROOT, "scripts/release-nightly.ts");
  const hit = ghSpawnReachedFrom(nightly);
  assert.ok(hit, "the nightly reaches a `gh` spawn");
  assert.match(String(hit), /release\.ts$/,
    "through the script it SPAWNS, which no import of its own names");
  assert.equal(ghSpawnReachedFrom(join(TOOL_ROOT, "src/worktree/worktree-owner.ts")), null,
    "POSITIVE CONTROL: a unit entry point that does NOT touch `gh` is not charged for one");
});

test("#1974: a STALE whose diff is an identity the HOST has and the repo lacks is its own problem", () => {
  const state = staleWithIdentity();
  assert.deepEqual(state.identityRevert, ["Environment=GH_CONFIG_DIR=/home/agent/workers/gh"],
    "the line itself survives to the message -- a reader has to be able to paste it back");
  const [finding] = unitDrift([state]);
  assert.equal(finding.problem, "STALE -- REINSTALLING WOULD REVERT AN IDENTITY",
    "its own problem word, not a detail on the ordinary STALE: a reader scanning for urgency reads these");
  assert.equal(finding.revertsIdentity, true);
  assert.match(finding.detail, /would DELETE that line/);
  assert.match(finding.detail, /host\/ FIRST/, "and says what to do instead of the remedy");
});

test("#1974: the DIRECTION matters -- repo-has/host-lacks is the drift the remedy FIXES", () => {
  const state = unitState("a11ign-work-tick.service", {
    exists: (() => true) as never,
    read: ((p: string) => (p.startsWith(SHIPPED_DIR)
      ? "[Service]\nEnvironment=GH_CONFIG_DIR=/home/agent/workers/gh\n"
      : "[Service]\n")) as never,
  });
  assert.deepEqual(state.identityRevert, []);
  const [finding] = unitDrift([state]);
  assert.equal(finding.problem, "STALE",
    "this is exactly what `host:install` is for; shouting here would train a reader to ignore the shout");
});

test("#1974: the REMEDY LINE carries the warning, because the reader is there for the orphans", () => {
  const report = driftReport([
    ...unitDrift([staleWithIdentity()]),
    { unit: "a11ign-board-report.timer", problem: "ORPHANED", detail: "no longer shipped." },
  ]);
  assert.match(report, /DO NOT RUN THE REMEDY YET/);
  assert.match(report, /a11ign-work-tick\.service is installed with a `GH_CONFIG_DIR`/,
    "and names WHICH unit, so a reader with three findings knows which one is the live wire");
  assert.ok(report.indexOf("DO NOT RUN") < report.indexOf("pnpm run host:install\n"),
    "ABOVE the command, not below it -- a warning under the thing it warns about is read afterwards");
});

test("#1974 POSITIVE CONTROL: ordinary findings still get the plain one-line remedy", () => {
  const report = driftReport([{ unit: "a11ign-x.timer", problem: "ORPHANED", detail: "no longer shipped." }]);
  assert.match(report, /Remedy for all of them: pnpm run host:install/);
  assert.doesNotMatch(report, /DO NOT RUN/,
    "a warning on every report is a warning on no report");
});

test("#1993: an Exec command this repository cannot follow is OPAQUE, not clean", () => {
  assert.deepEqual(opaqueCommands("[Service]\nExecStart=/home/agent/.local/bin/board-report-dispatch.sh\n"),
    ["/home/agent/.local/bin/board-report-dispatch.sh"]);
  assert.deepEqual(opaqueCommands("[Service]\nExecStartPre=-/usr/bin/npm run primary:update\n"
    + "ExecStart=/usr/bin/node packages/agent-org/src/close-rows-sweep/close-rows-sweep.ts\n"), [],
  "POSITIVE CONTROL: `npm` and `node` are exactly the two this repository CAN follow into a file, so "
  + "charging them here would put the warning on every unit and therefore on none");
});

/** The inputs of the identity reads, with the shipped unit text `unit` and no other file on disk. */
const stub = (unit: string) => ({
  shippedDir: "/shipped",
  readDir: (() => ["a11ign-opaque.service"]) as never,
  read: ((p: string) => (p.startsWith("/shipped") ? unit : "")) as never,
});

test("#1993: a unit whose ExecStart is an unshipped script must still DECLARE its account", () => {
  const opaque = "[Service]\nExecStart=/home/agent/.local/bin/board-report-dispatch.sh\n";
  const [spending] = unitsSpendingGh(stub(opaque));
  assert.equal(spending.opaque, true, "the reach was NOT RULED OUT rather than READ, and the field says so");
  const [finding] = identityDrift(stub(opaque));
  assert.equal(finding.problem, "NO IDENTITY DECLARED");
  assert.match(finding.detail, /board-report-dispatch\.sh/, "it names the command, not just the unit");
  assert.match(finding.detail, /UNKNOWN rather than no/,
    "and says WHY it is charged -- a reader who thinks the check read the script will go looking for a "
    + "`gh` in it and conclude the check is broken");
  assert.deepEqual(identityDrift(stub(`${opaque}Environment=GH_CONFIG_DIR=/home/agent/workers/gh\n`)), [],
    "and the SAME unit with the line is not a finding -- the rule reads the declaration");
});

test("#1993: a unit that starts nothing at all is still not charged", () => {
  assert.deepEqual(unitsSpendingGh({
    shippedDir: "/shipped",
    readDir: (() => ["a11ign-quiet.service"]) as never,
    read: (() => "[Unit]\nDescription=nothing\n[Service]\nType=oneshot\n") as never,
  }), []);
});

test("#1993: the REMEDY LINE names the DELETION, because that is what silently stops something", () => {
  const report = driftReport(orphanedUnits(directories([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE)));
  assert.match(report, /DO NOT RUN THE REMEDY YET/);
  assert.match(report, /a11ign-board-report\.timer would be DELETED/,
    "and names WHICH unit -- a reader with three findings has to know which one is the live wire");
  assert.ok(report.indexOf("DO NOT RUN") < report.indexOf("pnpm run host:install\n"),
    "ABOVE the command, not below it -- a warning under the thing it warns about is read afterwards");
});

test("#1993 POSITIVE CONTROL: a RETIRED orphan still gets the plain one-line remedy", () => {
  const report = driftReport(orphanedUnits(directories([], ["a11ign-fleet-gated-nightly.timer"], RETIRED_HERE)));
  assert.match(report, /Remedy for all of them: pnpm run host:install/);
  assert.doesNotMatch(report, /DO NOT RUN/);
});

test("#1993: the board dispatch is SHIPPED, and faithful to the pair that actually runs", () => {
  const service = shippedText("a11ign-board-report.service");
  const timer = shippedText("a11ign-board-report.timer");
  assert.match(service, /^ExecStart=\/usr\/bin\/bash packages\/agent-org\/plugins\/github\/host\/board-report-dispatch\.sh$/m,
    "#1998: the SHIPPED program, named the way the other code-running units name theirs. It read "
    + "`/home/agent/.local/bin/board-report-dispatch.sh` until then -- 31 lines of bash carried by no "
    + "commit anywhere, so every property above was a property of a file nobody here could read");
  assert.ok(hasLine(service, `WorkingDirectory=${PROJECT_ROOT}`),
    "and the checkout that repository-relative path resolves against (the project's, from `host.json`), or systemd starts nothing");
  assert.match(timer, /^OnCalendar=\*-\*-\* 07:10:00 Europe\/London$/m,
    "London in the expression, not resolved once into a UTC hour that drifts at each BST boundary");
  assert.match(timer, /^Persistent=true$/m, "a host asleep at 07:10 still publishes");
  assert.doesNotMatch(service, /^\[Install\]$/m,
    "and the .service has NO [Install]: `WantedBy=default.target` would dispatch another board edition "
    + "at every boot. The timer is the only thing that may start it");
});

test("#1993: the board dispatch declares the PATH that reaches this host's `gh`, and whose account", () => {
  const service = shippedText("a11ign-board-report.service");
  assert.match(service, /^Environment=PATH=\/home\/agent\/\.local\/bin:/m,
    "the wrapper's directory FIRST, or the declaration changes nothing");
  assert.match(service, /^Environment=GH_CONFIG_DIR=\/home\/agent\/workers\/gh$/m,
    "the workers account: `a11ign-ai-workers` has push on a11ign/a11ign and has already dispatched four "
    + "workflow_dispatch runs there, and `board-report.yml` runs on `github.token` under its own "
    + "permissions block, so the edition does not depend on who dispatched it");
});

test("#2000: the worktree prune ships as a pair, so `host:install` has something to install", () => {
  const units = shippedUnits();
  assert.ok(units.includes("a11ign-worktree-prune.service"),
    "the service, or `host:install` copies nothing and the 16G stands");
  assert.ok(units.includes("a11ign-worktree-prune.timer"),
    "and the timer, which is the only half that makes it recur -- `hostUnitsInstall` enables `.timer` "
    + "units and nothing else, so a service shipped alone is installed, inert and reported as fine");
});

test("#2000: the unit passes `--apply`, or the clock runs a REPORT and the backlog stands", () => {
  const service = shippedText("a11ign-worktree-prune.service");
  assert.match(service, /^ExecStart=%h\/\.local\/bin\/pnpm run worktrees:prune -- --apply$/m);
  assert.deepEqual(entriesFromCommand(execCommands(service).at(-1) ?? ""),
    [join(TOOL_ROOT, "src/prune-worktrees.ts")],
    "and the command resolves through package.json to the script itself -- a renamed npm script leaves "
    + "the unit syntactically perfect and starting nothing");
  assert.ok(hasLine(service, `WorkingDirectory=${PROJECT_ROOT}`),
    "the PRIMARY checkout: `pruneWorktrees` identifies the tree it must never remove structurally, as "
    + "the one whose `.git` is a directory, so pointed at a linked worktree it would protect that one "
    + "and offer the fleet-driving checkout up instead");
  assert.doesNotMatch(service, /^\[Install\]$/m,
    "and the service has NO [Install]: `WantedBy=default.target` would also prune at boot, while `herdr` "
    + "is restoring sessions into trees that have by definition been git-quiet for longer than "
    + "ACTIVITY_WINDOW_MS. Install and the calendar are the two entry points; boot is not one of them");
});

test("#3038: a unit's script is still found behind node's own leading options, and `bash -c` is still read as nothing", () => {
  const found = programCandidates("/usr/bin/node --import=./src/lib/preload.ts src/work-gate.ts", { repoRoot: "/r", scripts: {} });
  assert.deepEqual(found, ["/r/src/work-gate.ts"], "without this the unit leaves `unitsSpendingGh`'s population, silently");
  assert.deepEqual(programCandidates("/usr/bin/bash -c 'echo hi'", { repoRoot: "/r", scripts: {} }), []);
  assert.deepEqual(programCandidates("/usr/bin/node src/update-tool.ts", { repoRoot: "/r", scripts: {} }), ["/r/src/update-tool.ts"]);
});
