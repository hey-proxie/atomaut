/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { PROJECT_ROOT } from "../host-units-project.ts";

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";

import { driftReport } from "../../host-units/host-check/host-check-report.ts";
import { ghSpawnReachedFrom, unitsSpendingGh } from "../../host-units/host-drift-findings-and-notes/gh-spawn-reach.ts";
import { supersededHostScripts } from "../../host-units/host-drift-findings-and-notes/superseded-host-scripts.ts";
import { entriesFromCommand, opaqueCommands, PLUGIN_HOST_DIR, PLUGIN_HOST_SCRIPTS, programCandidates, shellCommandWords, shellSpawnsGh, SHIPPED_DIR, shippedHostScripts, unitEntryPoints } from "../../host-units/shipped-unit-texts-and-declarations.ts";
import { hostUnitDrift } from "../../host-units/unit-drift/installed-unit-drift.ts";
import { missingUnitPrograms } from "../../host-units/unit-drift/missing-program-findings.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { NO_SYSTEMD, shippedText, SYSTEMD_OK } from "../host-units/host-units-fixture.ts";

after(standInForFile(hostProbes));

/**
 * The dispatch script that the board unit's relative `ExecStart` path lands on. The project's `packages/agent-org` is this tool, so the path is read through that link to the file this tool ships.
 */
const DISPATCH = join(PROJECT_ROOT, "packages/agent-org/plugins/github/host/board-report-dispatch.sh");

test("#1998: the dispatch ships here, and it is the program that actually runs", () => {
  assert.equal(realpathSync(DISPATCH), join(PLUGIN_HOST_DIR, "board-report-dispatch.sh"),
    "the project's `packages/agent-org` is this tool, so the path the unit names is the file this tool ships (the GitHub plugin's, since the script runs `gh`: A11-160, step 9)");
  assert.ok(shippedHostScripts().includes("board-report-dispatch.sh"),
    "among the scripts this tool ships beside its units, which now include the plugin's `host/` -- the whole row in one assertion");
  assert.ok(!existsSync(join(SHIPPED_DIR, "board-report-dispatch.sh")), "and it is not also in `host/`: one copy");
  const script = readFileSync(join(PLUGIN_HOST_DIR, "board-report-dispatch.sh"), "utf8");
  assert.match(script, /^set -euo pipefail$/m,
    "byte-faithful to the installed copy, whose own first act this is: a dispatch that swallowed a "
    + "failed `gh workflow run` would log a run id it never created");
  assert.equal(shellCommandWords(script).filter((w) => w === "gh").length, 2,
    "both `gh` calls, which is what the host measured: one `gh workflow run` and one `gh run list`. "
    + "The second is inside `$(...)` on an assignment line, and a reader counting line-leading words "
    + "would find one and charge the unit for half of what it spends");
  assert.match(script, /gh workflow run "\$\{WORKFLOW\}" --repo "\$\{REPO\}"/,
    "the dispatch itself, quoted from the file that has fired at 07:10 every morning since 2026-09-18");
});

test("A11-160: the scripts that run `gh` are the GitHub plugin's, listed by name, found in its `host/`, and the host directory holds none", () => {
  const inPlugin = readdirSync(PLUGIN_HOST_DIR).filter((name) => name.endsWith(".sh")).toSorted(compareCodeUnits);
  assert.deepEqual(inPlugin, [...PLUGIN_HOST_SCRIPTS].toSorted(compareCodeUnits), "the plugin's directory holds exactly the scripts the tool records for it");
  assert.deepEqual(readdirSync(SHIPPED_DIR).filter((name) => name.endsWith(".sh")), [], "and `host/` holds no script: the units stay there, their programs are the plugin's");
  assert.deepEqual(shippedHostScripts(), [...PLUGIN_HOST_SCRIPTS].toSorted(compareCodeUnits), "`shippedHostScripts` reads both directories");
  assert.deepEqual(shippedHostScripts({ directory: "/stand-in", read: (() => ["x.sh", "y.in"]) as never }), ["x.sh"], "a directory a test stands in for the tool's is read alone: the plugin's is not added to it");
  const starts: Record<string, string> = { "board-report-dispatch.sh": "board-report.service.in", "manager-spend-post.sh": "manager-spend-post.service.in", "trace-weekly-post.sh": "trace-weekly.service.in" };
  assert.deepEqual(Object.keys(starts).toSorted(compareCodeUnits), [...PLUGIN_HOST_SCRIPTS].toSorted(compareCodeUnits), "POSITIVE CONTROL: every script has the unit that starts it named here");
  for (const [script, unit] of Object.entries(starts)) {
    assert.ok(readFileSync(join(SHIPPED_DIR, unit), "utf8").split("\n").includes(`ExecStart=/usr/bin/bash packages/agent-org/plugins/github/host/${script}`), `${unit} starts ${script} where the plugin keeps it`);
  }
});

test("#1998: the board dispatch's `gh` is READ, not merely not-ruled-out", () => {
  const spending = unitsSpendingGh();
  const board = spending.find((u) => u.unit === "a11ign-board-report.service");
  assert.ok(board, "still IN the population -- `opaque` going quiet by the unit leaving is the one way "
    + "this assertion could pass while the row is undone");
  assert.equal(board.opaque, false, "the `gh` spawn was read out of the script, not inferred from a "
    + "path this repository cannot follow");
  assert.equal(board.via, DISPATCH,
    "and `via` names the file it was read from -- the entry point RESOLVED, which is the reason the "
    + "opaque branch stopped firing");
  assert.equal(board.declared, true, "#1993's identity line still stands");
  assert.deepEqual(spending.filter((u) => u.opaque), [],
    "no shipped unit starts anything this repository cannot read");
  assert.ok(spending.length >= 3, "the population is NOT EMPTY -- an emptiness assertion over a "
    + "`shippedDir` typo would read as compliance");
});

test("#1998: `unitEntryPoints` follows a shell interpreter exactly as it follows `node`", () => {
  const service = shippedText("a11ign-board-report.service");
  assert.deepEqual(unitEntryPoints(service), [DISPATCH]);
  assert.deepEqual(entriesFromCommand("/usr/bin/bash packages/agent-org/plugins/github/host/board-report-dispatch.sh"),
    [DISPATCH],
    "RELATIVE TO THIS CHECKOUT and not to the `WorkingDirectory` the unit names, or the answer would be "
    + "right in the primary checkout and wrong in every worktree and in CI");
  assert.deepEqual(entriesFromCommand("/usr/bin/bash -c 'gh workflow run x'"), [],
    "NEGATIVE CONTROL: `-c` is not a file, so it resolves to nothing and is correctly left unread "
    + "rather than guessed at");
});

test("#581: `node -e \"<code>\"` is inline code, not a script path, so a load check is no missing program", () => {
  const dependencies = { repoRoot: "/repo", scripts: {} };
  const code = "\"import('./packages/control/src/fleet-watch.ts')\"";
  assert.deepEqual(programCandidates("%h/.local/bin/node ./packages/control/src/fleet-watch.ts", dependencies),
    ["/repo/packages/control/src/fleet-watch.ts"],
    "POSITIVE CONTROL: the same file named as a script IS a candidate, so the empty results below are not an empty reader");
  for (const flag of ["-e", "--eval", "-p", "--print"]) {
    assert.deepEqual(programCandidates(`%h/.local/bin/node ${flag} ${code}`, dependencies), [],
      `\`${flag}\` hands node CODE: the eval string is not a program and must not be resolved against the WorkingDirectory`);
  }
  assert.deepEqual(programCandidates(`%h/.local/bin/node --eval=${code}`, dependencies), [], "the `=` form is inline code as well");
  assert.deepEqual(programCandidates("%h/.local/bin/node --import tsx ./packages/control/src/fleet-watch.ts", dependencies),
    ["/repo/packages/control/src/fleet-watch.ts"],
    "an option that is NOT inline code still falls through to the script after it, so the early return is not a blanket skip");
  const unit = `[Service]\nWorkingDirectory=/repo\nExecStartPre=%h/.local/bin/node -e ${code}\nExecStart=%h/.local/bin/node ./packages/control/src/fleet-watch.ts\n`;
  assert.deepEqual(missingUnitPrograms({
    installedDir: "/installed",
    readDir: (() => ["a11ign-fleet-watch.service"]) as never,
    read: (() => unit) as never,
    exists: (path) => String(path) === "/repo/packages/control/src/fleet-watch.ts",
  }), [], "THE UNIT AS FILED: its load check no longer reads as a missing program, and its real program is there");
});

test("#1998 NEGATIVE CONTROL: a shell script OUT of the tree is still OPAQUE", () => {
  assert.deepEqual(opaqueCommands("[Service]\nExecStart=/usr/bin/bash /opt/vendor/dispatch.sh\n"),
    ["/usr/bin/bash /opt/vendor/dispatch.sh"]);
  assert.deepEqual(opaqueCommands("[Service]\nExecStart=/home/agent/.local/bin/board-report-dispatch.sh\n"),
    ["/home/agent/.local/bin/board-report-dispatch.sh"],
    "the exact command this unit carried until this row, still unreadable and still charged");
  assert.deepEqual(
    opaqueCommands("[Service]\nExecStart=/usr/bin/bash packages/agent-org/plugins/github/host/board-report-dispatch.sh\n"),
    [], "POSITIVE CONTROL: the same interpreter, a path this repository ships, and it is readable");
});

test("#1998: a shell script spawns `gh` as a WORD, which the JavaScript pattern cannot see", () => {
  assert.equal(ghSpawnReachedFrom(join(PLUGIN_HOST_DIR, "board-report-dispatch.sh")),
    join(PLUGIN_HOST_DIR, "board-report-dispatch.sh"));
  assert.deepEqual(shellCommandWords('RUN_ID="$(gh run list --repo x)"'), ["gh", "\""],
    "the `(` split: the line's own first word is an assignment, skipped, and the call sits one "
    + "substitution in. The trailing `\"` is the OVER-APPROXIMATION this reader is allowed -- splitting "
    + "on separators without matching quotes can name a fragment that is not a command, and the only "
    + "question asked of the list is whether `gh` is in it, which no dangling quote can answer yes");
  assert.deepEqual(shellCommandWords('echo "at $(date -u +%FT%TZ)"'), ["echo", "date", "\""],
    "a substitution is a command position wherever it sits, including inside a quoted argument");
  assert.equal(shellSpawnsGh('ISSUE="a11ign#1998"; gh issue view "$ISSUE"\n'), true,
    "THE WORD BOUNDARY ON THE COMMENT STRIP, and its failure direction is the dangerous one: a `#` "
    + "mid-word is an issue reference, a fragment or an anchor, and stripping from it to end-of-line "
    + "deletes a REAL `gh` call further along -- a false NEGATIVE, which here reads as a unit that "
    + "spends nobody's pool");
  assert.equal(shellSpawnsGh("# gh workflow run x\necho done\n"), false,
    "NEGATIVE CONTROL: a `gh` in a COMMENT is not a spawn -- the shape that charged row-file.ts for a "
    + "note about the guard that read it (#804)");
  assert.equal(shellSpawnsGh("git push origin agent/gh-wrapper-1974\n"), false,
    "nor is `gh` inside a branch name, a path or a jq filter -- #1860 is this repository's own record "
    + "of `\\bgh\\b` over a whole file costing a file named after the thing it fixed");
  assert.equal(shellSpawnsGh("gh-real auth status\n"), false, "nor a DIFFERENT binary starting `gh`");
  assert.equal(shellSpawnsGh("if [ -n x ]; then /usr/bin/gh pr list; fi\n"), true,
    "POSITIVE CONTROL: past a keyword, past a separator, and by basename");
});

const scripts = (hostText: string | null) => ({
  shippedDir: "/shipped",
  scriptDir: "/home/agent/.local/bin",
  readDir: (() => ["board-report-dispatch.sh", "a11ign-x.service"]) as never,
  exists: ((p: string) => hostText !== null || !p.startsWith("/home/agent")) as never,
  read: ((p: string) => (p.startsWith("/shipped") ? "shipped\n" : hostText)) as never,
});

test("#1998: a leftover copy at ~/.local/bin is a finding, and says which way it differs", () => {
  assert.deepEqual(supersededHostScripts(scripts(null)), [],
    "POSITIVE CONTROL: no copy on the host is the correct state and must not be a finding, or this "
    + "check fires for ever and gets the whole report ignored");
  const [same] = supersededHostScripts(scripts("shipped\n"));
  assert.equal(same.problem, "SUPERSEDED COPY -- IDENTICAL FOR NOW");
  assert.equal(same.unit, "/home/agent/.local/bin/board-report-dispatch.sh");
  assert.match(same.detail, /matches the shipped file TODAY/,
    "identical is not safe, it is unchecked -- there is nothing holding the two together");
  const [drifted] = supersededHostScripts(scripts("edited by hand\n"));
  assert.equal(drifted.problem, "SUPERSEDED COPY -- ALREADY DIVERGED");
  assert.match(drifted.detail, /Read the diff before removing it/,
    "which of the two holds the change is a question this file cannot answer");
});

test("#1998: `host:check` ACTUALLY ASKS -- the check is wired, not merely written", () => {
  const drift = hostUnitDrift({
    shippedDir: "/shipped", scriptDir: "/home/agent/.local/bin", systemctl: SYSTEMD_OK,
    readDir: (() => ["board-report-dispatch.sh"]) as never,
    exists: (() => true) as never,
    read: ((p: string) => (p.startsWith("/shipped") ? "a\n" : "b\n")) as never,
  });
  assert.ok(drift.some((d) => d.problem.startsWith("SUPERSEDED COPY")),
    "the command a reader actually runs is `host:check`, and it reaches `hostUnitDrift` -- a finding "
    + "no report can print is a finding nobody gets");
  assert.deepEqual(hostUnitDrift({
    shippedDir: "/shipped", scriptDir: "/home/agent/.local/bin", systemctl: NO_SYSTEMD,
    readDir: (() => ["board-report-dispatch.sh"]) as never,
    exists: (() => true) as never, read: (() => "a\n") as never,
  }), [], "POSITIVE CONTROL: and a machine with no user systemd is told nothing about its ~/.local/bin "
    + "either -- a laptop that gets this finding is a laptop that silences the whole command");
});

test("#1998: the REMEDY LINE says the shared remedy does NOT fix it", () => {
  const report = driftReport(supersededHostScripts({
    shippedDir: "/shipped", scriptDir: "/home/agent/.local/bin",
    readDir: (() => ["board-report-dispatch.sh"]) as never,
    exists: (() => true) as never,
    read: ((p: string) => (p.startsWith("/shipped") ? "a\n" : "b\n")) as never,
  }));
  assert.match(report, /is NOT fixed by the remedy below/);
  assert.ok(report.indexOf("NOT fixed by the remedy") < report.indexOf("pnpm run host:install\n"),
    "ABOVE the command, not below it -- a warning under the thing it warns about is read afterwards");
  assert.match(report, /nothing in ~\/\.local\/bin/,
    "and says WHY `host:install` leaves it alone: this repository owns the a11ign-* units and owns "
    + "nothing in a directory that also holds `gh`, `gh-real` and `herdr`");
  assert.doesNotMatch(report, /DO NOT RUN THE REMEDY YET/,
    "NOT the destructive warning: running `host:install` here is harmless, it simply does not help");
});
