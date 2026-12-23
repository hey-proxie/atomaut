// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import { test } from "node:test";
import { testEach } from "../lib/test-each.ts";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, mkdirSync, realpathSync, rmSync, writeFileSync, statSync,
  existsSync, copyFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { basename, dirname, join } from "node:path";
import { PROJECT_ROOT, TOOL_ROOT } from "./host-units-project.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import { renderWrapper } from "../../plugins/github/wrapper.ts";
import { sandboxGitEnv } from "../lib/git-env.ts";
import { shippedUnits, SHIPPED_DIR, PLUGIN_HOST_DIR, PLUGIN_HOST_SCRIPTS, execCommands, entriesFromCommand, opaqueCommands, shellCommandWords, shellSpawnsGh, shippedHostScripts, unitEntryPoints, programCandidates, PROJECT_UNITS_DIR, shippedUnitText, shippedScriptText, leadsListText, OPTIONAL_UNITS, HOST_OPTIONAL_UNITS, TOOL_ENTRIES, toolForm, declaredProjectKeys, workTickToolForm, autoMemorySeatLabels } from "../host-units/shipped-unit-texts-and-declarations.ts";
import { type Finding, unitState, unitDrift, systemdUserAvailable, orphanedUnits, ghSpawnReachedFrom, identityDrift, unitsSpendingGh, humanLoginOnHost, HUMAN_LOGIN_ON_HOST, retiredHere, addedOnSomeRef, orphanOrigin, supersededHostScripts, hostIdentityDrift, hostIdentityNotes, ownedIdentityFiles, compileCacheNotes, WORKERS_README, HUMAN_ACCOUNT_ALLOWED, compileCacheDrift, declaredCompileCache, codexTrustDrift, codexTrustedProjects, windowEnd, seatWrapperNotes } from "../host-units/host-drift-findings-and-notes.ts";
import { driftReport, hostUnitsNotChecked, hostUnitsInstall, hostUnitDrift, permissionModeDrift, missingUnitPrograms, workingDirectoryOf, rowReviewSkillInstall, rowReviewSkillDrift, rowReviewSkillPath, rowReviewSkillState, modelEffortDrift, sessionModelDrift, unclassifiedEntries, hostVariableAsRun } from "../host-units.ts";
import { hostIdentityInstall, reviewerDoorInstall, ROW_REVIEW_SKILL_FILES, ROW_REVIEW_SKILL_SOURCE, sessionModelNotes, lastModelIn, liveClaudeSessions, windowEndNotes } from "../host-units/gh-wrapper-and-notes.ts";
import { LONG_RUNNING_TEMPLATES } from "../host-config.ts";
import { DECLARED_CLAUDE_MODELS, PROFILES, CLAUDE_EFFORTS, HAIKU_MODEL_ID, HAIKU_TIER_LABEL } from "../worker-profile.ts";
import { HostConfigRefusal, homeHostConfig, parseBeforeTick, parseHostConfig, readUnitsDeclaration, renderTemplate, renderedName, templateValues } from "../host-config.ts";
import { tmpDir, tmpDirForFile } from "../lib/tmp-fixture.ts";

/**
 * The keys of a project that has not turned the chairman-messaging units on. The tests that pin the units the tool ships pass this as `declaredKeys`, so a fixture that later declares `messaging` does not turn them red.
 */
const WITHOUT_MESSAGING = new Set(["causes", "units"]);

/**
 * One shipped unit as it installs. The tool's units are rendered from `host/*.in` templates and the project's are read verbatim, so a unit is asked for by its installed name and not by a directory.
 *
 * @param unit the installed name of the unit, such as `a11ign-work-tick.timer`
 */
const shippedText = (unit: string): string => {
  const text = shippedUnitText(unit);
  assert.ok(text !== null, `nothing ships a unit named ${unit}`);
  return text;
};

/**
 * A shipped unit with the install's placeholders filled in for a checkout at `/p`, as `host:install` would render it.
 *
 * @param name the file name of the unit in the shipped directory
 */
const renderedUnit = (name: string): string => readFileSync(join(SHIPPED_DIR, name), "utf8")
  .replaceAll("@@checkout@@", "/p").replaceAll("@@binDir@@", "/b").replaceAll("@@home@@", "/h").replaceAll("@@workersDir@@", "/w");

/**
 * A shipped unit as the tool installs it: rendered, then run from `/tool` with its project at `/project`.
 *
 * @param name the file name of the unit in the shipped directory
 */
const installedAsTool = (name: string): string => toolForm(name, renderedUnit(name), { tool: "/tool", checkout: "/project", beforeTicks: [] });

/**
 * Whether a unit holds this exact line. The fixture project's checkout is a temp path, so a line naming it is matched whole and not as a pattern.
 *
 * @param unit the text of the unit
 * @param line the exact line to look for
 */
const hasLine = (unit: string, line: string): boolean => unit.split("\n").includes(line);

const SYSTEMD_OK = () => "LANG=C\n";
const NO_SYSTEMD = () => { throw new Error("systemctl: command not found"); };

/**
 * `systemctl` as a lookup table: {verb: {unit: answer}}. The real one writes the word to stdout and exits non-zero for inactive or disabled, so this throws with the word in `stdout`; a stub that only returned it would let a `catch`-less implementation pass and crash on a real host.
 *
 * @param answers the word systemctl gives for each verb and unit
 */
const systemctlStub = (answers: Record<string, Record<string, string>>) => (args: string[]) => {
  if (args[0] === "show-environment") return "LANG=C\n";
  const word = answers[args[0]]?.[args[1]] ?? "unknown";
  if (word === "active" || word === "enabled") return `${word}\n`;
  const error: Error & { stdout?: string } = new Error(`Command failed: systemctl ${args.join(" ")}`);
  error.stdout = `${word}\n`;
  throw error;
};

test("#1858: a shipped unit that was never installed is the finding", () => {
  const state = unitState("a11ign-fleet-gated-nightly.timer", {
    exists: (() => false) as never,
    systemctl: systemctlStub({ "is-enabled": {}, "is-active": {} }),
  });
  assert.equal(state.present, false);
  assert.equal(state.current, null,
    "NULL, not false -- 'there is no copy' and 'the copy differs' need different remedies");
  const [finding] = unitDrift([state]);
  assert.equal(finding.problem, "NOT INSTALLED");
  assert.match(finding.detail, /It cannot run/);
});

test("#1858: ENABLED BUT NOT RUNNING is its own finding -- the one that actually happened", () => {
  const state = unitState("a11ign-corpus-snapshot.timer", {
    exists: (() => true) as never,
    read: ((p: string) => (String(p).includes("host/") ? "X" : "X")) as never,
    systemctl: systemctlStub({
      "is-enabled": { "a11ign-corpus-snapshot.timer": "enabled" },
      "is-active": { "a11ign-corpus-snapshot.timer": "inactive" },
    }),
  });
  assert.deepEqual([state.enabled, state.active], ["enabled", "inactive"],
    "the word systemd used survives the non-zero exit -- reading only the exit code loses it");
  const [finding] = unitDrift([state]);
  assert.equal(finding.problem, "ENABLED BUT NOT RUNNING");
  assert.match(finding.detail, /--now/, "and it names the flag whose absence causes it");
});

test("#1858: a timer that is enabled AND active is NOT a finding -- the positive control", () => {
  const state = unitState("a11ign-work-tick.timer", {
    exists: (() => true) as never,
    read: (() => "X") as never,
    systemctl: systemctlStub({
      "is-enabled": { "a11ign-work-tick.timer": "enabled" },
      "is-active": { "a11ign-work-tick.timer": "active" },
    }),
  });
  assert.deepEqual(unitDrift([state]), [],
    "this check must be capable of finding nothing, or every report is noise");
});

test("#1858: an installed copy that DIFFERS from the repository is STALE", () => {
  const state = unitState("a11ign-work-tick.service", {
    exists: (() => true) as never,
    read: ((p: string) => (String(p).startsWith(SHIPPED_DIR) ? "NEW" : "OLD")) as never,
  });
  assert.equal(state.current, false);
  const [finding] = unitDrift([state]);
  assert.equal(finding.problem, "STALE");
  assert.match(finding.detail, /does NOT reach the host until it is reinstalled/);
});

test("#1858: a .service is judged on PRESENT and CURRENT only -- a service has no timer's liveness", () => {
  const state = unitState("a11ign-work-tick.service", {
    exists: (() => true) as never, read: (() => "X") as never,
    systemctl: (() => { throw new Error("must not be asked about a .service"); }) as never,
  });
  assert.deepEqual([state.enabled, state.active], [null, null]);
  assert.deepEqual(unitDrift([state]), []);
});

test("#1858: NO SYSTEMD REPORTS NOTHING, and says so rather than saying everything is fine", () => {
  assert.equal(systemdUserAvailable(NO_SYSTEMD as never), false);
  assert.equal(systemdUserAvailable(SYSTEMD_OK as never), true);
  assert.deepEqual(hostUnitDrift({ systemctl: NO_SYSTEMD as never }), [],
    "a developer checkout is not a host that failed to install anything");
  assert.match(hostUnitsNotChecked(), /NOT CHECKED/);
  assert.doesNotMatch(hostUnitsNotChecked(), /every shipped unit is installed/,
    "NOT ASKED and ALL CORRECT are both an empty list, and the report must never say the second when "
    + "it means the first");
  assert.match(driftReport([]), /every shipped unit is installed/);
});

test("#1858: the installer uses `enable --now`, never a bare `enable`", () => {
  const calls: string[][] = [];
  const copied: string[] = [];
  hostUnitsInstall({
    installedDir: "/installed",
    declaredKeys: WITHOUT_MESSAGING,
    systemctl: ((args: string[]) => { calls.push(args); return ""; }) as never,
    write: ((to: string) => { copied.push(String(to)); }) as never,
    mkdir: (() => undefined) as never,
    out: () => undefined,
  });
  assert.ok(copied.length > 0, "it copied the units it found");
  assert.deepEqual(calls[0], ["daemon-reload"], "reload BEFORE enabling, or systemd enables a stale unit");
  const enables = calls.filter((c) => c[0] === "enable");
  const longRunning = LONG_RUNNING_TEMPLATES.map((template) => `a11ign-${template.replace(/\.in$/, "")}`);
  assert.ok(enables.length > 0, "and it enabled the timers");
  for (const call of enables) {
    assert.deepEqual(call.slice(0, 2), ["enable", "--now"], `bare enable in ${JSON.stringify(call)}`);
    assert.ok(/\.timer$/.test(call[2]) || longRunning.includes(call[2]), `only timers and the long-running services are enabled, not ${call[2]}`);
  }
  assert.ok(enables.some((call) => call[2] === "a11ign-otel-receiver.service"), "POSITIVE CONTROL: the OTel receiver (#4071) is started by the install, not left installed and stopped");
});

test("#1858: every unit this repository ships is discovered -- against the real directory", () => {
  const units = shippedUnits();
  assert.ok(units.includes("a11ign-work-tick.timer"), "the tick timer is the one known-good unit");
  assert.ok(units.includes("a11ign-corpus-release-nightly.timer"),
    "and the project's own nightly, read from `.agent-org/units/` beside the tool's templates");
  assert.ok(!units.some((u) => u.startsWith("a11ign-fleet-gated-nightly")),
    "the retired nightly must not ship");
  assert.deepEqual(units, [...units].sort(), "sorted, so a report reads the same way twice");
  assert.ok(units.every((u) => u.endsWith(".timer") || u.endsWith(".service")),
    "nothing but units -- a README dropped in that directory must not become a finding");
});

/** A host `settings.json` that satisfies every settings check: the permission posture and the declared effort entries. */
const SATISFIED_SETTINGS = JSON.stringify({ permissions: { defaultMode: "bypassPermissions" },
  modelSettings: Object.fromEntries(Object.values(DECLARED_CLAUDE_MODELS).map((m) => [m.id, { effortLevel: m.effortLevel }])) });

const settings = (json: string) => ({
  settingsPath: "/home/agent/.claude/settings.json",
  exists: (() => true) as never,
  read: (() => json) as never,
});

test("#1863: bypassPermissions is the only posture that is NOT a finding", () => {
  assert.deepEqual(permissionModeDrift(settings('{"permissions":{"defaultMode":"bypassPermissions"}}')), [],
    "the positive control -- this check must be capable of passing");
});

test("#1863: auto mode is the finding, and the message says WHY it strands a session", () => {
  const [finding] = permissionModeDrift(settings('{"permissions":{"defaultMode":"acceptEdits"}}'));
  assert.equal(finding.problem, "ORG IS IN AUTO MODE");
  assert.match(finding.detail, /acceptEdits/, "it names the mode it found rather than only the one it wants");
  assert.match(finding.detail, /cannot ask either/,
    "the compounding half: AskUserQuestion is removed, so the session stops with NO signal at all");
  assert.match(finding.detail, /does not survive herdr resuming/,
    "and it says why the launch flag is not the remedy, or the next reader adds the flag again");
});

test("#1863: an ABSENT key and an absent FILE are both findings, neither silently fine", () => {
  const [unset] = permissionModeDrift(settings('{"model":"opus[1m]"}'));
  assert.equal(unset.problem, "ORG IS IN AUTO MODE");
  assert.match(unset.detail, /unset/, "an absent key is auto mode -- that is exactly how this happened");
  const [absent] = permissionModeDrift({ settingsPath: "/nope", exists: (() => false) as never });
  assert.equal(absent.problem, "NO SETTINGS FILE");
});

const withEffort = (entries: Record<string, { effortLevel: string }>) =>
  settings(JSON.stringify({ permissions: { defaultMode: "bypassPermissions" }, modelSettings: entries }));

test("#2783: the repo records the effort the org depends on for the CURRENT model (the row's open-check)", () => {
  assert.deepEqual(DECLARED_CLAUDE_MODELS.sonnet, { id: "claude-sonnet-5-5", effortLevel: "high" });
});

test("#2783: a host with the declared entry is clean, and MORE effort than declared is not a finding either", () => {
  assert.deepEqual(modelEffortDrift(withEffort({ "claude-sonnet-5-5": { effortLevel: "high" } })), [],
    "the positive control -- this check must be capable of passing");
  assert.deepEqual(modelEffortDrift(withEffort({ "claude-sonnet-5-5": { effortLevel: "xhigh" } })), []);
});

test("#2783: a MISSING entry is the finding, and it names the model, the value to add and that it cannot fix", () => {
  const [finding] = modelEffortDrift(withEffort({ "claude-sonnet-5": { effortLevel: "high" } }));
  assert.equal(finding.problem, "EFFORT NOT SET FOR claude-sonnet-5-5");
  assert.match(finding.detail, /has no entry/);
  assert.match(finding.detail, /"claude-sonnet-5-5": \{ "effortLevel": "high" \}/, "the line to add, not only the complaint");
  assert.match(finding.detail, /cannot fix/, "it says it only checks");
});

test("#2783: a LOWER or unrecognised effort is a finding, and a file with no modelSettings at all is a missing one", () => {
  const [lower] = modelEffortDrift(withEffort({ "claude-sonnet-5-5": { effortLevel: "medium" } }));
  assert.match(lower.detail, /is "medium"/);
  const [typo] = modelEffortDrift(withEffort({ "claude-sonnet-5-5": { effortLevel: "hgih" } }));
  assert.match(typo.detail, /is "hgih"/, "a value outside the vocabulary must not compare as 'not lower'");
  const [none] = modelEffortDrift(settings('{"model":"sonnet"}'));
  assert.match(none.detail, /has no entry/);
});

test("#2783: an absent or unparseable file is permissionModeDrift's finding and is NOT repeated here", () => {
  assert.deepEqual(modelEffortDrift({ settingsPath: "/nope", exists: (() => false) as never }), []);
  assert.deepEqual(modelEffortDrift(settings("{ this is not json")), []);
  assert.equal(permissionModeDrift(settings("{ this is not json"))[0].problem, "UNREADABLE",
    "the emptiness above is only honest because the sibling check DOES report the same fixture");
});

test("#2783: the declaration is tied to PROFILES -- every claude alias the org runs is declared, at the highest effort asked", () => {
  const asked = new Map<string, number>();
  for (const profile of Object.values(PROFILES) as { kind: string, model: string, effort: string }[]) {
    if (profile.kind !== "claude") continue;
    asked.set(profile.model, Math.max(asked.get(profile.model) ?? -1, CLAUDE_EFFORTS.indexOf(profile.effort)));
  }
  assert.ok(asked.size > 0, "the population is not empty: PROFILES has claude causes");
  for (const [alias, rank] of asked) {
    const declared = (DECLARED_CLAUDE_MODELS as Record<string, { effortLevel: string }>)[alias];
    assert.ok(declared, `PROFILES runs \`${alias}\` and DECLARED_CLAUDE_MODELS does not declare it`);
    assert.ok(CLAUDE_EFFORTS.includes(declared.effortLevel),
      "a declared effort outside the vocabulary would rank -1 and make every host entry compare as satisfying it");
    assert.ok(CLAUDE_EFFORTS.indexOf(declared.effortLevel) >= rank,
      `${alias} is declared at ${declared.effortLevel}, below an effort a PROFILES cause asks for`);
  }
});

test("#2783: hostUnitDrift carries it -- a host with the permission posture but no effort entry has the finding", () => {
  const host = hostWithOneUnit("");
  const clean = hostUnitDrift(host).filter((d) => /EFFORT/.test(d.problem));
  assert.deepEqual(clean, [], "SATISFIED_SETTINGS satisfies it");
  writeFileSync(host.settingsPath, '{"permissions":{"defaultMode":"bypassPermissions"}}');
  assert.deepEqual(hostUnitDrift(host).filter((d) => /EFFORT/.test(d.problem)).map((d) => d.problem),
    ["EFFORT NOT SET FOR claude-sonnet-5-5"]);
});

/**
 * @param model the model the answer claims to come from
 */
const answered = (model: string) => JSON.stringify({ type: "assistant", message: { model, role: "assistant" } });

test("#2783: lastModelIn reads the LAST assistant answer, ignores <synthetic>, and survives a record cut in half", () => {
  const text = ["}, cut mid-record", answered("claude-sonnet-5"), '{"type":"user","message":{"role":"user"}}',
    answered("claude-sonnet-5-5"), answered("<synthetic>"), '{"type":"last-prompt"}', '{"half":'].join("\n");
  assert.equal(lastModelIn(text), "claude-sonnet-5-5", "the newest real model, not the first and not the placeholder");
  assert.equal(lastModelIn('{"type":"user"}\n'), null, "no answer is null, never a guess");
});

/**
 * The roster `sessionModelDrift` reads, handed in. Left to default, it would read whatever project this runs from, and a seat that project declares would change a test's answer.
 *
 * @param declared the seat-to-model map, or null when the roster cannot be read
 */
const rosterSeats = (declared: Record<string, string> | null) => () => declared;

/** The trackers beyond the first that `trackerKeys` reads, handed in so that no project's own declaration changes the answer: the one other tracker the org declares is `agent-org`. */
const keys = { trackerKeys: () => ["agent-org"] };

const sessionsDir = (files: Record<string, string>) => {
  const root = tmpDir("host-units-2783-");
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, ".."), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
};

test("#2783: a session on the declared model is clean; one still on the OLD model is the finding, with its remedy", () => {
  const projectsDir = sessionsDir({
    "-home-agent-repos-a11y-witness/aaa.jsonl": `${answered("claude-sonnet-5-5")}\n`,
    "-home-agent-repos-a11y-witness/bbb.jsonl": `${answered("claude-sonnet-5")}\n`,
    "-home-agent-repos-wt-2783/ccc.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  });
  try {
    const sessions = [
      { name: "ceo", cwd: "/home/agent/repos/a11y-witness", sessionId: "aaa" },
      { name: "product-manager", cwd: "/home/agent/repos/a11y-witness", sessionId: "bbb" },
      { name: "worker-2783", cwd: "/home/agent/repos/wt-2783", sessionId: "ccc" },
    ];
    const drift = sessionModelDrift({ sessions, projectsDir, seatModels: rosterSeats({}), rowLabels: () => [] });
    assert.deepEqual(drift.map((d) => d.unit), ["session product-manager"],
      "only the resumed one; the transcript directory is the cwd with `/` and `.` turned into `-`");
    assert.equal(drift[0].problem, "SESSION ON AN UNDECLARED MODEL");
    assert.match(drift[0].detail, /`claude-sonnet-5`/, "it names what it found");
    assert.match(drift[0].detail, /\/model <alias>/, "and the in-place remedy");
    assert.match(drift[0].detail, /cannot switch/, "and says it only reads");
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

const tierRows = (labelled: Record<number, readonly string[] | null>) => (row: number) => labelled[row] ?? null;

test("#4457: a worker on a tier:haiku row is expected on Haiku -- Haiku is clean, Sonnet is the finding naming the row and both ids", () => {
  const projectsDir = sessionsDir({
    "-wt-11/h.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-wt-12/s.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  });
  try {
    const sessions = [{ name: "worker-11", cwd: "/wt-11", sessionId: "h" },
      { name: "worker-12", cwd: "/wt-12", sessionId: "s" }];
    const rowLabels = tierRows({ 11: [HAIKU_TIER_LABEL], 12: [HAIKU_TIER_LABEL] });
    const drift = sessionModelDrift({ sessions, projectsDir, seatModels: rosterSeats({}), rowLabels, ...keys });
    assert.deepEqual(drift.map((d) => d.unit), ["session worker-12"], "Haiku on a Haiku row raises nothing; Sonnet on it does");
    assert.match(drift[0].detail, /row #12/, "it names the row");
    assert.match(drift[0].detail, /`claude-sonnet-5-5`/, "and what it found");
    assert.match(drift[0].detail, new RegExp(`\`${HAIKU_MODEL_ID}\``), "and what the tier expects");
    assert.doesNotMatch(drift[0].detail, /\/model <alias>/, "and does not send the reader to put a Haiku-tier worker on Sonnet");
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

/**
 * Runs one session on Haiku under the given name, so the cases differ only by that name.
 *
 * @param name the session's name, which decides whether it is a worker
 * @param extra overrides for the other inputs of `sessionModelDrift`, such as `trackerKeys` or `rowLabels`
 */
const onHaiku = (name: string, extra: Partial<Parameters<typeof sessionModelDrift>[0]> = {}) => {
  const projectsDir = sessionsDir({ "-x/s.jsonl": `${answered(HAIKU_MODEL_ID)}\n` });
  try {
    return sessionModelDrift({ sessions: [{ name, cwd: "/x", sessionId: "s" }], projectsDir, seatModels: rosterSeats({}), rowLabels: () => ["in-progress"], ...keys, ...extra });
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
};

test("agent-org#795: a worker the router started on Haiku is not drift -- a keyed worker and a plain worker-<n> with no tier label alike; a standing seat on Haiku still is", () => {
  assert.deepEqual(onHaiku("worker-agent-org-791"), [], "keyed worker (`worker-<key>-<n>`): the row is another tracker's, and the router, not a label, chose Haiku");
  assert.deepEqual(onHaiku("worker-4918"), [], "plain worker-<n> whose row carries no tier:haiku label: the same finding by the other path");
  for (const seat of ["orchestrator", "ceo", "product-manager"]) {
    assert.deepEqual(onHaiku(seat).map((d) => d.unit), [`session ${seat}`], `CONTROL: ${seat} on Haiku is the resumed-session drift #2783 exists to catch`);
  }
});

test("agent-org#795: the worker allowance is for a worker's NAME with a declared key, and a keyed worker never reads the first tracker's row of its number", () => {
  const asked: number[] = [];
  const rowLabels = (row: number) => { asked.push(row); return ["in-progress"]; };
  assert.deepEqual(onHaiku("worker-agent-org-791", { rowLabels }), []);
  assert.deepEqual(asked, [], "worker-agent-org-791 is agent-org#791; reading #791 in the first tracker would be another row's labels");
  assert.deepEqual(onHaiku("worker-4918", { rowLabels }), []);
  assert.deepEqual(asked, [4918], "a first-tracker worker's own row is still read, for its tier label");
  assert.deepEqual(onHaiku("worker-capture-2407").map((d) => d.unit), ["session worker-capture-2407"], "a key no tracker declares is no worker's name");
  assert.deepEqual(onHaiku("worker-agent-org-791", { trackerKeys: () => [] }).map((d) => d.unit), ["session worker-agent-org-791"],
    "a declaration that could not be read knows no key, so a keyed name is judged against the org's models alone, which fails toward the finding");
  assert.deepEqual(onHaiku("worker-agent-org-12-7").map((d) => d.unit), ["session worker-agent-org-12-7"], "a key never ends in `-<digits>`, so this is no worker's name");
});

test("agent-org#795: the default reading of a worker's name needs no declaration for a plain worker-<n>", () => {
  const projectsDir = sessionsDir({ "-x/s.jsonl": `${answered(HAIKU_MODEL_ID)}\n` });
  try {
    const run = (name: string) => sessionModelDrift({ sessions: [{ name, cwd: "/x", sessionId: "s" }], projectsDir, seatModels: rosterSeats({}), rowLabels: () => ["in-progress"] }).length;
    assert.deepEqual({ plainWorker: run("worker-4918"), seat: run("orchestrator") }, { plainWorker: 0, seat: 1 });
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

testEach("agent-org#795: a worker on a model NEITHER the org nor the router names is still the finding, and it says the router's Haiku is allowed", [
  { name: "names what it found", check: (detail: string) => assert.match(detail, /`claude-sonnet-5`/, "it names what it found") },
  { name: "the org's model", check: (detail: string) => assert.match(detail, /the org declares `claude-sonnet-5-5`/, "and the org's model") },
  { name: "the router's Haiku", check: (detail: string) => assert.match(detail, new RegExp(`may also be on \`${HAIKU_MODEL_ID}\``), "and that the router's Haiku is not what it is reporting") },
  { name: "the in-place remedy", check: (detail: string) => assert.match(detail, /\/model <alias>/, "and keeps the in-place remedy") },
], (testCase) => {
  const projectsDir = sessionsDir({ "-x/o.jsonl": `${answered("claude-sonnet-5")}\n` });
  try {
    for (const name of ["worker-agent-org-791", "worker-4918"]) {
      const drift = sessionModelDrift({ sessions: [{ name, cwd: "/x", sessionId: "o" }], projectsDir, seatModels: rosterSeats({}), rowLabels: () => ["in-progress"], ...keys });
      assert.deepEqual(drift.map((d) => d.unit), [`session ${name}`]);
      testCase.check(drift[0].detail);
    }
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

test("#4457: a worker on an UNLABELLED row or one that cannot be read is judged on its start (agent-org#795), not on a label it does not carry", () => {
  const projectsDir = sessionsDir({
    "-wt-13/a.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-wt-14/b.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-wt-15/c.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  });
  try {
    const sessions = [{ name: "worker-13", cwd: "/wt-13", sessionId: "a" }, { name: "worker-14", cwd: "/wt-14", sessionId: "b" },
      { name: "worker-15", cwd: "/wt-15", sessionId: "c" }];
    const drift = sessionModelDrift({ sessions, projectsDir, seatModels: rosterSeats({}), ...keys,
      rowLabels: tierRows({ 13: ["in-progress"], 14: null, 15: ["in-progress"] }) });
    assert.deepEqual(drift, [], "Haiku on a plain row and on an unreadable one is a router start, and Sonnet on a plain row is clean");
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

test("#4457: a session that is not a worker is never looked up, whatever the lookup would say", () => {
  const projectsDir = sessionsDir({ "-x/ceo.jsonl": `${answered(HAIKU_MODEL_ID)}\n` });
  try {
    const asked: number[] = [];
    const drift = sessionModelDrift({ sessions: [{ name: "ceo", cwd: "/x", sessionId: "ceo" }], projectsDir, seatModels: rosterSeats({}), ...keys,
      rowLabels: (row) => { asked.push(row); return [HAIKU_TIER_LABEL]; } });
    assert.deepEqual(drift.map((d) => d.unit), ["session ceo"], "a standing seat on Haiku is drift");
    assert.deepEqual(asked, [], "no row was read for it");
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

testEach("#4762: a seat on the model its roster entry declares is clean; one on another is the finding, naming the roster and a remedy that keeps the declaration", [
  { name: "names the roster", check: (detail: string) => assert.match(detail, /its roster entry declares `claude-haiku-5-5`/, "it names the roster as the source") },
  { name: "what it found", check: (detail: string) => assert.match(detail, /`claude-sonnet-5-5`/, "and what it found") },
  { name: "the declared model", check: (detail: string) => assert.match(detail, new RegExp(`/model ${HAIKU_MODEL_ID}`), "the remedy names the DECLARED model") },
  { name: "no bare placeholder", check: (detail: string) => assert.doesNotMatch(detail, /\/model (<alias>|sonnet)/, "and never Sonnet or a bare placeholder") },
  { name: "not the org's table", check: (detail: string) => assert.doesNotMatch(detail, /the org declares/, "the org's table is not the source for this seat") },
], (testCase) => {
  const projectsDir = sessionsDir({
    "-x/lh.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/ls.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  });
  try {
    const seatModels = rosterSeats({ liaison: HAIKU_MODEL_ID, scribe: HAIKU_MODEL_ID });
    const onHaiku = sessionModelDrift({ sessions: [{ name: "liaison", cwd: "/x", sessionId: "lh" }], projectsDir, seatModels });
    assert.deepEqual(onHaiku, [], "POSITIVE CONTROL: the declared model, which is NOT the org's Sonnet, raises nothing");
    const onSonnet = sessionModelDrift({ sessions: [{ name: "scribe", cwd: "/x", sessionId: "ls" }], projectsDir, seatModels });
    assert.deepEqual(onSonnet.map((d) => d.unit), ["session scribe"]);
    testCase.check(onSonnet[0].detail);
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

test("#4762: a seat declaring nothing, a worker and an unreadable roster are judged as before", () => {
  const projectsDir = sessionsDir({
    "-x/c.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/w.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/o.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  });
  try {
    const sessions = [{ name: "ceo", cwd: "/x", sessionId: "c" }, { name: "worker-7", cwd: "/x", sessionId: "w" }, { name: "liaison", cwd: "/x", sessionId: "o" }];
    const rowLabels = tierRows({ 7: [HAIKU_TIER_LABEL] });
    const declares = sessionModelDrift({ sessions, projectsDir, rowLabels, ...keys, seatModels: rosterSeats({ liaison: HAIKU_MODEL_ID }) });
    assert.deepEqual(declares.map((d) => d.unit), ["session ceo", "session liaison"],
      "ceo declares nothing so Haiku is drift; the tier worker is still expected on Haiku; liaison declared Haiku and is on Sonnet");
    assert.match(declares[0].detail, /\/model <alias>/, "the undeclared seat keeps the org remedy");
    const unreadable = sessionModelDrift({ sessions, projectsDir, rowLabels, ...keys, seatModels: rosterSeats(null) });
    assert.deepEqual(unreadable.map((d) => d.unit), ["session ceo"], "an unreadable roster declares nothing: Sonnet is clean, as before");
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

test("#4762: a declared ALIAS resolves to the id the org names for it, a context suffix is dropped, and one it cannot resolve is not a finding", () => {
  const projectsDir = sessionsDir({
    "-x/a.jsonl": `${answered("claude-sonnet-5-5")}\n`,
    "-x/b.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/c.jsonl": `${answered("claude-opus-5-5")}\n`,
  });
  try {
    const sessions = [{ name: "a", cwd: "/x", sessionId: "a" }, { name: "b", cwd: "/x", sessionId: "b" }, { name: "c", cwd: "/x", sessionId: "c" }];
    const clean = sessionModelDrift({ sessions, projectsDir, seatModels: rosterSeats({ a: "sonnet[1m]", b: "haiku", c: "opus[1m]" }) });
    assert.deepEqual(clean, [], "sonnet[1m] -> claude-sonnet-5-5 and haiku -> HAIKU_MODEL_ID match; opus has no id here, so it is not judged");
    const withSuffixed = [...sessions, { name: "d", cwd: "/x", sessionId: "b" }];
    const drifted = sessionModelDrift({ sessions: withSuffixed, projectsDir, seatModels: rosterSeats({ a: "haiku", b: "sonnet", c: "opus", d: "sonnet[1m]" }) });
    assert.deepEqual(drifted.map((d) => d.unit), ["session a", "session b", "session d"], "an alias is checked against ITS id, in both directions, suffixed or not");
    assert.match(drifted[0].detail, /declares `haiku` \(`claude-haiku-5-5`\)[\s\S]*\/model haiku/, "the alias is shown with the id it stands for, and is the remedy");
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

test("#2783: a session with no answer yet is a NOTE, never a finding and never silently clean", () => {
  const projectsDir = sessionsDir({ "-home-agent-repos-a11y-witness/fresh.jsonl": '{"type":"mode"}\n' });
  try {
    const sessions = [{ name: "orchestrator", cwd: "/home/agent/repos/a11y-witness", sessionId: "fresh" },
      { name: "no-file", cwd: "/home/agent/repos/a11y-witness", sessionId: "missing" }];
    assert.deepEqual(sessionModelDrift({ sessions, projectsDir, seatModels: rosterSeats({}) }), [],
      "the gate wakes a session on any finding, and 'has not answered yet' is nothing to wake anybody for");
    assert.deepEqual(sessionModelNotes({ sessions, projectsDir }).map((n) => [n.unit, n.problem]),
      [["session orchestrator", "MODEL UNKNOWN"], ["session no-file", "MODEL UNKNOWN"]]);
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

test("#2783: only the TAIL of a transcript is read, so a multi-megabyte one costs a bounded read", () => {
  const filler = `${JSON.stringify({ type: "user", pad: "x".repeat(1000) })}\n`.repeat(600);
  const projectsDir = sessionsDir({
    "-home-agent-repos-a11y-witness/big.jsonl": `${answered("claude-sonnet-5")}\n${filler}${answered("claude-sonnet-5-5")}\n`,
  });
  try {
    const sessions = [{ name: "ceo", cwd: "/home/agent/repos/a11y-witness", sessionId: "big" }];
    assert.deepEqual(sessionModelDrift({ sessions, projectsDir, seatModels: rosterSeats({}) }), [], "the newest answer wins across the real file read");
  } finally { rmSync(projectsDir, { recursive: true, force: true }); }
});

test("#2783: liveClaudeSessions takes herdr's listing, drops codex, and answers null -- not [] -- when herdr cannot be asked", () => {
  const listing = JSON.stringify({ result: { agents: [
    { agent: "claude", name: "ceo", cwd: "/x", agent_session: { value: "u1" } },
    { agent: "codex", name: "reviewer-9", cwd: "/y", agent_session: { value: "u2" } },
    { agent: "claude", name: "no-session", cwd: "/z" },
  ] } });
  assert.deepEqual(liveClaudeSessions(() => listing), [{ name: "ceo", cwd: "/x", sessionId: "u1" }]);
  assert.equal(liveClaudeSessions(() => { throw new Error("herdr: not running"); }), null);
  assert.equal(liveClaudeSessions(() => "not json"), null);
  assert.equal(liveClaudeSessions(() => "{}"), null);
  assert.deepEqual(sessionModelDrift({ sessions: null }), [], "not asked reads as no findings, and the caller knows it was not asked");
});



test("#1863: UNREADABLE is its own verdict -- unknown is not the same as wrong", () => {
  const [finding] = permissionModeDrift(settings("{ this is not json"));
  assert.equal(finding.problem, "UNREADABLE");
  assert.match(finding.detail, /UNKNOWN rather than wrong/);
  assert.match(finding.detail, /at position \d+/,
    "the JSON parser's own complaint reaches the reader, not just the verdict that it failed. Matched on "
    + "`at position <n>`, which ONLY the parser produces -- my first attempt matched /JSON/ and passed "
    + "against the static words \"Fix the JSON first\", so the mutant that dropped the cause survived");
});

test("#1863: a machine with no user systemd is not told its permissions are wrong", () => {
  assert.deepEqual(hostUnitDrift({ systemctl: NO_SYSTEMD as never }), []);
});

/**
 * A shipped-directory stub whose `read` answers from the table, so no real unit file is involved.
 *
 * @param units the text of each unit, keyed by its file name
 */
const stubUnits = (units: Record<string, string>) => ({
  shippedDir: "/stub",
  readDir: (() => Object.keys(units)) as never,
  read: ((p: string) => units[basename(String(p))]) as never,
});

test("#2458: every shipped service puts the compile cache under a home's .cache", () => {
  const listed = [...readdirSync(SHIPPED_DIR).filter((f) => f.endsWith(".service.in") && !Object.hasOwn(OPTIONAL_UNITS, f) && !Object.hasOwn(HOST_OPTIONAL_UNITS, f)).map((f) => `a11ign-${f.slice(0, -".in".length)}`),
    ...readdirSync(PROJECT_UNITS_DIR).filter((f) => f.endsWith(".service"))].sort();
  const services = listed;
  assert.deepEqual(services, shippedUnits(SHIPPED_DIR, { declaredKeys: WITHOUT_MESSAGING }).filter((unit) => unit.endsWith(".service")));
  assert.notDeepEqual(services, [], "nothing ships, so the emptiness below would prove nothing");
  assert.deepEqual(compileCacheDrift({ declaredKeys: WITHOUT_MESSAGING }), []);
  for (const service of services) {
    assert.equal(declaredCompileCache(shippedText(service)),
      "%h/.cache/node-compile-cache", `${service} declares a different directory from the others`);
  }
});

test("#2458 NEGATIVE CONTROL: a unit that says nothing, or names /tmp, or resets the line, IS a finding", () => {
  const line = "Environment=NODE_COMPILE_CACHE=%h/.cache/node-compile-cache";
  const findings = compileCacheDrift(stubUnits({
    "a11ign-silent.service": "[Service]\nExecStart=/usr/bin/npm run x\n",
    "a11ign-tmp.service": "[Service]\nEnvironment=NODE_COMPILE_CACHE=/tmp/node-compile-cache\n",
    "a11ign-commented.service": `[Service]\n# ${line}\n`,
    "a11ign-reset.service": `[Service]\n${line}\nEnvironment=\n`,
    "a11ign-elsewhere.service": "[Service]\nEnvironment=NODE_COMPILE_CACHE=/var/cache/node\n",
    "a11ign-percent-h.service": `[Service]\n${line}\n`,
    "a11ign-absolute.service": "[Service]\nEnvironment=NODE_COMPILE_CACHE=/home/agent/.cache/node-compile-cache\n",
    "a11ign-quoted.service": `[Service]\nEnvironment=PATH=/bin "NODE_COMPILE_CACHE=%h/.cache/node-compile-cache"\n`,
    "a11ign-timer-only.timer": "[Timer]\nOnCalendar=daily\n",
  }));
  assert.deepEqual(findings.map((f) => f.unit).sort(), [
    "a11ign-commented.service", "a11ign-elsewhere.service", "a11ign-reset.service",
    "a11ign-silent.service", "a11ign-tmp.service"]);
  assert.match(findings.find((f) => f.unit === "a11ign-silent.service")?.detail ?? "", /declares no/);
  assert.match(findings.find((f) => f.unit === "a11ign-tmp.service")?.detail ?? "", /\/tmp\/node-compile-cache/);
});

test("#2458: the last declaration wins, as in systemd, and a cache in a different variable is not one", () => {
  assert.equal(declaredCompileCache("Environment=NODE_COMPILE_CACHE=/a\nEnvironment=NODE_COMPILE_CACHE=/b\n"), "/b");
  assert.equal(declaredCompileCache("Environment=GH_CONFIG_DIR=/x\n"), null);
});

/**
 * A real repository built in a temp directory: one commit ships two units and the next deletes one, plus a branch `main` has not merged that adds a third. It is built here because a history's depth is whoever cloned it, so only commits made here are a fixture. The unmerged branch sits on the same history as the retirement on purpose, so the precedence between "deleted" and "added on a ref" is exercised, and the unmerged unit must be absent from `main`'s tree or it is not an orphan.
 */
const repoWithARetirement = () => {
  const dir = tmpDir("host-units-retirement-");
  const git = (args: string[]) =>
    String(execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: sandboxGitEnv() }));
  const host = join(dir, "packages/agent-org/host");
  mkdirSync(host, { recursive: true });
  git(["init", "-q", "-b", "main"]);
  git(["config", "user.email", "fixture@example.invalid"]);
  git(["config", "user.name", "fixture"]);
  writeFileSync(join(host, "a11ign-gone.timer"), "[Timer]\nOnCalendar=daily\n");
  writeFileSync(join(host, "a11ign-stays.timer"), "[Timer]\nOnCalendar=daily\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "ship both units"]);
  rmSync(join(host, "a11ign-gone.timer"));
  git(["add", "-A"]);
  git(["commit", "-qm", "retire one of them"]);
  git(["switch", "-qc", "pending"]);
  writeFileSync(join(host, "a11ign-pending.timer"), "[Timer]\nOnCalendar=daily\n");
  git(["add", "-A"]);
  git(["commit", "-qm", "ship a unit on a branch"]);
  const pendingSha = git(["rev-parse", "HEAD"]).trim();
  git(["switch", "-q", "main"]);
  return { dir, git, pendingSha };
};

/**
 * A stub for `git log --diff-filter=D` that answers with a deleting commit: the answer for a unit the repository retired.
 */
const RETIRED_HERE = () => "cafe1234cafe1234cafe1234cafe1234cafe1234\n";
const NEVER_SHIPPED_HERE = () => "";

/**
 * The directory listings and the `git` stub that `orphanedUnits` reads. The `git` parameter is typed by the real signature, so a stub that reads its argument still typechecks.
 *
 * @param shipped the unit names the repository ships
 * @param installed the unit names installed on the host
 * @param git the stub for the history question, given the git arguments
 */
const dirs = (shipped: string[], installed: string[],
  git: (args: string[]) => string = NEVER_SHIPPED_HERE) => ({
  shippedDir: "/shipped",
  installedDir: "/installed",
  readDir: ((d: string) => (String(d) === "/shipped" ? shipped : installed)) as never,
  git,
});

testEach("#1951: a unit the repository RETIRED is ORPHANED, and the message says why it matters", [
  { name: "the unit", check: (f: Finding) => assert.equal(f.unit, "a11ign-fleet-gated-nightly.timer") },
  { name: "the problem", check: (f: Finding) => assert.equal(f.problem, "ORPHANED -- RETIRED HERE") },
  { name: "deleting the file is not enough", check: (f: Finding) => assert.match(f.detail, /does not\s+uninstall it/,
    "the reader must learn that deleting the file was not enough -- that is the whole misconception") },
  { name: "the consequence", check: (f: Finding) => assert.match(f.detail, /both are now firing/,
    "and the consequence, which is worse than an idle leftover: a replacement running beside it") },
  { name: "the remedy", check: (f: Finding) => assert.match(f.detail, /pnpm run host:install` removes it/,
    "and for a unit a commit deliberately deleted, the remedy IS the remedy") },
  { name: "the deletion is the intent", check: (f: Finding) => assert.notEqual(f.removesUnit, true, "this is the branch where deleting it is the intent") },
], (testCase) => {
  const [finding] = orphanedUnits(dirs(["a11ign-work-tick.timer"],
    ["a11ign-work-tick.timer", "a11ign-fleet-gated-nightly.timer"], RETIRED_HERE));
  testCase.check(finding);
});

testEach("#1993: a unit NO COMMIT HERE EVER SHIPPED is not a retirement, and must not be offered for deletion", [
  { name: "the problem", check: (f: Finding) => assert.equal(f.problem, "ORPHANED -- NEVER SHIPPED HERE") },
  { name: "the deletion is on the remedy line", check: (f: Finding) => assert.equal(f.removesUnit, true, "which is what puts the DELETION on the remedy line") },
  { name: "the wrong remedy", check: (f: Finding) => assert.match(f.detail, /DO NOT reach for `pnpm run host:install`/,
    "the one remedy this report has is the wrong one here, and saying so is the whole fix") },
  { name: "both exits", check: (f: Finding) => assert.match(f.detail, /ship it under packages\/agent-org\/host\/ or\s+confirm it is dead/,
    "a refusal nobody can follow is a refusal nobody acts on: both exits are named") },
], (testCase) => {
  const [finding] = orphanedUnits(dirs([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE));
  testCase.check(finding);
});

test("#1993: a history it CANNOT read is UNKNOWN, and falls to the careful branch rather than the tidy one", () => {
  const [finding] = orphanedUnits(dirs([], ["a11ign-board-report.timer"],
    (() => { throw new Error("fatal: not a git repository"); }) as never));
  assert.equal(finding.problem, "ORPHANED -- HISTORY UNREADABLE");
  assert.equal(finding.removesUnit, true);
  assert.match(finding.detail, /whether it was ever ours is UNKNOWN/,
    "NOT ASKED and ALL CLEAR must not read the same, which is this repository's most-repeated defect");
});

test("#1993: `retiredHere` reads a real deletion out of a real history, through the real argv", () => {
  const { dir, git } = repoWithARetirement();
  try {
    const deps = { shippedDir: join(dir, "packages/agent-org/host"), git };
    assert.equal(retiredHere("a11ign-gone.timer", deps), true,
      "a commit deleted it, so `--diff-filter=D` finds that commit -- and a stub could not have caught a "
      + "wrong flag or a path form git rejects, which is why this one runs the real thing");
    assert.equal(retiredHere("a11ign-stays.timer", deps), false,
      "POSITIVE CONTROL: a file still in the tree answers false, not true -- the filter is not matching "
      + "every commit that touched the path");
    assert.equal(retiredHere("a11ign-never-existed.timer", deps), false,
      "and a name no commit ever carried answers false, not null: the question was asked and answered, "
      + "which is a different thing from being unanswerable");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#1993: a SHALLOW clone cannot say `never`, and must not answer as though it could", () => {
  const shallow = (args: string[]) => (args[0] === "rev-parse" ? "true\n" : "");
  assert.equal(retiredHere("a11ign-gone.timer", { git: shallow }), null,
    "UNKNOWN, not `false` -- NOT ASKED and ANSWERED NO are the substitution this repository keeps "
    + "re-learning");
  const whole = (args: string[]) => (args[0] === "rev-parse" ? "false\n" : "");
  assert.equal(retiredHere("a11ign-gone.timer", { git: whole }), false,
    "POSITIVE CONTROL: on a complete history the same empty log IS evidence, or this branch would make "
    + "the answer `null` for everything and the RETIRED finding unreachable");
});

/**
 * A stub for a whole history with no deletion but an addition on some ref.
 *
 * @param sha the commit that adds the unit on the unmerged ref
 */
const SHIPPED_ON_A_REF = (sha = "d77e47a29d77e47a29d77e47a29d77e47a29d77e") => (args: string[]) => {
  if (args[0] === "rev-parse") return "false\n";
  return args.includes("--all") ? `${sha}\n` : "";
};

test("#2013: a unit added by a commit on an unmerged ref is SHIPPED, not a hand-installed mystery", () => {
  const [finding] = orphanedUnits(dirs([], ["a11ign-worktree-prune.service"], SHIPPED_ON_A_REF()));
  assert.equal(finding.problem, "ORPHANED -- SHIPPED ON AN UNMERGED REF d77e47a29d77",
    "the sha is IN the one-line problem: a reader with three findings needs to know which ref to go to "
    + "without reading three details");
  assert.doesNotMatch(finding.detail, /NO COMMIT ON ANY REF HERE EVER SHIPPED IT/);
  assert.doesNotMatch(finding.detail, /nobody here knows about/,
    "THE DONE-WHEN: the finding must stop telling the reader the remedy would delete something the "
    + "repository has never seen, when the repository has a commit that ships it");
  assert.match(finding.detail, /it is\s+about to be ours/);
  assert.match(finding.detail, /The remedy here is to MERGE/,
    "the remedy is INVERTED, not reworded -- merge the ref, rather than read a journal and decide "
    + "whether it is dead");
  assert.match(finding.detail, /git branch -a --contains d77e47a29d77/,
    "and names the command that turns a sha into the ref carrying it, or `merge that` has no object");
  assert.notEqual(finding.removesUnit, true,
    "`removesUnit` prints `this repository has no record of ever shipping it` on the REMEDY LINE, which "
    + "is the same overstatement one seam out -- sharing the flag would have moved it, not fixed it");
});

test("#2013: it still says DO NOT RUN THE REMEDY -- `host:install` would delete a unit mid-flight", () => {
  const report = driftReport(orphanedUnits(dirs([], ["a11ign-worktree-prune.service"], SHIPPED_ON_A_REF())));
  assert.match(report, /DO NOT RUN THE REMEDY YET/);
  assert.match(report, /a11ign-worktree-prune\.service would be DELETED, and commit d77e47a29d77 ships it/);
  assert.match(report, /Merge that ref first/);
  assert.doesNotMatch(report, /no record of ever\n\s+shipping it/,
    "the remedy line is where the careless reader ends up, so it is where the wrong claim did the "
    + "damage -- #1993 put it there deliberately and #2013 is why it needed a third paragraph");
  assert.ok(report.indexOf("DO NOT RUN") < report.indexOf("pnpm run host:install\n"),
    "ABOVE the command, as #1993's own is");
});

test("#2013: `addedOnSomeRef` reads a real unmerged branch out of a real history, through the real argv", () => {
  const { dir, git, pendingSha } = repoWithARetirement();
  try {
    const deps = { shippedDir: join(dir, "packages/agent-org/host"), git };
    assert.equal(addedOnSomeRef("a11ign-pending.timer", deps), pendingSha,
      "the unit is absent from main's tree and added by a commit only `pending` reaches -- so HEAD's own "
      + "log, which is what `retiredHere` asks, is the one history that CANNOT answer this");
    assert.equal(addedOnSomeRef("a11ign-never-existed.timer", deps), "",
      "POSITIVE CONTROL: a name no commit ever carried answers `` and not a sha, so `--all` is not "
      + "matching every commit in the repository");
    assert.equal(addedOnSomeRef("a11ign-stays.timer", deps), git(["rev-list", "--max-parents=0", "HEAD"]).trim(),
      "and a unit still in the tree names the commit that ADDED it, not the tip -- `--diff-filter=A` is "
      + "doing the work rather than the pathspec alone");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2013: DELETION DECIDES -- a retired unit was also ADDED once, and must not read as pending", () => {
  const { dir, git, pendingSha } = repoWithARetirement();
  try {
    const deps = { shippedDir: join(dir, "packages/agent-org/host"), git };
    assert.notEqual(addedOnSomeRef("a11ign-gone.timer", deps), "",
      "THE CONFOUND ITSELF, asserted rather than assumed: some commit DOES add the retired unit, so the "
      + "two questions really are both true here and the precedence really is being exercised");
    assert.deepEqual(orphanOrigin("a11ign-gone.timer", deps), { state: "retired" });
    assert.deepEqual(orphanOrigin("a11ign-pending.timer", deps), { state: "unmerged", sha: pendingSha });
    assert.deepEqual(orphanOrigin("a11ign-never-existed.timer", deps), { state: "never" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("#2013: a SHALLOW clone cannot say `no ref adds it` either, and `orphanOrigin` keeps the UNKNOWN", () => {
  const shallow = (args: string[]) => (args[0] === "rev-parse" ? "true\n" : "");
  assert.equal(addedOnSomeRef("a11ign-pending.timer", { git: shallow }), null);
  assert.deepEqual(orphanOrigin("a11ign-pending.timer", { git: shallow }), { state: "unreadable" },
    "and it surfaces as HISTORY UNREADABLE rather than NEVER SHIPPED -- NOT ASKED and ANSWERED NO are "
    + "the substitution this file exists to stop");
  const whole = (args: string[]) => (args[0] === "rev-parse" ? "false\n" : "");
  assert.deepEqual(orphanOrigin("a11ign-pending.timer", { git: whole }), { state: "never" },
    "POSITIVE CONTROL: on a complete history the same empty log IS evidence, or `never` would be "
    + "unreachable and the #1993 finding dead");
});

test("#2013 POSITIVE CONTROL: the two #1993 states are unchanged, and were not weakened to fit", () => {
  const [never] = orphanedUnits(dirs([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE));
  assert.equal(never.problem, "ORPHANED -- NEVER SHIPPED HERE");
  assert.equal(never.removesUnit, true);
  assert.equal(never.shippedOnRef, undefined);
  const [retired] = orphanedUnits(dirs([], ["a11ign-fleet-gated-nightly.timer"], RETIRED_HERE));
  assert.equal(retired.problem, "ORPHANED -- RETIRED HERE");
  assert.equal(retired.shippedOnRef, undefined);
  assert.notEqual(retired.removesUnit, true);
});

test("#1951: ONLY this org's units -- the host runs others and they are not ours to judge", () => {
  assert.deepEqual(orphanedUnits(dirs([], ["launchpadlib-cache-clean.timer", "systemd-tmpfiles.service"])), []);
  assert.deepEqual(orphanedUnits(dirs([], ["a11ign-gone.timer"])).map((o) => o.unit), ["a11ign-gone.timer"],
    "POSITIVE CONTROL: an a11ign unit in the same position IS reported, so the filter is not just silent");
});

test("#1951: non-unit files in the install directory are not orphans", () => {
  assert.deepEqual(orphanedUnits(dirs([], ["a11ign-notes.md", "a11ign-backup.timer.bak"])), [],
    "only .service and .timer are units; a stray file is not something to disable");
});

test("#1951 POSITIVE CONTROL: a host matching the repository has no orphans", () => {
  const units = ["a11ign-work-tick.service", "a11ign-work-tick.timer"];
  assert.deepEqual(orphanedUnits(dirs(units, units)), [],
    "this check must be capable of finding nothing, or every run is noise");
});

test("#1951: a missing install directory is not a pile of orphans", () => {
  assert.deepEqual(orphanedUnits({
    shippedDir: "/shipped", installedDir: "/nope",
    readDir: ((d: string) => { if (String(d) === "/nope") throw new Error("ENOENT"); return ["a11ign-x.timer"]; }) as never,
  }), [], "nothing installed means nothing orphaned -- the missing-unit half already reports the absence");
});

test("#1951: the installer REMOVES an orphan, disabling the timer before deleting the file", () => {
  const calls: string[][] = [];
  const removed: string[] = [];
  hostUnitsInstall({
    shippedDir: "/shipped",
    installedDir: "/installed",
    readDir: ((d: string) => (String(d) === "/shipped"
      ? ["a11ign-work-tick.timer"]
      : ["a11ign-work-tick.timer", "a11ign-fleet-gated-nightly.timer", "a11ign-old.service"])) as never,
    systemctl: ((a: string[]) => { calls.push(a); return ""; }) as never,
    git: RETIRED_HERE,
    read: (() => "[Unit]\n") as never,
    write: (() => undefined) as never,
    mkdir: (() => undefined) as never,
    rm: ((path: string) => { removed.push(String(path)); }) as never,
    out: () => undefined,
  });

  assert.deepEqual(removed,
    ["/installed/a11ign-fleet-gated-nightly.timer", "/installed/a11ign-old.service"],
    "both orphans are deleted, and the still-shipped unit is NOT");
  assert.deepEqual(calls.filter((c) => c[0] === "disable"),
    [["disable", "--now", "a11ign-fleet-gated-nightly.timer"]],
    "the orphaned TIMER is disabled --now; the orphaned .service has no timer to disable");

  const reloadAt = calls.findIndex((c) => c[0] === "daemon-reload");
  const disableAt = calls.findIndex((c) => c[0] === "disable");
  assert.ok(disableAt >= 0 && disableAt < reloadAt,
    "removal happens BEFORE daemon-reload, so systemd never re-reads a unit on its way out");
  assert.deepEqual(calls.filter((c) => c[0] === "enable"),
    [["enable", "--now", "a11ign-work-tick.timer"]],
    "and the shipped timer is still enabled afterwards -- removal must not skip the install");
});

test("#1974: every shipped unit that spawns `gh` declares which account -- over the units on disk", () => {
  const spending = unitsSpendingGh({ declaredKeys: WITHOUT_MESSAGING });
  assert.ok(spending.length >= 3,
    `the population must not be empty or this check passes vacuously; found ${JSON.stringify(spending)}`);
  assert.deepEqual(spending.map((u) => u.unit).sort(),
    ["a11ign-board-report.service", "a11ign-confidence-post.service", "a11ign-corpus-release-nightly.service", "a11ign-kernel-reboot.service", "a11ign-manager-spend-post.service", "a11ign-tmp-prune.service", "a11ign-trace-ingest.service", "a11ign-trace-publish-serve.service", "a11ign-trace-publish.service", "a11ign-trace-weekly.service", "a11ign-work-tick.service",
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
  { name: "the entry point", check: (f: Finding) => assert.match(f.detail, /work-tick\.ts/, "it names the entry point, not just the unit") },
  { name: "the line to add", check: (f: Finding) => assert.match(f.detail, /Environment=GH_CONFIG_DIR=/,
    "and the line to add -- a refusal nobody can follow is a refusal nobody acts on") },
], (testCase) => {
  const unit = "[Service]\nExecStart=/usr/bin/node packages/agent-org/src/work-tick.ts\n";
  const [finding] = identityDrift({
    shippedDir: "/shipped",
    readDir: (() => ["a11ign-spends.service"]) as never,
    read: ((p: string) => (String(p).startsWith("/shipped") ? unit : "execFileSync(\"gh\", [])")) as never,
  });
  testCase.check(finding);
});

test("#1974 NEGATIVE CONTROL: the SAME unit with the declaration line is not a finding", () => {
  const unit = "[Service]\nExecStart=/usr/bin/node packages/agent-org/src/work-tick.ts\n";
  assert.deepEqual(identityDrift({
    shippedDir: "/shipped",
    readDir: (() => ["a11ign-spends.service"]) as never,
    read: ((p: string) => (String(p).startsWith("/shipped")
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
    scripts: { "work:tick": "node packages/agent-org/src/work-gate.ts | node packages/agent-org/src/wake.ts" },
    exists: (() => true) as never,
  });
  assert.deepEqual(entries,
    ["/repo/packages/agent-org/src/work-gate.ts", "/repo/packages/agent-org/src/wake.ts"],
    "and BOTH sides of the pipeline -- `work:tick` is two programs and either of them can spend the pool");
  assert.deepEqual(entriesFromCommand("/usr/bin/npm run nope",
    { repoRoot: "/repo", scripts: {}, exists: (() => true) as never }), [],
  "an unknown script resolves to nothing rather than to a guess");
});

test("#2892: `pnpm run <script>` is followed exactly as `npm run` is, so a unit that moved is not scored opaque", () => {
  const deps = { repoRoot: "/repo", scripts: { "lab:watch": "node packages/lab/scripts/lab-watch.ts" },
    exists: (() => true) as never };
  assert.deepEqual(entriesFromCommand("%h/.local/bin/pnpm run lab:watch -- --post", deps),
    ["/repo/packages/lab/scripts/lab-watch.ts"]);
  assert.deepEqual(opaqueCommands("[Service]\nExecStart=%h/.local/bin/pnpm run lab:watch -- --post\n", deps), [],
    "a followable pnpm command is not opaque");
  assert.deepEqual(opaqueCommands("[Service]\nExecStart=%h/.local/bin/yarn run lab:watch\n", deps),
    ["%h/.local/bin/yarn run lab:watch"],
    "NEGATIVE CONTROL: a package manager the parser does not know stays opaque, so the answer above is pnpm's alone");
});

test("#1974: the `npm run` edge inside CODE is followed -- an import walk alone reports this unit clean", () => {
  const nightly = join(PROJECT_ROOT, "scripts/release-nightly.ts");
  const hit = ghSpawnReachedFrom(nightly);
  assert.ok(hit, "the nightly reaches a `gh` spawn");
  assert.match(String(hit), /release\.ts$/,
    "through the script it SPAWNS, which no import of its own names");
  assert.equal(ghSpawnReachedFrom(join(TOOL_ROOT, "src/worktree-owner.ts")), null,
    "POSITIVE CONTROL: a unit entry point that does NOT touch `gh` is not charged for one");
});

const staleWithIdentity = () => unitState("a11ign-work-tick.service", {
  exists: (() => true) as never,
  read: ((p: string) => (String(p).startsWith(SHIPPED_DIR)
    ? "[Service]\nEnvironment=HOME=/home/agent\n"
    : "[Service]\nEnvironment=HOME=/home/agent\nEnvironment=GH_CONFIG_DIR=/home/agent/workers/gh\n")) as never,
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
    read: ((p: string) => (String(p).startsWith(SHIPPED_DIR)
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
    + "ExecStart=/usr/bin/node packages/agent-org/src/work-tick.ts\n"), [],
  "POSITIVE CONTROL: `npm` and `node` are exactly the two this repository CAN follow into a file, so "
  + "charging them here would put the warning on every unit and therefore on none");
});

test("#1993: a unit whose ExecStart is an unshipped script must still DECLARE its account", () => {
  const opaque = "[Service]\nExecStart=/home/agent/.local/bin/board-report-dispatch.sh\n";
  const stub = (unit: string) => ({
    shippedDir: "/shipped",
    readDir: (() => ["a11ign-opaque.service"]) as never,
    read: ((p: string) => (String(p).startsWith("/shipped") ? unit : "")) as never,
  });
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
  const report = driftReport(orphanedUnits(dirs([], ["a11ign-board-report.timer"], NEVER_SHIPPED_HERE)));
  assert.match(report, /DO NOT RUN THE REMEDY YET/);
  assert.match(report, /a11ign-board-report\.timer would be DELETED/,
    "and names WHICH unit -- a reader with three findings has to know which one is the live wire");
  assert.ok(report.indexOf("DO NOT RUN") < report.indexOf("pnpm run host:install\n"),
    "ABOVE the command, not below it -- a warning under the thing it warns about is read afterwards");
});

test("#1993 POSITIVE CONTROL: a RETIRED orphan still gets the plain one-line remedy", () => {
  const report = driftReport(orphanedUnits(dirs([], ["a11ign-fleet-gated-nightly.timer"], RETIRED_HERE)));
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

/**
 * The `ExecStart=` lines of a unit text. The prune unit runs one pass over each checkout, each named by the host declaration: `tool` is the working directory of the first, and the argument of the last names the project.
 *
 * @param text the text of the unit
 */
const execLines = (text: string) => text.split("\n").filter((line) => /^ExecStart=/.test(line));

/** The tool's checkout without its trailing slash, since the host declaration refuses one and `TOOL_ROOT` carries one. */
const TOOL_DIR = TOOL_ROOT.replace(/\/+$/, "");

test("#1067: installed with a `tool`, the prune makes one pass over the tool's checkout AND one over the project's, both named by the host declaration", () => {
  const installed = shippedUnitText("a11ign-worktree-prune.service", { host: hostWith({ tool: TOOL_DIR }) }) ?? "";
  assert.ok(hasLine(installed, `WorkingDirectory=${TOOL_DIR}`), "POSITIVE CONTROL: the tool form is what this test renders");
  assert.deepEqual(execLines(installed), [
    "ExecStart=-/usr/bin/timeout --kill-after=30 600 %h/.local/bin/node src/prune-worktrees.ts --apply",
    `ExecStart=%h/.local/bin/node src/prune-worktrees.ts --apply ${PROJECT_ROOT}`,
  ], "two passes, the tool's first, and the project's last and unwrapped");
});

test("#1067: one pass failing does not stop the other: the tool's is bounded and `-`-prefixed, the project's is the last line, and the start phase outlives the bound", () => {
  for (const text of [shippedText("a11ign-worktree-prune.service"), shippedUnitText("a11ign-worktree-prune.service", { host: hostWith({ tool: TOOL_DIR }) }) ?? ""]) {
    const [first, last] = execLines(text);
    assert.ok(first && last, `POSITIVE CONTROL: two passes are found: ${execLines(text).join(" | ")}`);
    assert.match(first, /^ExecStart=-/, "the tool's pass is `-`-prefixed, so a failure there does not fail the start phase before the project's line runs");
    assert.doesNotMatch(last, /^ExecStart=-/, "the project's pass is not `-`-prefixed: it is the last line, so its failure is the unit's failure, as it was before");
    const bound = Number(/\/timeout --kill-after=\d+ (\d+) /.exec(first)?.[1]);
    const startTimeout = Number(/^TimeoutStartSec=(\d+)$/m.exec(text)?.[1]);
    assert.ok(bound > 0, "the tool's pass is bounded by timeout(1), so a hung `git` there ends the pass and not the unit");
    assert.ok(startTimeout > bound, `TimeoutStartSec (${startTimeout}) must outlive the tool's bound (${bound}), or systemd kills the unit before the project's line runs`);
  }
});

test("#1067: `--force` is in neither pass, in either form", () => {
  for (const text of [shippedText("a11ign-worktree-prune.service"), shippedUnitText("a11ign-worktree-prune.service", { host: hostWith({ tool: TOOL_DIR }) }) ?? ""]) {
    assert.ok(execLines(text).length > 0, "POSITIVE CONTROL: the ExecStart lines are found, so the check below is over something");
    for (const line of execLines(text)) assert.doesNotMatch(line, /--force\b/, `the prune never passes --force: ${line}`);
  }
});

test("#2782: the prune's API spend is ONE claim read per removable tree, declared under the workers' account, and READ rather than assumed", () => {
  const entry = join(TOOL_ROOT, "src/prune-worktrees.ts");
  assert.equal(ghSpawnReachedFrom(join(TOOL_ROOT, "src/worktree-owner.ts")), null,
    "control: the import walk answers null for a closure that is clean, so the answer below is a reading");
  assert.match(String(ghSpawnReachedFrom(entry)), /(?:worktree-removal|ticket-port\/open-pull-heads)\.ts$/,
    "the spend is in the files the prune asks the code host in, so it is a single, nameable read rather than a scatter of `gh` calls");
  const spending = unitsSpendingGh().find((u) => u.unit === "a11ign-worktree-prune.service");
  assert.ok(spending, "the unit is charged for an identity, so it cannot quietly spend the person's pool");
  assert.equal(spending.declared, true, "and it declares which account");
  const service = shippedText("a11ign-worktree-prune.service");
  const accountOf = (text: string) => /^Environment=GH_CONFIG_DIR=(\S+)$/m.exec(text)?.[1];
  assert.ok(accountOf(service), "control: the line is found in the prune unit at all, so the comparison below is not undefined === undefined");
  assert.equal(accountOf(service), accountOf(shippedText("a11ign-work-tick.service")));
});

test("#2000: the prune timer is a CALENDAR timer, so `Persistent=` is not inert", () => {
  const timer = shippedText("a11ign-worktree-prune.timer");
  assert.match(timer, /^OnCalendar=\*-\*-\* \*:07:00$/m,
    "hourly: ~15 trees a day accumulate, one per claim, and a full pass measured 88s over 143 of them -- "
    + "and a tree cannot become removable for the 10 minutes ACTIVITY_WINDOW_MS makes it wait anyway, so "
    + "anything finer buys nothing. :07 rather than :00 for #965's reason -- the top of the hour is where "
    + "every other clock fires");
  assert.doesNotMatch(timer, /^OnBootSec=/m,
    "and NOT a boot-relative delay. The first version paired OnBootSec=15min with a comment promising the "
    + "box would settle first; measured on this host (up 9 days), a monotonic boot delay is long expired, "
    + "so the timer fired the instant `enable --now` ran. A settling claim that cannot hold is worse than "
    + "no claim");
  assert.match(timer, /^Persistent=true$/m,
    "and the catch-up the comment claims, which only a calendar timer can actually perform");
});

test("#2000: no shipped timer pairs `Persistent=` with monotonic-only triggers", () => {
  const timers = shippedUnits().filter((u) => u.endsWith(".timer"));
  assert.ok(timers.length >= 5,
    `the population must not be empty or this passes vacuously; found ${JSON.stringify(timers)}`);
  const offenders = timers
    .map((unit) => ({ unit, text: shippedText(unit) }))
    .filter(({ text }) => /^Persistent=/m.test(text) && !/^OnCalendar=/m.test(text))
    .map(({ unit }) => unit);
  assert.deepEqual(offenders, [],
    "`Persistent=` has effect only on a timer configured with `OnCalendar=` (systemd.timer(5)). On a "
    + "monotonic-only timer the line is inert, and it is worse than absent: it states a catch-up the unit "
    + "does not perform, which is exactly what a reader checking whether a missed window is covered will "
    + "believe. Either give the timer an OnCalendar= expression or drop the line");
  const monotonicWithPersistent = "[Timer]\nOnBootSec=2min\nOnUnitActiveSec=2min\nPersistent=true\n";
  assert.equal(/^Persistent=/m.test(monotonicWithPersistent)
    && !/^OnCalendar=/m.test(monotonicWithPersistent), true,
    "NEGATIVE CONTROL: the predicate flags the exact shape a11ign-work-tick.timer carried before #2000");
  const calendarWithPersistent = "[Timer]\nOnCalendar=*-*-* 03:00:00\nPersistent=true\n";
  assert.equal(/^Persistent=/m.test(calendarWithPersistent)
    && !/^OnCalendar=/m.test(calendarWithPersistent), false,
    "and does NOT flag a calendar timer, or every nightly in this directory would be a finding");
});

test("#2000: which shipped timers run their service at `host:install`, and which do not", () => {
  const timers = shippedUnits(SHIPPED_DIR, { declaredKeys: WITHOUT_MESSAGING }).filter((u) => u.endsWith(".timer"));
  const requiring = timers
    .filter((unit) => /^Requires=/m.test(shippedText(unit))).sort();
  assert.deepEqual(requiring, [
    "a11ign-corpus-release-nightly.timer",
    "a11ign-shadow-window.timer",
    "a11ign-tmp-prune.timer",
    "a11ign-trace-ingest.timer",
    "a11ign-trace-publish.timer",
    "a11ign-work-tick.timer",
    "a11ign-worktree-prune.timer",
  ], "`Requires=` in a timer's [Unit] is an ordinary start dependency, so `enable --now` on the timer "
    + "starts the service too -- once, at install time, whether or not the timer was already running. "
    + "Adding another entry here means that service now runs during `host:install`: say so in the unit, "
    + "and check it is a run you want unattended at an operator's keystroke");
  assert.deepEqual(timers.filter((u) => !requiring.includes(u)), [
    "a11ign-board-report.timer",
    "a11ign-compile-cache-prune.timer",
    "a11ign-confidence-post.timer",
    "a11ign-kernel-reboot.timer",
    "a11ign-manager-spend-post.timer",
    "a11ign-trace-weekly.timer",
  ], "THE CONTROL, and a measured one rather than a fixture: at the 2026-09-22 21:03Z `host:install` the "
    + "four above each started their service in that second and board-report did not, though the same run "
    + "reinstalled it. It activates its service by name alone, ON PURPOSE: it dispatches a board edition, "
    + "and a firing at every `host:install` would publish one at an operator's keystroke rather than on the clock. "
    + "The weekly report's timer is the second member: its service comments on the record issue. The kernel reboot's is the third: its service reboots the host. The confidence reading's is the fourth: its service posts the day's reading");
  const calls: string[][] = [];
  hostUnitsInstall({
    installedDir: "/installed",
    systemctl: ((args: string[]) => { calls.push(args); return ""; }) as never,
    write: (() => undefined) as never,
    mkdir: (() => undefined) as never,
    out: () => undefined,
  });
  const enabled = calls.filter((c) => c[0] === "enable").map((c) => c[2]);
  for (const unit of requiring) {
    assert.ok(enabled.includes(unit),
      `${unit} declares Requires= but the installer never starts it, so the partition above means nothing`);
  }
});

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
  const inPlugin = readdirSync(PLUGIN_HOST_DIR).filter((name) => name.endsWith(".sh")).sort();
  assert.deepEqual(inPlugin, [...PLUGIN_HOST_SCRIPTS].sort(), "the plugin's directory holds exactly the scripts the tool records for it");
  assert.deepEqual(readdirSync(SHIPPED_DIR).filter((name) => name.endsWith(".sh")), [], "and `host/` holds no script: the units stay there, their programs are the plugin's");
  assert.deepEqual(shippedHostScripts(), [...PLUGIN_HOST_SCRIPTS].sort(), "`shippedHostScripts` reads both directories");
  assert.deepEqual(shippedHostScripts("/stand-in", { read: (() => ["x.sh", "y.in"]) as never }), ["x.sh"], "a directory a test stands in for the tool's is read alone: the plugin's is not added to it");
  const starts: Record<string, string> = { "board-report-dispatch.sh": "board-report.service.in", "manager-spend-post.sh": "manager-spend-post.service.in", "trace-weekly-post.sh": "trace-weekly.service.in" };
  assert.deepEqual(Object.keys(starts).sort(), [...PLUGIN_HOST_SCRIPTS].sort(), "POSITIVE CONTROL: every script has the unit that starts it named here");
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
  const deps = { repoRoot: "/repo", scripts: {} };
  const code = "\"import('./packages/control/src/fleet-watch.ts')\"";
  assert.deepEqual(programCandidates("%h/.local/bin/node ./packages/control/src/fleet-watch.ts", deps),
    ["/repo/packages/control/src/fleet-watch.ts"],
    "POSITIVE CONTROL: the same file named as a script IS a candidate, so the empty results below are not an empty reader");
  for (const flag of ["-e", "--eval", "-p", "--print"]) {
    assert.deepEqual(programCandidates(`%h/.local/bin/node ${flag} ${code}`, deps), [],
      `\`${flag}\` hands node CODE: the eval string is not a program and must not be resolved against the WorkingDirectory`);
  }
  assert.deepEqual(programCandidates(`%h/.local/bin/node --eval=${code}`, deps), [], "the `=` form is inline code as well");
  assert.deepEqual(programCandidates("%h/.local/bin/node --import tsx ./packages/control/src/fleet-watch.ts", deps),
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

test("#1998: a leftover copy at ~/.local/bin is a finding, and says which way it differs", () => {
  const scripts = (hostText: string | null) => ({
    shippedDir: "/shipped",
    scriptDir: "/home/agent/.local/bin",
    readDir: (() => ["board-report-dispatch.sh", "a11ign-x.service"]) as never,
    exists: ((p: string) => hostText !== null || !String(p).startsWith("/home/agent")) as never,
    read: ((p: string) => (String(p).startsWith("/shipped") ? "shipped\n" : hostText)) as never,
  });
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
    read: ((p: string) => (String(p).startsWith("/shipped") ? "a\n" : "b\n")) as never,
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
    read: ((p: string) => (String(p).startsWith("/shipped") ? "a\n" : "b\n")) as never,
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

/**
 * An installed-directory stub whose `read` answers from the table by file name, and throws for a name it does not hold.
 *
 * @param units the text of each installed unit, keyed by its file name
 */
const installedStub = (units: Record<string, string>) => ({
  installedDir: "/installed",
  readDir: (() => Object.keys(units)) as never,
  read: ((path: string) => {
    const hit = units[String(path).split("/").pop() as string];
    if (hit === undefined) throw new Error(`ENOENT: ${path}`);
    return hit;
  }) as never,
});
const UNIT_WITH = (program: string) =>
  `[Service]\nWorkingDirectory=/repo\nExecStart=/usr/bin/bash ${program}\n`;

test("#2174 POSITIVE CONTROL: a unit naming a program that is not there is REPORTED", () => {
  const found = missingUnitPrograms({
    ...installedStub({ "a11ign-board-report.service": UNIT_WITH("host/gone.sh") }),
    exists: () => false,
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].unit, "a11ign-board-report.service");
  assert.equal(found[0].problem, "PROGRAM MISSING");
  assert.equal(found[0].missingProgram, "/repo/host/gone.sh",
    "resolved against the unit's OWN WorkingDirectory, which is the whole point");
  assert.match(found[0].detail, /WorkingDirectory=\/repo/,
    "the finding names the directory it resolved against, so a reader can check the right tree");
});

test("#2174: a unit whose program IS there is not reported -- the matched pair", () => {
  assert.deepEqual(missingUnitPrograms({
    ...installedStub({ "a11ign-board-report.service": UNIT_WITH("host/there.sh") }),
    exists: () => true,
  }), []);
});

test("#2174: it is a SEPARATE finding from STALE, and the shared remedy says it cannot fix it", () => {
  const [finding] = missingUnitPrograms({
    ...installedStub({ "a11ign-work-tick.service": UNIT_WITH("src/work-tick.ts") }),
    exists: () => false,
  });
  const report = driftReport([finding]);
  assert.match(report, /NOT fixed by the remedy below either/,
    "a reader who runs host:install on this and sees no change must have been told why beforehand");
  assert.match(report, /re-installing an already-correct unit will not create it/);
  assert.match(report, /\/repo\/src\/work-tick\.ts/, "and it names the file that is missing");
});

/**
 * A host whose identity files are in sync, built by the real installer over temp directories, so the fixture is what `host:install` produces. Nothing is written to the fixture's shipped directory, since the leads list is rendered from `host.json`. The reviewer's door and skill are installed into the fixture too, so `hostUnitDrift` never reads the real host's.
 *
 * @param where the temp directories and files the identity files are installed into
 * @param where.shippedDir the directory of the shipped units
 * @param where.scriptDir the directory the `gh` wrapper is installed into
 * @param where.workersDir the directory of the workers' identity files
 * @param where.leadsDir the directory the leads list is written into
 * @param where.gitConfigPath the git config file the credential helper is written into
 * @returns the deps `hostIdentityDrift` takes
 */
const identityHost = (where: { shippedDir: string, scriptDir: string, workersDir: string,
  leadsDir: string, gitConfigPath: string }) => {
  mkdirSync(where.scriptDir, { recursive: true });
  hostIdentityInstall({ ...where, out: () => {} });
  const reviewerBin = join(dirname(where.scriptDir), "reviewer-bin");
  reviewerDoorInstall({ reviewerBin, out: () => {} });
  const skillDir = join(dirname(where.scriptDir), "row-review-skill");
  rowReviewSkillInstall({ skillDir, out: () => {} });
  writeFileSync(where.gitConfigPath, `[credential "https://github.com"]\n\thelper = \n`
    + `\thelper = !${where.scriptDir}/gh auth git-credential\n`);
  return { ...where, reviewerBin, skillDir };
};

const UNIT_BODY = (workingDir: string) => "[Unit]\nDescription=board report\n[Service]\n"
  + `WorkingDirectory=${workingDir}\nExecStart=/usr/bin/bash host/dispatch.sh\n`
  + "Environment=GH_CONFIG_DIR=/home/agent/workers/gh\n";
const trustingEvery = (paths: string[]) => paths.map((path) => `[projects."${path}"]\ntrust_level = "trusted"\n`).join("\n");

/**
 * A host with a real shipped directory and a real installed one, because `hostUnitDrift` discovers the shipped set with the real `readdirSync`: a stub reads as an empty set and the pair under test never forms. The settings, identity files, `pnpm`, `gh` and `codex` are all pinned to a satisfied host, so the drift under test is exactly the one a caller writes.
 *
 * @param installedSuffix the text appended to the installed copy of the unit
 * @returns the deps bag, and the installed unit's path so a test can rewrite it
 */
const hostWithOneUnit = (installedSuffix: string) => {
  const root = tmpDir("host-units-2184-");
  const dirs = Object.fromEntries(["shipped", "installed", "bin", "repo", "workers", "leads"]
    .map((name) => [name, join(root, name)]));
  for (const dir of Object.values(dirs)) mkdirSync(dir, { recursive: true });
  const settingsPath = join(root, "settings.json");
  writeFileSync(settingsPath, SATISFIED_SETTINGS);
  const unit = "a11ign-board-report.service";
  writeFileSync(join(dirs.shipped, unit), UNIT_BODY(dirs.repo));
  writeFileSync(join(dirs.installed, unit), UNIT_BODY(dirs.repo) + installedSuffix);
  const identity = identityHost({ shippedDir: dirs.shipped, scriptDir: dirs.bin, workersDir: dirs.workers,
    leadsDir: dirs.leads, gitConfigPath: join(root, "gitconfig") });
  writeFileSync(join(dirs.bin, "pnpm"), "");
  writeFileSync(join(dirs.repo, "package.json"), JSON.stringify({ packageManager: "pnpm@10.0.0" }));
  const readGhHosts = (() => { throw Object.assign(new Error("no hosts.yml"), { code: "ENOENT" }); }) as never;
  const readCodexConfig = () => trustingEvery(Object.values(homeHostConfig().clones ?? {}));
  const codexDrift = { run: matchedCodex };
  return { ...identity, installedDir: dirs.installed, readGhHosts, readCodexConfig, codexDrift,
    settingsPath, systemctl: SYSTEMD_OK, program: join(dirs.repo, "host/dispatch.sh"),
    pnpm: { path: dirs.bin, repoRoot: dirs.repo, version: () => "10.0.0\n" } };
};

/**
 * `codex` as a host whose CLI and daemon are one build answers it: the same version, the same feature defaults.
 *
 * @param _program the program being run, which this stub ignores
 * @param args the arguments; `features` asks for the feature defaults
 */
const matchedCodex = (_program: string, args: string[]) => args[0] === "features"
  ? "shell_tool                               stable             true\n"
  : JSON.stringify({ status: "running", cliVersion: "0.162.0", appServerVersion: "0.162.0", managedCodexPath: "/daemon/codex" });

test("#2184 INTEGRATED CONTROL: a STALE unit whose program is missing gets BOTH findings, and the "
  + "second does not claim the unit matches the repository", () => {
  const host = hostWithOneUnit("# installed by hand, never merged\n");
  const drift = hostUnitDrift(host);
  assert.deepEqual(drift.map((d) => d.problem), ["STALE", "PROGRAM MISSING"],
    "two findings, because there are two faults -- neither one is folded into the other");
  const [missing] = drift.filter((d) => d.missingProgram);
  assert.equal(missing.installedCopy, "stale",
    "the comparison is MEASURED and carried, rather than assumed by the sentence that prints it");
  assert.equal(missing.missingProgram, host.program);
  assert.doesNotMatch(missing.detail, /matches the repository/,
    "it does not match the repository -- `unitDrift` says so in the finding directly above this one");
  assert.doesNotMatch(missing.detail, /THE SHARED REMEDY DOES NOT FIX THIS/,
    "and the remedy it cannot promise is the one this stale unit most likely needs");
  assert.match(missing.detail, /MAY be fixed by\s+the shared remedy/,
    "re-installing REPLACES this text, and the repository's copy can name a program that is there");
  const report = driftReport(drift);
  assert.doesNotMatch(report, /NOT fixed by the remedy below either/,
    "`uncovered` must not warn a reader off `host:install` on the one shape where it may work");
  assert.match(report, /Remedy for all of them: pnpm run host:install/,
    "and the remedy is still offered, which is what the paragraph above would have withdrawn");
});

test("#2896: a host with no `pnpm` on its PATH gets the finding through `hostUnitDrift`, and the matched host does not", () => {
  const host = hostWithOneUnit("");
  assert.equal(hostUnitDrift(host).some((d) => d.unit === "pnpm"), false, "the matched fixture has pnpm at the declared version: no finding");
  const missing = hostUnitDrift({ ...host, pnpm: { ...host.pnpm, path: join(host.pnpm.repoRoot, "nowhere") } }).filter((d) => d.unit === "pnpm");
  assert.deepEqual(missing.map((d) => d.problem), ["NOT ON THE PATH"], "the same host with the PATH moved is the one change that produces it");
  assert.match(driftReport(missing), /pnpm is NOT fixed by the remedy below -- it is a program the host must have/,
    "and the report says `host:install` does not fix it, as it says for the dotfile it also cannot write");
});

test("#2184 THE MATCHED PAIR: the same unit CURRENT keeps both the claim and the remedy warning", () => {
  const drift = hostUnitDrift(hostWithOneUnit(""));
  assert.deepEqual(drift.map((d) => d.problem), ["PROGRAM MISSING"],
    "no STALE now: the unit is byte-identical to the one this repository ships");
  assert.equal(drift[0].installedCopy, "current");
  assert.match(drift[0].detail, /the unit is installed and matches the repository/);
  assert.match(drift[0].detail, /THE SHARED REMEDY DOES NOT FIX THIS/);
  assert.match(driftReport(drift), /NOT fixed by the remedy below either/,
    "#2174's whole point, unchanged: on a CURRENT unit the remedy looks like it should work and does "
    + "nothing, so the reader has to be told beforehand");
});

test("#2184: an installed unit this repository does not ship gets NEITHER sentence", () => {
  const [finding] = missingUnitPrograms({
    shippedDir: "/shipped",
    ...installedStub({ "a11ign-hand-placed.service": UNIT_WITH("host/gone.sh") }),
    read: ((path: string) => {
      if (String(path).startsWith("/shipped")) throw new Error(`ENOENT: ${path}`);
      return UNIT_WITH("host/gone.sh");
    }) as never,
    exists: () => false,
  });
  assert.equal(finding.installedCopy, "unshipped");
  assert.doesNotMatch(finding.detail, /matches the repository/);
  assert.doesNotMatch(finding.detail, /MAY be fixed by the shared remedy/,
    "the remedy DELETES an a11ign-* unit the repository does not ship; it does not repair this path");
  assert.match(finding.detail, /does not ship\s+this unit at all/);
  assert.doesNotMatch(driftReport([finding]), /NOT fixed by the remedy below either/,
    "and `orphanedUnits` owns what to do about it");
});

test("#2174: a unit with NO WorkingDirectory is SKIPPED, never guessed at", () => {
  assert.deepEqual(missingUnitPrograms({
    ...installedStub({ "a11ign-x.service": "[Service]\nExecStart=/usr/bin/bash host/gone.sh\n" }),
    exists: () => false,
  }), []);
});

test("#2174: only this repository's units are examined", () => {
  assert.deepEqual(missingUnitPrograms({
    ...installedStub({ "someone-elses.service": UNIT_WITH("host/gone.sh") }),
    exists: () => false,
  }), [], "the host runs others; those are not ours to have an opinion about");
});

test("#2174: an unreadable installed directory reports nothing rather than inventing findings", () => {
  assert.deepEqual(missingUnitPrograms({
    installedDir: "/nope",
    readDir: (() => { throw new Error("ENOENT"); }) as never,
    read: (() => "") as never,
    exists: () => false,
  }), [], "a reader that never got to look must not report a clean host OR a drifting one");
});

test("#2174: workingDirectoryOf follows systemd's own last-wins rule, and an empty value RESETS", () => {
  assert.equal(workingDirectoryOf("WorkingDirectory=/a\n"), "/a");
  assert.equal(workingDirectoryOf("WorkingDirectory=/a\nWorkingDirectory=/b\n"), "/b",
    "systemd takes the last of a repeated directive; a first-match read would check against a "
    + "directory the service manager has already discarded");
  assert.equal(workingDirectoryOf("WorkingDirectory=/a\nWorkingDirectory=\n"), null,
    "an empty assignment resets it to the default, which is a unit that declares no base directory");
  assert.equal(workingDirectoryOf("[Service]\nExecStart=/usr/bin/true\n"), null);
  assert.equal(workingDirectoryOf(""), null);
  assert.equal(workingDirectoryOf(null as unknown as string), null);
});

test("#2174: the split preserves entriesFromCommand's behaviour and exposes what it filtered away", () => {
  const deps = { repoRoot: "/repo", scripts: {} };
  assert.deepEqual(programCandidates("/usr/bin/bash host/gone.sh", deps), ["/repo/host/gone.sh"],
    "the candidate is resolved whether or not it exists");
  assert.deepEqual(entriesFromCommand("/usr/bin/bash host/gone.sh", { ...deps, exists: () => false }), [],
    "while entriesFromCommand still answers its own question -- files that are really there");
  assert.deepEqual(entriesFromCommand("/usr/bin/bash host/gone.sh", { ...deps, exists: () => true }),
    ["/repo/host/gone.sh"], "and is unchanged when they are");
  assert.deepEqual(programCandidates("/usr/bin/npm run snap",
    { repoRoot: "/repo", scripts: { snap: "node packages/lab/scripts/snap.mjs" } }),
  ["/repo/packages/lab/scripts/snap.mjs"]);
  assert.deepEqual(programCandidates("/usr/bin/bash -c 'something opaque'", deps), [],
    "an opaque command yields no candidate and is correctly not charged as missing");
});

test("#2174: hostUnitDrift asks the new question too, and stays silent where it always did", () => {
  assert.deepEqual(hostUnitDrift({ systemctl: NO_SYSTEMD }), [],
    "no user systemd manager is still NOT CHECKED -- the gate that keeps this whole file honest");
});

test("#2174: no shipped unit is falsely charged, and every one of them is charged when it should be", () => {
  const units = Object.fromEntries(shippedUnits().map((u) =>
    [u, shippedText(u)]));
  const stub = {
    installedDir: "/installed",
    readDir: (() => Object.keys(units)) as never,
    read: ((path: string) => units[String(path).split("/").pop() as string]) as never,
  };
  assert.deepEqual(missingUnitPrograms({ ...stub, exists: () => true }), [],
    "with every program present, the real shipped set is clean -- if this fails, something resolves an "
    + "option or a flag as a path");
  const charged = missingUnitPrograms({ ...stub, exists: () => false });
  assert.ok(charged.length > 0,
    "the real shipped units DO name programs, so a reader that finds none is broken rather than lucky");
  for (const finding of charged) {
    assert.ok(!finding.missingProgram?.split("/").pop()?.startsWith("-"),
      `an option was resolved as a path: ${finding.missingProgram}`);
  }
});

test("#2174: a unit that is listed but cannot be READ yields no finding and does not throw", () => {
  const found = missingUnitPrograms({
    installedDir: "/installed",
    readDir: (() => ["a11ign-vanished.service"]) as never,
    read: (() => { throw new Error("ENOENT: it went away between the listing and the read"); }) as never,
    exists: () => false,
  });
  assert.deepEqual(found, [],
    "an unreadable unit is `unitDrift`'s finding -- guessing at what it starts would report a second "
    + "fault for one cause");
});

/** The wrapper as it installs, rendered once into a temp directory so that it can be run. */
const WRAPPER = (() => {
  const rendered = join(tmpDirForFile("gh-wrapper-render-"), "gh");
  writeFileSync(rendered, renderWrapper(wrapperInputsOf(homeHostConfig())) as string, { mode: 0o755 });
  return rendered;
})();
/** The exit status the stub `gh-real` returns, which nothing else here returns, so it can only have come from the stub. */
const STUB_EXIT = 7;
const EXECUTABLE = 0o111;
const PERMISSION_BITS = 0o777;
const RWX_R_X_R_X = 0o755;
/** The leads list as it installs, rendered from the host declaration's `gh.leadsWorkspaces`. */
const LEADS_LIST_TEXT = leadsListText();

/**
 * The ids on a list file's own lines: not comments, not blanks.
 *
 * @param text the text of the list file
 */
const listedIds = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));

/**
 * A stub `gh-real` that prints the config it was started with and leaves a marker, so a reached stub proves the wrapper ran it. A wrapper that exits before the stub prints nothing, which is why a reached stub is the positive control. The list is the rendered one, so the file under review decides the answer.
 *
 * @param options which parts of the fixture to create
 * @param options.workers whether the workers' config is written
 * @param options.leads whether the leads config is written
 * @param options.list whether the leads list file is written
 */
const wrapperHost = ({ workers = true, leads = true, list = true } = {}) => {
  const root = tmpDir("gh-wrapper-2332-");
  const workersDir = join(root, "workers");
  const leadsDir = join(root, "leads");
  const marker = join(root, "reached");
  const stub = join(root, "gh-real");
  writeFileSync(stub, `#!/bin/sh\necho "reached $*" > "${marker}"\necho "CONFIG=<\${GH_CONFIG_DIR-UNSET}>"\nexit ${STUB_EXIT}\n`,
    { mode: 0o755 });
  for (const [present, dir] of [[workers, workersDir], [leads, leadsDir]] as const) {
    mkdirSync(dir, { recursive: true });
    if (!present) continue;
    mkdirSync(join(dir, "gh"));
    writeFileSync(join(dir, "gh", "hosts.yml"), "github.com: {}\n");
  }
  if (list) writeFileSync(join(leadsDir, "workspaces.txt"), LEADS_LIST_TEXT);
  const run = (env: Record<string, string>, ...args: string[]) => {
    const result = spawnSync("sh", [WRAPPER, ...args], { encoding: "utf8", env: {
      PATH: process.env.PATH ?? "", A11Y_GH_REAL: stub, A11Y_WORKERS_DIR: workersDir,
      A11Y_LEADS_DIR: leadsDir, ...env } });
    return { status: result.status, stdout: result.stdout, stderr: result.stderr, reached: existsSync(marker),
      reachedWith: existsSync(marker) ? readFileSync(marker, "utf8").trim() : null };
  };
  return { root, workersDir, leadsDir, run };
};
type WrapperRun = ReturnType<ReturnType<typeof wrapperHost>["run"]>;

test("#2332: an agent workspace that is NOT on the leads list gets the workers account", () => {
  const { root, workersDir, run } = wrapperHost();
  try {
    for (const id of ["w3", "w9", "wD", "w-unknown"]) {
      const result = run({ HERDR_WORKSPACE_ID: id }, "api", "user");
      assert.match(result.stdout, new RegExp(`CONFIG=<${workersDir}/gh>`), `${id} must be routed to the workers account`);
      assert.equal(result.reachedWith, "reached api -i user", "the stub PROVES it ran, with the caller's arguments");
      assert.equal(result.status, STUB_EXIT, "and gh-real's own exit status is the wrapper's");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: the three decision-holders get the LEADS account -- an explicit config, never the person's default", () => {
  const { root, leadsDir, run } = wrapperHost();
  try {
    for (const id of ["w6", "w2", "w5"]) {
      const result = run({ HERDR_WORKSPACE_ID: id });
      assert.match(result.stdout, new RegExp(`CONFIG=<${leadsDir}/gh>`), `${id} is on the leads list, so it acts as a11ign-ai-leads`);
      assert.doesNotMatch(result.stdout, /CONFIG=<UNSET>/,
        "UNSET is what the human account looks like from here, and no agent workspace may be it");
      assert.ok(result.reached, "POSITIVE CONTROL: the stub ran, so the config it printed is the one it was started with");
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: an explicit GH_CONFIG_DIR is passed through UNCHANGED, whatever the workspace is", () => {
  const { root, run } = wrapperHost();
  try {
    for (const id of ["w9", "w6"]) {
      const result = run({ HERDR_WORKSPACE_ID: id, GH_CONFIG_DIR: "/somewhere/else" });
      assert.match(result.stdout, /CONFIG=<\/somewhere\/else>/, `${id}: a unit or a spawn that DECLARES its account wins`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#3642: a shell with NO workspace id and NO GH_CONFIG_DIR is refused, never left alone as the human (it was, until #3642)", () => {
  const { root, run } = wrapperHost();
  try {
    const result = run({});
    assert.equal(result.reached, false, "gh-real never ran, so nothing acted as the human");
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout, /CONFIG=<UNSET>/, "UNSET is the human account from here");
    assert.match(result.stderr, /no workspace id and no GH_CONFIG_DIR/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

testEach("#2332: an agent workspace whose account is MISSING refuses and never reaches gh-real", [
  { name: "a non-zero exit", check: (r: WrapperRun) => assert.notEqual(r.status, 0) },
  { name: "the refusal", check: (r: WrapperRun) => assert.match(r.stderr, /must not act as the human account/) },
  { name: "not the human's login", check: (r: WrapperRun) => assert.equal(r.reached, false, "the whole point: it does NOT fall through to the human's login") },
  { name: "no output", check: (r: WrapperRun) => assert.equal(r.stdout, "") },
], (testCase) => {
  const noWorkers = wrapperHost({ workers: false });
  try {
    testCase.check(noWorkers.run({ HERDR_WORKSPACE_ID: "w9" }, "api", "user"));
  } finally { rmSync(noWorkers.root, { recursive: true, force: true }); }
});

test("#2332: a lead whose account is MISSING refuses by name, and each missing account stops only the workspaces that route to it", () => {
  const noWorkers = wrapperHost({ workers: false });
  const noLeads = wrapperHost({ leads: false });
  try {
    const lead = noLeads.run({ HERDR_WORKSPACE_ID: "w6" }, "api", "user");
    assert.notEqual(lead.status, 0);
    assert.match(lead.stderr, new RegExp(`${noLeads.leadsDir}/gh/hosts\\.yml`), "and names the file that is missing");
    assert.equal(lead.reached, false);
    assert.ok(noWorkers.run({ HERDR_WORKSPACE_ID: "w6" }).reached, "a lead does not need the workers config");
    assert.ok(noLeads.run({ HERDR_WORKSPACE_ID: "w9" }).reached, "a worker does not need the leads config");
  } finally {
    rmSync(noWorkers.root, { recursive: true, force: true });
    rmSync(noLeads.root, { recursive: true, force: true });
  }
});

test("#2332: the list is matched by WHOLE LINE, and a missing list fails toward the workers account", () => {
  const { root, run } = wrapperHost();
  try {
    for (const id of ["w66", "w", "6"]) {
      assert.match(run({ HERDR_WORKSPACE_ID: id }).stdout, /CONFIG=<.*\/workers\/gh>/, `${id} is NOT w6`);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
  const noList = wrapperHost({ list: false });
  try {
    assert.match(noList.run({ HERDR_WORKSPACE_ID: "w6" }).stdout, /CONFIG=<.*\/workers\/gh>/,
      "no list file means NO lead, so even w6 gets the workers account -- and never the person's");
  } finally { rmSync(noList.root, { recursive: true, force: true }); }
});

test("#2332: the leads list renders EXACTLY the declared decision-holders, each with its role, and no exception", () => {
  const text = LEADS_LIST_TEXT;
  assert.deepEqual(listedIds(text), ["w6", "w2", "w5"], "every declared workspace, in the order declared, and no other");
  for (const [id, role] of [["w6", "ceo"], ["w2", "product-manager"], ["w5", "orchestrator"]]) {
    assert.match(text, new RegExp(`^# ${id} ${role}\\n${id}$`, "m"), `${id} carries its role on the line above it`);
  }
  assert.doesNotMatch(text, /TEMPORARY/i,
    "there is no exception any more (#2333): nothing on this list is waiting to be removed");
  assert.ok(!existsSync(join(SHIPPED_DIR, "gh-human-account-workspaces.txt")), "and the human list is gone from the tree");
});

const identityDeps = () => {
  const root = tmpDir("host-identity-2332-");
  const where = { shippedDir: join(root, "shipped"), scriptDir: join(root, "bin"),
    workersDir: join(root, "workers"), leadsDir: join(root, "leads"), gitConfigPath: join(root, "gitconfig") };
  mkdirSync(where.shippedDir);
  return { root, where, ...where, host: identityHost(where) };
};

test("#2332: an in-sync host reads clean, and the installer wrote a runnable, executable wrapper", () => {
  const { root, where } = identityDeps();
  try {
    assert.deepEqual(hostIdentityDrift(where), [], "the control every DIVERGED case below is a one-change mutation of");
    assert.equal(statSync(join(where.scriptDir, "gh")).mode & EXECUTABLE, EXECUTABLE, "gh is executable");
    assert.equal(readFileSync(join(where.workersDir, "README.md"), "utf8"), WORKERS_README);
    assert.doesNotMatch(WORKERS_README, /everything else uses the default \(human\) config/,
      "the sentence #1950 made false must not survive in the file host:install writes");
    assert.doesNotMatch(WORKERS_README, /Only a shell with no workspace id is a person/,
      "#3665: the wrapper refuses a call with no workspace id and no GH_CONFIG_DIR (#3642), it does not use the default config");
    assert.match(WORKERS_README, /neither a workspace id nor GH_CONFIG_DIR is REFUSED/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: `host:check` reports DIVERGED for ~/.local/bin/gh when its bytes differ, and NOT INSTALLED when absent", () => {
  const { root, where } = identityDeps();
  try {
    writeFileSync(join(where.scriptDir, "gh"), "#!/bin/sh\nexec /usr/bin/gh \"$@\"\n");
    const [finding, ...rest] = hostIdentityDrift(where);
    assert.deepEqual(rest, [], "exactly one file drifted, so exactly one finding");
    assert.equal(finding.unit, join(where.scriptDir, "gh"));
    assert.equal(finding.problem, "DIVERGED");
    assert.notEqual(finding.manualFix, true, "host:install DOES fix a copied file, so the remedy line is honest for it");
    rmSync(join(where.scriptDir, "gh"));
    assert.deepEqual(hostIdentityDrift(where).map((d) => d.problem), ["NOT INSTALLED"]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: the leads list and the README each report DIVERGED too, and host:install repairs all three", () => {
  const { root, where } = identityDeps();
  try {
    writeFileSync(join(where.leadsDir, "workspaces.txt"), "w6\nw2\nw5\nw9\n");
    writeFileSync(join(where.workersDir, "README.md"), "everything else uses the default (human) config\n");
    writeFileSync(join(where.scriptDir, "gh"), "stale\n");
    assert.deepEqual(hostIdentityDrift(where).map((d) => `${d.unit.split("/").pop()}:${d.problem}`),
      ["gh:DIVERGED", "workspaces.txt:DIVERGED", "README.md:DIVERGED"]);
    hostIdentityInstall({ ...where, out: () => {} });
    assert.deepEqual(hostIdentityDrift(where), [], "the shared remedy clears every file finding it names");
    const [gh, kept, ...left] = readdirSync(where.scriptDir).sort();
    assert.deepEqual([gh, kept?.startsWith("gh.bak-"), left], ["gh", true, []], "the atomic write left no temp file behind, and the copy it replaced is the only other file (A11-354)");
    assert.equal(readFileSync(join(where.scriptDir, kept), "utf8"), "stale\n", "and it holds the stale text");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: an unreadable shipped copy is a finding and an install REFUSES, never writing an empty gh", () => {
  const { root, where } = identityDeps();
  try {
    const fake = createFakeCodeHost().wrapper as NonNullable<ReturnType<typeof createFakeCodeHost>["wrapper"]>;
    const unreadable = { ...fake, file: (inputs: Parameters<typeof fake.file>[0]) => ({ ...fake.file(inputs), expected: null }) };
    const unreadableWhere = { ...where, wrapper: unreadable };
    assert.ok(hostIdentityDrift(unreadableWhere).some((d) => d.problem === "SHIPPED COPY UNREADABLE"));
    const before = readFileSync(join(where.scriptDir, "gh"), "utf8");
    assert.throws(() => hostIdentityInstall({ ...unreadableWhere, out: () => {} }), /shipped copy could not be read/);
    assert.equal(readFileSync(join(where.scriptDir, "gh"), "utf8"), before,
      "the installed wrapper is untouched: an empty gh on every agent's PATH is worse than a stale one");
    assert.equal(ownedIdentityFiles(unreadableWhere).find((f) => f.label === "gh")?.expected, null);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const helperFile = (lines: string[]) => `[credential "https://github.com"]\n${lines.map((line) => `\thelper = ${line}\n`).join("")}`;

test("#2332: `host:check` reports DIVERGED for the global gitconfig when the github.com helper is not the wrapper", () => {
  const { root, where } = identityDeps();
  const wrapper = `!${where.scriptDir}/gh auth git-credential`;
  const check = (lines: string[] | null) => {
    if (lines !== null) writeFileSync(where.gitConfigPath, helperFile(lines));
    else rmSync(where.gitConfigPath, { force: true });
    return hostIdentityDrift(where).filter((d) => d.unit === where.gitConfigPath);
  };
  try {
    assert.deepEqual(check(["", wrapper]), [], "CONTROL: an empty reset then the wrapper is the correct shape");
    assert.deepEqual(check([wrapper]), [], "and the wrapper alone is too");
    for (const [name, lines] of Object.entries({
      "the REAL binary (the measured defect)": ["", "!/usr/bin/gh auth git-credential"],
      "the wrapper's own name with no reset, after another helper": ["!/usr/bin/gh auth git-credential", wrapper],
      "the wrapper followed by a second helper": ["", wrapper, "cache"],
      "a reset that FORGETS the wrapper": [wrapper, ""],
      "no helper at all": [],
    })) {
      const [finding, ...rest] = check(lines);
      assert.deepEqual(rest, [], name);
      assert.equal(finding?.problem, "DIVERGED", name);
      assert.equal(finding?.manualFix, true, `${name}: host:install writes no line of a person's dotfile`);
    }
    assert.equal(check(null)[0]?.problem, "DIVERGED", "a missing global gitconfig has no helper, so it is not the wrapper");
    assert.equal(hostIdentityDrift({ ...where, gitConfig: () => null })
      .find((d) => d.unit === where.gitConfigPath)?.problem, "UNREADABLE", "unknown is not wrong, and not fine");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: the report says a diverged global gitconfig is NOT fixed by the remedy printed under it", () => {
  const { root, where } = identityDeps();
  try {
    writeFileSync(where.gitConfigPath, helperFile(["", "!/usr/bin/gh auth git-credential"]));
    const report = driftReport(hostIdentityDrift(where));
    assert.match(report, /!! .*gitconfig is NOT fixed by the remedy below/);
    assert.match(report, /Remedy for all of them: pnpm run host:install/);
    writeFileSync(join(where.scriptDir, "gh"), "stale\n");
    assert.doesNotMatch(driftReport(hostIdentityDrift(where).filter((d) => d.unit.endsWith("/gh"))),
      /NOT fixed by the remedy below/, "CONTROL: a copied file's finding does not carry the warning");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("#2332: `host:check` is WIRED to the identity check, and a machine with no user systemd is told nothing", () => {
  const host = hostWithOneUnit("");
  writeFileSync(join(host.scriptDir, "gh"), "stale\n");
  assert.ok(hostUnitDrift(host).some((d) => d.unit === join(host.scriptDir, "gh") && d.problem === "DIVERGED"));
  assert.deepEqual(hostUnitDrift({ ...host, systemctl: NO_SYSTEMD }), [],
    "a laptop has no ~/.local/bin/gh of ours and is not an agent host");
});

test("#2332: a person's global user.name/user.email is a NOTE -- reported, never counted, never a failure", () => {
  const { root, where } = identityDeps();
  const config = (text: string) => { writeFileSync(where.gitConfigPath, text); return hostIdentityNotes(where); };
  try {
    const [note, ...rest] = config("[user]\n\tname = Dan Beck\n\temail = 46429371+DanBeckDev@users.noreply.github.com\n");
    assert.deepEqual(rest, []);
    assert.equal(note.problem, "GLOBAL GIT IDENTITY IS A PERSON'S");
    assert.match(note.detail, /user\.name = Dan Beck, user\.email = 46429371\+DanBeckDev@/);
    assert.deepEqual(config(""), [], "CONTROL: nothing set, nothing to report");
    assert.deepEqual(config("[user]\n\tname = github-actions[bot]\n\temail = a11ign-ai-workers@example.org\n"), [],
      "a machine's identity is not a person's");
    const report = driftReport([], hostIdentityNotes({ ...where, gitConfig: () => ["Dan Beck"] }));
    assert.match(report, /^host units: every shipped unit is installed/, "notes never turn a clean host into problems");
    assert.match(report, /notes \(not failures\):/);
    assert.doesNotMatch(report, /problem\(s\)/);
    assert.doesNotMatch(driftReport([], []), /notes/, "and with none there is no heading");
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const ZSHENV_HOME = "/home/agent";
const zshenvNotes = (zshenv: string | null) => compileCacheNotes({ home: ZSHENV_HOME, zshenvPath: `${ZSHENV_HOME}/.zshenv`,
  read: ((path: string) => {
    if (zshenv === null) throw new Error(`ENOENT: ${path}`);
    return zshenv;
  }) as never });

testEach("#2552: a .zshenv that does not export NODE_COMPILE_CACHE under $HOME/.cache is ONE note, never a failure", [
  { name: "no such line", zshenv: "export PATH=/usr/local/bin:$PATH\n", count: 1 },
  { name: "pointing at /tmp", zshenv: "export NODE_COMPILE_CACHE=/tmp/node-compile-cache\n", count: 1 },
  { name: "a comment is not an export", zshenv: "# export NODE_COMPILE_CACHE=\"$HOME/.cache/x\"\n", count: 1 },
  { name: "a missing file is the regression itself", zshenv: null, count: 1 },
  { name: "CONTROL: the recommended spelling reads clean", zshenv: 'export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"\n\nexport X=1\n', count: 0 },
  { name: "braced HOME", zshenv: "export NODE_COMPILE_CACHE=${NODE_COMPILE_CACHE:-${HOME}/.cache/nc}\n", count: 0 },
  { name: "the literal home", zshenv: "export NODE_COMPILE_CACHE=${NODE_COMPILE_CACHE:-/home/agent/.cache/nc}\n", count: 0 },
  { name: "HEY-320: the recommended line with a comment after it", zshenv: 'export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}" # HEY-320\n', count: 0 },
  { name: "HEY-320: a plain export replaces a run's own cache", zshenv: 'export NODE_COMPILE_CACHE="$HOME/.cache/node-compile-cache"\n', count: 1 },
  { name: "HEY-320: a default outside the home's .cache", zshenv: "export NODE_COMPILE_CACHE=${NODE_COMPILE_CACHE:-/tmp/nc}\n", count: 1 },
  { name: "the LAST export is the one in force", zshenv: 'export NODE_COMPILE_CACHE="$HOME/.cache/nc"\nexport NODE_COMPILE_CACHE=/tmp/x\n', count: 1 },
], (c) => assert.equal(zshenvNotes(c.zshenv).length, c.count, c.name));

test("HEY-320: a plain export under $HOME/.cache has a note of its own, which gives the line that keeps a run's cache", () => {
  const [note] = zshenvNotes('export NODE_COMPILE_CACHE="$HOME/.cache/node-compile-cache"\n');
  assert.equal(note.problem, "INTERACTIVE SHELLS REPLACE A RUN'S OWN COMPILE CACHE");
  assert.ok(note.detail.includes('export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"'), note.detail);
});

test("#2552: the one note for a missing export names its file and problem, and never turns a clean host into problems", () => {
  const [note] = zshenvNotes(null);
  assert.equal(note.problem, "INTERACTIVE SHELLS GET NO COMPILE CACHE UNDER THE HOME");
  assert.equal(note.unit, `${ZSHENV_HOME}/.zshenv`);
  const report = driftReport([], [note]);
  assert.match(report, /^host units: every shipped unit is installed/, "a note never turns a clean host into problems");
  assert.doesNotMatch(report, /problem\(s\)/);
  assert.equal(compileCacheNotes({ home: "", read: (() => "export NODE_COMPILE_CACHE=/.cache/x\n") as never }).length, 1,
    "an unset HOME cannot make `/.cache` count as under the home");
});

test("#2332: END TO END -- `host:install` then `host:check --json` on a temp HOME: files match, notes are NOT findings", () => {
  const home = tmpDir("host-e2e-2332-");
  try {
    const bin = join(home, "stub-bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "systemctl"), '#!/bin/sh\ncase "$*" in *is-enabled*) echo enabled;; *is-active*) echo active;; *) echo LANG=C;; esac\n',
      { mode: 0o755 });
    writeFileSync(join(home, ".gitconfig"), helperFile(["", `!${home}/.local/bin/gh auth git-credential`])
      + "[user]\n\tname = Dan Beck\n");
    writeFileSync(join(home, ".zshenv"), 'export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-$HOME/.cache/node-compile-cache}"\n');
    const declared = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8"));
    const hostFile = join(home, "host.json");
    writeFileSync(hostFile, JSON.stringify({ ...declared, home, binDir: join(home, ".local/bin"),
      projects: [{ id: declared.primary, checkout: PROJECT_ROOT }],
      gh: { ...declared.gh, workers: join(home, "workers"), leads: join(home, "leads") } }));
    writeFileSync(join(bin, "zsh"), '#!/bin/sh\n[ "$1" = -c ] && exec /bin/sh -c "$2"\nexit 2\n', { mode: 0o755 });
    writeFileSync(join(bin, "claude"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const herdrCalls = join(bin, "herdr-calls");
    writeFileSync(join(bin, "herdr"), `#!/bin/sh\necho "$*" >> "${herdrCalls}"\nexit 1\n`, { mode: 0o755 });
    const env = { PATH: `${home}/.opencode/bin:${bin}:${process.env.PATH}`, HOME: home, ATOMAUT_HOST: hostFile, ATOMAUT_UNDER_TEST: "1" };
    const entry = join(TOOL_ROOT, "src/host-units.ts");
    const run = (...args: string[]) => {
      const done = spawnSync(process.execPath, [entry, ...args], { encoding: "utf8", env });
      assert.notEqual(done.stdout, "", `host-units.ts ${args.join(" ")} wrote nothing; stderr: ${done.stderr}`);
      return done;
    };
    const identityFindings = (out: string) => JSON.parse(out).findings
      .filter((f: { unit: string }) => f.unit.startsWith(home) && /\/(gh|workspaces\.txt|README\.md|\.gitconfig)$/.test(f.unit));
    const before = run("--json").stdout;
    assert.ok(identityFindings(before).length >= 3, "before the install: gh, the leads list and the README are all absent");
    const shadowNote = (out: string) => JSON.parse(out).notes.some((n: { problem: string }) => /SEAT WRAPPER/.test(n.problem));
    assert.ok(shadowNote(before), "the control: with no wrapper installed, a pane's shell is told it resolves `claude` elsewhere");
    const skillDir = join(home, ".codex", "skills", "row-review");
    const skillFindings = (out: string) => JSON.parse(out).findings.filter((f: { problem: string }) => /^row-review skill/.test(f.problem)).map((f: { problem: string }) => f.problem);
    assert.deepEqual(skillFindings(before), ["row-review skill NOT INSTALLED"], "before the install: `host:check --json` reports the skill missing");
    run();
    assert.equal(existsSync(skillDir), false, "and neither `--json` nor a plain `host:check` placed it");
    const install = run("--install");
    assert.match(install.stdout, /installed .*\/\.local\/bin\/gh/);
    for (const name of ROW_REVIEW_SKILL_FILES) {
      assert.equal(readFileSync(join(skillDir, name), "utf8"), readFileSync(join(ROW_REVIEW_SKILL_SOURCE, name), "utf8"), `\`host:install\` placed ${name} of the skill, byte for byte`);
    }
    const after = JSON.parse(run("--json").stdout);
    assert.deepEqual(identityFindings(JSON.stringify(after)), [], "after the install every identity file matches");
    assert.deepEqual(skillFindings(JSON.stringify(after)), [], "and `host:check --json` reads the skill as current");
    assert.equal(shadowNote(JSON.stringify(after)), false, "after the install the pane's shell resolves `claude` to the wrapper, so there is no note");
    const detailOf = (out: string) => JSON.parse(out).notes.find((n: { problem: string }) => /SEAT WRAPPER/.test(n.problem))?.detail ?? "";
    const goodZsh = readFileSync(join(bin, "zsh"), "utf8");
    writeFileSync(join(bin, "zsh"), "#!/bin/sh\nexit 127\n", { mode: 0o755 });
    assert.match(detailOf(run("--json").stdout), /could not be asked what `claude` resolves to/);
    writeFileSync(join(bin, "zsh"), goodZsh, { mode: 0o755 });
    assert.match(detailOf(before), /resolves `claude` to .*\/stub-bin\/claude/, "and the control read a real `claude` elsewhere, not a failure to ask");
    const ofTheInstall = <N extends { unit: string }>(notes: N[]) => notes.filter((n) => n.unit !== "persistent seats" && n.unit !== "kernel");
    assert.match(readFileSync(herdrCalls, "utf8"), /workspace list/, "`host:check` asked the stand-in `herdr`, not the machine's");
    assert.equal(ofTheInstall(after.notes).length, 1, "the person's user.name is carried as a note, and the correct .zshenv adds none");
    rmSync(join(home, ".zshenv"));
    const without = JSON.parse(run("--json").stdout);
    assert.deepEqual(ofTheInstall<{ unit: string, problem: string }>(without.notes).map((n: { problem: string }) => n.problem).sort(),
      ["GLOBAL GIT IDENTITY IS A PERSON'S", "INTERACTIVE SHELLS GET NO COMPILE CACHE UNDER THE HOME"],
      "WIRING: `host:check --json` carries the compile-cache note when the account's .zshenv is gone");
    assert.ok(without.findings.every((f: { unit: string }) => !f.unit.endsWith(".zshenv")), "and never as a finding");
    assert.ok(after.findings.every((f: { problem: string }) => !/GLOBAL GIT IDENTITY/.test(f.problem)),
      "and NEVER as a finding, because the gate wakes a session on findings");
    assert.equal(statSync(join(home, ".local/bin/gh")).mode & PERMISSION_BITS, RWX_R_X_R_X);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

/**
 * A one-unit shipped directory and the deps `identityDrift` takes for it.
 *
 * @param body the text of the one shipped unit
 * @param extra fields merged over the deps, such as `humanAllowed`
 */
const oneUnit = (body: string, extra: Record<string, unknown> = {}) => ({
  shippedDir: "/shipped",
  readDir: (() => ["a11ign-x.service"]) as never,
  read: ((p: string) => (String(p).startsWith("/shipped") ? body : "execFileSync(\"gh\", [])")) as never,
  ...extra,
});

test("#2332: nothing shipped declares the person's account", () => {
  const declared = shippedUnits().filter((f) => f.endsWith(".service"))
    .map((f) => [f, /^Environment=GH_CONFIG_DIR=(.*)$/m.exec(shippedText(f))?.[1] ?? null]);
  assert.ok(declared.filter(([, dir]) => dir !== null).length >= 5, `too few units declare an account: ${JSON.stringify(declared)}`);
  assert.deepEqual(declared.filter(([, dir]) => dir !== null && /\.config\/gh/.test(String(dir))), [],
    "no shipped unit declares the person's config");
  assert.deepEqual(HUMAN_ACCOUNT_ALLOWED, {}, "and nothing is exempted: an entry needs `ceo`'s ruling");
});

test("#2332 NEGATIVE CONTROL: a unit that declares the person's config IS a finding, however it spells the home", () => {
  for (const dir of ["/home/agent/.config/gh", "/home/agent/.config/gh/", "%h/.config/gh", "$HOME/.config/gh",
    "~/.config/gh", ""]) {
    const [finding, ...rest] = identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\nEnvironment=GH_CONFIG_DIR=${dir}\n`));
    assert.deepEqual(rest, [], `${JSON.stringify(dir)}: one finding`);
    assert.equal(finding?.problem, "DECLARES THE HUMAN ACCOUNT", `${JSON.stringify(dir)} is the person`);
    assert.equal(finding?.unit, "a11ign-x.service");
    assert.match(finding.detail, /HUMAN_ACCOUNT_ALLOWED/, "and says how a ruled exception is recorded");
  }
  for (const dir of ["/home/agent/workers/gh", "/home/agent/leads/gh"]) {
    assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\nEnvironment=GH_CONFIG_DIR=${dir}\n`)), [],
      `CONTROL: ${dir} is an org account`);
  }
  assert.deepEqual(identityDrift(oneUnit("[Service]\nExecStart=/usr/bin/true\nEnvironment=GH_CONFIG_DIR=/home/agent/.config/gh-bot\n")), []);
});

test("#2332: the LAST declaration wins, as in systemd, and a named allow-entry is honoured", () => {
  const human = "Environment=GH_CONFIG_DIR=/home/agent/.config/gh\n";
  const leads = "Environment=GH_CONFIG_DIR=/home/agent/leads/gh\n";
  assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${human}${leads}`)), [],
    "the person's line overridden by a later org one is the org account");
  assert.equal(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${leads}${human}`)).length, 1,
    "and the reverse order IS the person, whatever the first line said");
  assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${human}`,
    { humanAllowed: { "a11ign-x.service": "ceo ruled it, #0000" } })), [], "a named entry exempts exactly that unit");
  assert.equal(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${human}`,
    { humanAllowed: { "a11ign-y.service": "another unit's ruling" } })).length, 1, "and no other");
});

test("#2332 (review): systemd's OTHER `Environment=` spellings declare the person's account too, and are refused", () => {
  const human = "/home/agent/.config/gh";
  for (const line of [`Environment="GH_CONFIG_DIR=${human}"`, `Environment=PATH=/usr/bin GH_CONFIG_DIR=${human}`,
    `Environment=GH_CONFIG_DIR="${human}"`, `Environment='GH_CONFIG_DIR=${human}'`,
    `Environment="PATH=/a b" "GH_CONFIG_DIR=${human}" X=1`, `Environment=PATH=/usr/bin \\\n  GH_CONFIG_DIR=${human}`,
    `Environment = GH_CONFIG_DIR=${human}`, `   Environment=GH_CONFIG_DIR=${human}`]) {
    const [finding, ...rest] = identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${line}\n`));
    assert.deepEqual(rest, [], `${JSON.stringify(line)}: one finding`);
    assert.equal(finding?.problem, "DECLARES THE HUMAN ACCOUNT", `${JSON.stringify(line)} is the person`);
    assert.match(finding.detail, new RegExp(`GH_CONFIG_DIR=${human.replaceAll("/", "\\/")}`), "and names the value it read");
  }
});

test("#2332 (review): those spellings are also DECLARATIONS -- a gh-reaching unit using one is not 'undeclared'", () => {
  for (const line of ['Environment="GH_CONFIG_DIR=/home/agent/leads/gh"', "Environment=PATH=/usr/bin GH_CONFIG_DIR=/home/agent/workers/gh"]) {
    assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\n${line}\n`)), [],
      `${line}: an org account, declared`);
    const [unit] = unitsSpendingGh(oneUnit(`[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\n${line}\n`));
    assert.equal(unit?.declared, true, `${line} counts as a declaration`);
  }
  for (const line of ["Environment=NOT_GH_CONFIG_DIR=/home/agent/.config/gh", "# Environment=GH_CONFIG_DIR=/home/agent/.config/gh",
    "Environment=PATH=/home/agent/.config/gh", 'Environment="X=GH_CONFIG_DIR=/home/agent/.config/gh"',
    "Environment=GH_CONFIG_DIR=/home/agent/.config/gh\nEnvironment="]) {
    assert.deepEqual(identityDrift(oneUnit(`[Service]\nExecStart=/usr/bin/true\n${line}\n`))
      .filter((f) => f.problem === "DECLARES THE HUMAN ACCOUNT"), [], `${JSON.stringify(line)} declares no human account`);
  }
  const [none] = unitsSpendingGh(oneUnit("[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\nEnvironment=GH_CONFIG_DIR=/home/agent/.config/gh\nEnvironment=\n"));
  assert.equal(none?.declared, false, "an empty `Environment=` resets the list, so the earlier line is no declaration");
});

test("#2332: `host:check` REFUSES an undeclared gh unit and a human-declaring one -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  assert.deepEqual(hostUnitDrift(clean).filter((d) => /IDENTITY|HUMAN/.test(d.problem)), [],
    "CONTROL: the declaring fixture unit reads clean, so what follows is the unit's doing");
  const unit = "a11ign-board-report.service";
  const body = (line: string) => UNIT_BODY(join(clean.shippedDir, "..", "repo")).replace(
    "Environment=GH_CONFIG_DIR=/home/agent/workers/gh\n", line);
  for (const [line, problem] of [["", "NO IDENTITY DECLARED"],
    ["Environment=GH_CONFIG_DIR=/home/agent/.config/gh\n", "DECLARES THE HUMAN ACCOUNT"]] as const) {
    writeFileSync(join(clean.shippedDir, unit), body(line));
    writeFileSync(join(clean.installedDir, unit), body(line));
    assert.ok(hostUnitDrift(clean).some((d) => d.problem === problem && d.unit === unit),
      `${problem}: \`host:check\` reports it against the unit`);
  }
});

test("#3643: a shipped unit that declares no GH_CONFIG_DIR is a finding EVEN WHERE NO `gh` SPAWN IS REACHABLE", () => {
  const silent = oneUnit("[Service]\nType=oneshot\n");
  assert.deepEqual(unitsSpendingGh(silent), [], "the unit reaches no gh spawn and starts no command at all");
  const [finding, ...rest] = identityDrift(silent);
  assert.deepEqual(rest, [], "one finding");
  assert.equal(finding?.problem, "NO IDENTITY DECLARED");
  assert.equal(finding?.unit, "a11ign-x.service");
  assert.match(finding.detail, /reaches no `gh` spawn/, "and says why it is a finding anyway");
  assert.match(finding.detail, /\/home\/agent\/workers\/gh/, "the remedy names the workers dir");
  assert.match(finding.detail, /\/home\/agent\/leads\/gh/, "and the leads dir");
  assert.match(finding.detail, /pnpm run host:install/, "and the command that lands the unit");
  assert.deepEqual(identityDrift(oneUnit("[Service]\nType=oneshot\nEnvironment=GH_CONFIG_DIR=/home/agent/workers/gh\n")), []);
  const spawning = identityDrift(oneUnit("[Service]\nExecStart=/home/agent/.local/bin/opaque.sh\n"));
  assert.equal(spawning.length, 1);
  assert.match(spawning[0].detail, /UNKNOWN rather than no/);
});

/**
 * A host whose `~/.config/gh` and two bot configs hold exactly the `hosts.yml` texts given.
 *
 * @param files the `hosts.yml` text for each config, where `null` writes nothing
 * @param files.person the text of the person's own config
 * @param files.workers the text of the workers' bot config
 * @param files.leads the text of the leads' bot config
 */
const ghHost = (files: { person: string | null, workers?: string | null, leads?: string | null }) => {
  const root = tmpDir("host-units-3643-");
  const dirs = { person: join(root, "home", ".config", "gh"), workers: join(root, "workers", "gh"), leads: join(root, "leads", "gh") };
  for (const [name, text] of Object.entries({ workers: "user: workers-bot\n", leads: "user: leads-bot\n", ...files })) {
    if (text === null) continue;
    const dir = dirs[name as keyof typeof dirs];
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "hosts.yml"), text);
  }
  return { host: { ...homeHostConfig(), home: join(root, "home"), gh: { ...homeHostConfig().gh, workers: join(root, "workers"), leads: join(root, "leads") } } as never, dirs };
};

const hostsYml = (user: string) => `github.com:\n    users:\n        ${user}:\n            oauth_token: gho_x\n    git_protocol: https\n    user: ${user}\n`;

test("#3643: a human login in ~/.config/gh is a finding, however the person is named", () => {
  for (const user of ["DanBeckDev", "somebody-renamed"]) {
    const { host, dirs } = ghHost({ person: hostsYml(user), workers: hostsYml("a11ign-ai-workers"), leads: hostsYml("a11ign-ai-leads") });
    const [finding, ...rest] = humanLoginOnHost({ host });
    assert.deepEqual(rest, [], `${user}: one finding`);
    assert.equal(finding?.problem, HUMAN_LOGIN_ON_HOST);
    assert.equal(finding?.unit, dirs.person);
    assert.equal(finding?.manualFix, true, "`host:install` writes no line of it");
    assert.match(finding.detail, new RegExp(`\`${user}\``), "and names the login it read");
    assert.match(finding.detail, /\/workers\/gh/);
    assert.match(finding.detail, /\/leads\/gh/);
  }
  assert.equal(humanLoginOnHost(ghHost({ person: "github.com:\n    user: DanBeckDev\n    oauth_token: x\n" })).length, 1);
  const mixed = ghHost({ person: "github.com:\n    users:\n        workers-bot:\n            oauth_token: x\n        DanBeckDev:\n            oauth_token: y\n    user: workers-bot\n" });
  const [mixedFinding] = humanLoginOnHost(mixed);
  assert.match(mixedFinding.detail, /`DanBeckDev`/);
  assert.doesNotMatch(mixedFinding.detail, /workers-bot|oauth_token/);
});

test("#3643 CONTROLS: a bot login passes, a missing ~/.config/gh passes, an empty one passes", () => {
  assert.deepEqual(humanLoginOnHost(ghHost({ person: hostsYml("workers-bot") })), [], "the workers account");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: hostsYml("leads-bot") })), [], "the leads account");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: null })), [], "no ~/.config/gh is a pass, not an unknown");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: "" })), [], "a hosts.yml with no login in it");
  assert.deepEqual(humanLoginOnHost(ghHost({ person: "github.com:\n    users: {}\n" })), []);
});

test("#3643: an UNREADABLE ~/.config/gh is a finding that says it does not know, and an unreadable bot config says the bot logins are incomplete", () => {
  const { host, dirs } = ghHost({ person: null });
  mkdirSync(join(dirs.person, "hosts.yml"), { recursive: true });
  const [finding, ...rest] = humanLoginOnHost({ host });
  assert.deepEqual(rest, []);
  assert.equal(finding?.problem, "HOST GH LOGIN UNREADABLE");
  assert.match(finding.detail, /UNKNOWN rather than no/, "it is never read as clean");
  const noBots = ghHost({ person: hostsYml("DanBeckDev"), workers: null });
  const [noBotsFinding] = humanLoginOnHost(noBots);
  assert.equal(noBotsFinding?.problem, HUMAN_LOGIN_ON_HOST);
  assert.match(noBotsFinding.detail, /could not be read, so the bot logins are incomplete/);
});

test("#3643: `host:check` REFUSES a human login on the host -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  assert.deepEqual(hostUnitDrift(clean).filter((d) => d.problem === HUMAN_LOGIN_ON_HOST), [], "CONTROL: the pinned fixture reads clean");
  const { host } = ghHost({ person: hostsYml("DanBeckDev") });
  assert.ok(hostUnitDrift({ ...clean, host, readGhHosts: undefined }).some((d) => d.problem === HUMAN_LOGIN_ON_HOST),
    "`host:check` reports it");
});

test("#2332: a shipped unit that changes the account is a reviewed change, NOT 'installed identity the repo lacks'", () => {
  const state = unitState("a11ign-corpus-release-nightly.service", {
    exists: (() => true) as never,
    read: ((p: string) => (String(p).startsWith(SHIPPED_DIR)
      ? "[Service]\nEnvironment=GH_CONFIG_DIR=/home/agent/leads/gh\n"
      : "[Service]\nEnvironment=GH_CONFIG_DIR=/home/agent/.config/gh\n")) as never,
  });
  assert.deepEqual(state.identityRevert, []);
  assert.equal(unitDrift([state])[0].problem, "STALE");
  assert.deepEqual(staleWithIdentity().identityRevert, ["Environment=GH_CONFIG_DIR=/home/agent/workers/gh"]);
});

const isChairmanWatch = (unit: string) => unit.startsWith("a11ign-chairman-watch.");
/**
 * The chairman listener: a service with no timer, on the same key as the watcher pair.
 *
 * @param unit the installed name of the unit
 */
const isChairmanListen = (unit: string) => unit === "a11ign-chairman-listen.service";
const isChairmanMessaging = (unit: string) => isChairmanWatch(unit) || isChairmanListen(unit);
const WITH_MESSAGING = new Set(["causes", "units", "messaging"]);

test("#2901: the chairman-watch pair and the listener are listed only when the project declares `messaging`, and nothing else moves", () => {
  const without = shippedUnits(SHIPPED_DIR, { declaredKeys: WITHOUT_MESSAGING });
  const withKey = shippedUnits(SHIPPED_DIR, { declaredKeys: WITH_MESSAGING });
  assert.deepEqual(withKey.filter(isChairmanWatch), ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer"],
    "POSITIVE CONTROL: with the key the pair IS listed, so the absence below is the key's doing and not a pair that never ships");
  assert.deepEqual(without.filter(isChairmanWatch), []);
  assert.deepEqual(withKey.filter(isChairmanListen), ["a11ign-chairman-listen.service"],
    "POSITIVE CONTROL (#2907): with the key the listener's service IS listed too, and it has no timer");
  assert.deepEqual(without.filter(isChairmanListen), []);
  assert.deepEqual(withKey.filter((unit) => !isChairmanMessaging(unit)), without, "the key adds the trio and changes nothing else");
  assert.deepEqual(Object.values(OPTIONAL_UNITS), ["messaging", "messaging", "messaging"], "all three templates are asked for by the one key");
  assert.equal(declaredProjectKeys().has("units"), true, "CONTROL (#3233): the default reads the fixture project's declaration, so the answer below is a reading of it");
  assert.equal(shippedUnits().some(isChairmanMessaging), declaredProjectKeys().has("messaging"),
    "and the project the tool serves gets the trio exactly when its declaration holds the key");
});

test("#2901: `declaredProjectKeys` reads presence, and an unreadable declaration is a throw, never 'none'", () => {
  assert.deepEqual([...declaredProjectKeys("/x", (() => JSON.stringify({ schema: 1, messaging: {} })) as never)].sort(), ["messaging", "schema"]);
  assert.deepEqual([...declaredProjectKeys("/x", (() => "[]") as never)], []);
  assert.throws(() => declaredProjectKeys("/x", (() => "{ not json") as never), /cannot tell which optional units it asks for/);
  assert.throws(() => declaredProjectKeys("/x", (() => { throw new Error("EACCES"); }) as never), /EACCES/);
});

test("#2901: `host:check` does not report the pair as NOT INSTALLED when `messaging` is absent, and does when it is present", () => {
  const nothingInstalled = (declaredKeys: Set<string>) => unitDrift(shippedUnits(SHIPPED_DIR, { declaredKeys }).map((unit) =>
    unitState(unit, { exists: (() => false) as never, systemctl: systemctlStub({ "is-enabled": {}, "is-active": {} }) })));
  const absent = nothingInstalled(WITHOUT_MESSAGING);
  assert.ok(absent.length >= 10, "POSITIVE CONTROL: every other shipped unit IS reported on this empty host, so silence about the pair is not a check that reports nothing");
  assert.deepEqual(absent.filter((finding) => isChairmanWatch(finding.unit)), []);
  assert.deepEqual(nothingInstalled(WITH_MESSAGING).filter((finding) => isChairmanWatch(finding.unit)).map((finding) => finding.problem),
    ["NOT INSTALLED", "NOT INSTALLED"]);
});

test("#2901: `host:install` writes and enables the pair only when `messaging` is declared", () => {
  const install = (declaredKeys: Set<string>) => {
    const written: string[] = [];
    const calls: string[][] = [];
    hostUnitsInstall({
      declaredKeys, installedDir: "/installed",
      systemctl: ((args: string[]) => { calls.push(args); return ""; }) as never,
      write: ((to: string) => { written.push(basename(String(to))); }) as never,
      mkdir: (() => undefined) as never,
      out: () => undefined,
    });
    return { written, enabled: calls.filter((call) => call[0] === "enable").map((call) => call[2]) };
  };
  const off = install(WITHOUT_MESSAGING);
  assert.ok(off.written.length >= 10, "POSITIVE CONTROL: the other units are written");
  assert.deepEqual([...off.written, ...off.enabled].filter(isChairmanWatch), []);
  const on = install(WITH_MESSAGING);
  assert.deepEqual(on.written.filter(isChairmanWatch), ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer"]);
  assert.deepEqual(on.enabled.filter(isChairmanWatch), ["a11ign-chairman-watch.timer"], "`enable --now` on the timer only");
});

test("#2901: an installed pair is an ORPHAN once the key is removed, so deleting the key is the off switch", () => {
  const installed = ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer", "a11ign-work-tick.timer"];
  const orphans = (declaredKeys: Set<string>) => orphanedUnits({
    declaredKeys, installedDir: "/installed", readDir: ((dir: string) => (dir === "/installed" ? installed : readdirSync(dir))) as never,
    git: (() => "") as never,
  }).map((finding) => finding.unit);
  assert.deepEqual(orphans(WITHOUT_MESSAGING), ["a11ign-chairman-watch.service", "a11ign-chairman-watch.timer"]);
  assert.deepEqual(orphans(WITH_MESSAGING), [], "CONTROL: declared, the same installed pair is the shipped one and not an orphan");
});

const LISTENER = "a11ign-chairman-listen.service";
const LISTENER_TEMPLATE = "[Unit]\nDescription=stand-in listener\n[Service]\nType=simple\nExecStart=/bin/true\nRestart=on-failure\n[Install]\nWantedBy=default.target\n";
const PRUNE_TIMER = "a11ign-worktree-prune.timer";
const PRUNE_TIMER_TEMPLATE = "[Unit]\nDescription=stand-in timer\n[Timer]\nOnCalendar=daily\n[Install]\nWantedBy=timers.target\n";

function withListenerHome(body: (home: { shippedDir: string, installedDir: string, install: (keys: Set<string>) => string[],
  deps: (keys: Set<string>) => Record<string, unknown>, systemctl: ReturnType<typeof rememberingSystemctl> }) => void) {
  const root = tmpDir("host-units-3025-");
  try {
    const shippedDir = join(root, "host");
    const installedDir = join(root, ".config/systemd/user");
    mkdirSync(shippedDir, { recursive: true });
    writeFileSync(join(shippedDir, "chairman-listen.service.in"), LISTENER_TEMPLATE);
    writeFileSync(join(shippedDir, "worktree-prune.timer.in"), PRUNE_TIMER_TEMPLATE);
    const systemctl = rememberingSystemctl();
    const deps = (declaredKeys: Set<string>) => ({ shippedDir, installedDir, declaredKeys, projectUnitsDir: null, systemctl: systemctl.run as never,
      git: (() => "") as never, out: () => undefined });
    body({ shippedDir, installedDir, systemctl, deps, install: (keys) => hostUnitsInstall(deps(keys) as never) });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * A `systemctl` that keeps what `enable` and `disable` did and answers `is-enabled` and `is-active` from it, so "started" is answered afterwards and is not a call count.
 */
function rememberingSystemctl() {
  const calls: string[][] = [];
  const enabled = new Set<string>();
  const active = new Set<string>();
  const run = (args: string[]) => {
    calls.push(args);
    const [verb, ...rest] = args;
    const unit = rest[rest.length - 1];
    const now = rest.includes("--now");
    if (verb === "enable") { enabled.add(unit); if (now) active.add(unit); return ""; }
    if (verb === "disable") { enabled.delete(unit); if (now) active.delete(unit); return ""; }
    if (verb !== "is-enabled" && verb !== "is-active") return "";
    const answers = (members: Set<string>, word: string) => Object.fromEntries([...members].map((member) => [member, word]));
    return systemctlStub({ "is-enabled": answers(enabled, "enabled"), "is-active": answers(active, "active") })(args);
  };
  return { run, calls, enabled, active };
}

test("#3025: the listener's template is classified as the tool's and optional on `messaging`, so it is never UNCLASSIFIED", () => {
  assert.ok(TOOL_ENTRIES.includes("chairman-listen.service.in"));
  assert.equal(OPTIONAL_UNITS["chairman-listen.service.in"], "messaging");
  assert.deepEqual(LONG_RUNNING_TEMPLATES, ["chairman-listen.service.in", "otel-receiver.service.in", "event-receiver.service.in", "event-tunnel.service.in", "trace-publish-serve.service.in"]);
  withListenerHome(({ shippedDir }) => {
    assert.deepEqual(unclassifiedEntries({ shippedDir, projectUnitsDir: null }), []);
    writeFileSync(join(shippedDir, "stray-listener.service.in"), LISTENER_TEMPLATE);
    assert.deepEqual(unclassifiedEntries({ shippedDir, projectUnitsDir: null }).map((finding) => finding.unit), ["stray-listener.service.in"],
      "POSITIVE CONTROL: the same directory with a file nobody classified IS refused, so the empty list above is a classification and not a check that reads nothing");
  });
});

test("#3025: `host:install` with `messaging` writes the listener and runs `enable --now` on the SERVICE; without it, none of the three happens", () => {
  withListenerHome(({ installedDir, install, systemctl }) => {
    const absent = install(WITHOUT_MESSAGING);
    assert.deepEqual(absent, [PRUNE_TIMER], "POSITIVE CONTROL: the timer next to it IS installed, so the listener's absence is the key's doing");
    assert.equal(existsSync(join(installedDir, LISTENER)), false);
    assert.deepEqual(systemctl.calls.filter((call) => call.includes(LISTENER)), []);
    assert.deepEqual([...systemctl.enabled], [PRUNE_TIMER]);

    const present = install(WITH_MESSAGING);
    assert.deepEqual(present, [LISTENER, PRUNE_TIMER].sort());
    assert.equal(readFileSync(join(installedDir, LISTENER), "utf8"), LISTENER_TEMPLATE, "written as the template renders it");
    assert.ok(systemctl.calls.some((call) => call.join(" ") === `enable --now ${LISTENER}`), "`enable --now` on the SERVICE");
    assert.ok(systemctl.calls.filter((call) => call[0] === "enable").every((call) => call[1] === "--now"), "never a bare `enable`");
    assert.ok(systemctl.enabled.has(LISTENER) && systemctl.active.has(LISTENER), "and the fake systemd now says it is enabled and running");
  });
});

test("#3025: `host:check` reads an installed listener that is not enabled, or enabled and not running, as findings in their own words", () => {
  withListenerHome(({ shippedDir, installedDir, install, systemctl, deps }) => {
    const findings = (keys: Set<string>) => unitDrift(shippedUnits(shippedDir, { declaredKeys: keys, projectUnitsDir: null })
      .map((unit) => unitState(unit, deps(keys) as never))).filter((finding) => finding.unit === LISTENER);
    assert.deepEqual(findings(WITH_MESSAGING).map((finding) => finding.problem), ["NOT INSTALLED"]);
    assert.deepEqual(findings(WITHOUT_MESSAGING), [], "no key: not listed, so not missed");

    install(WITH_MESSAGING);
    assert.deepEqual(findings(WITH_MESSAGING), [], "POSITIVE CONTROL: installed, enabled --now and running is the healthy host, and says nothing");

    systemctl.enabled.delete(LISTENER);
    systemctl.active.delete(LISTENER);
    const [notEnabled] = findings(WITH_MESSAGING);
    assert.equal(notEnabled.problem, "LISTENER NOT ENABLED");
    assert.match(notEnabled.detail, /no clock starts this service/);

    systemctl.enabled.add(LISTENER);
    const [notRunning] = findings(WITH_MESSAGING);
    assert.equal(notRunning.problem, "LISTENER ENABLED BUT NOT RUNNING");
    assert.match(notRunning.detail, /journalctl --user -u a11ign-chairman-listen\.service/, "and it says where the reason is");
    assert.equal(existsSync(join(installedDir, LISTENER)), true);
  });
});

test("#3025: an installed listener is an ORPHAN once the key is removed, and the install removes it AND disables it", () => {
  withListenerHome(({ installedDir, install, systemctl, deps }) => {
    install(WITH_MESSAGING);
    assert.deepEqual(orphanedUnits(deps(WITH_MESSAGING) as never), [], "CONTROL: declared, the installed listener is the shipped one");
    assert.deepEqual(orphanedUnits(deps(WITHOUT_MESSAGING) as never).map((finding) => finding.unit), [LISTENER]);

    install(WITHOUT_MESSAGING);
    assert.equal(existsSync(join(installedDir, LISTENER)), false, "removed");
    assert.ok(systemctl.calls.some((call) => call.join(" ") === `disable --now ${LISTENER}`), "disabled and stopped, not left running on a deleted file");
    assert.equal(systemctl.enabled.has(LISTENER) || systemctl.active.has(LISTENER), false);
    assert.ok(systemctl.enabled.has(PRUNE_TIMER), "and the timer beside it is untouched");
  });
});

test("#2901: the rendered pair holds the properties every other shipped unit is held to, and no secret", () => {
  const service = shippedUnitText("a11ign-chairman-watch.service") ?? "";
  const timer = shippedUnitText("a11ign-chairman-watch.timer") ?? "";
  assert.notEqual(service, "", "the service renders");
  assert.equal(declaredCompileCache(service), "%h/.cache/node-compile-cache");
  assert.match(service, /^Environment=GH_CONFIG_DIR=\/home\/agent\/workers\/gh$/m, "the workers account, never the person's");
  assert.doesNotMatch(service, /^\[Install\]/m, "the timer starts it");
  assert.doesNotMatch(service + timer, /^(Environment|EnvironmentFile)=.*(TOKEN|SECRET|PASSWORD)/im, "no secret is passed in a unit; the program reads the file by reference");
  assert.doesNotMatch(timer, /^Requires=/m, "no install-time start: this unit messages a person");
  assert.match(timer, /^OnCalendar=/m);
  assert.match(timer, /^Persistent=true$/m);
  assert.match(timer, /^\[Install\]\s*$/m);
  assert.doesNotMatch(service + timer, /@@/, "every placeholder was rendered");
});

const WINDOW_TIMER = "a11ign-shadow-window.timer";
const STOP_ROW = '{"kind":"stop","cause":"cancelled-by-chairman-ruling","ticks":355,"at":"2026-10-02T06:52:12.000Z"}';
const TICK_ROW = '{"tickMs":1,"tick":"t","differences":[]}';
const MARKER_PATH = "/nowhere/shadow-window-open";
/** An installed directory that exists on no machine: the fixture serves the SHIPPED text for it, so the copy is current on a CI runner as on a host. */
const FAKE_INSTALLED_DIR = "/nowhere/installed";

/**
 * The real shipped pair, with only the record and the marker faked: where the record lives is read off the rendered service, not typed here.
 *
 * @param options the window's record, its marker and the timer's state
 * @param options.record the diff record's text, or null when the file is missing
 * @param options.marker the marker's text, or null when the marker is absent
 * @param options.enabled whether the window timer is enabled
 */
const windowHost = ({ record, marker, enabled }: { record: string | null; marker: string | null; enabled: "enabled" | "disabled" }) => {
  const read = ((path: string) => {
    if (String(path).endsWith("diff-record.jsonl")) { if (record === null) throw new Error("ENOENT"); return record; }
    if (path === MARKER_PATH) { if (marker === null) throw new Error("ENOENT"); return marker; }
    if (String(path).startsWith(`${FAKE_INSTALLED_DIR}/`)) return shippedUnitText(basename(String(path))) ?? "";
    return readFileSync(path, "utf8");
  }) as never;
  return { read, markerPath: MARKER_PATH, installedDir: FAKE_INSTALLED_DIR, exists: (() => true) as never,
    systemctl: systemctlStub({ "is-enabled": { [WINDOW_TIMER]: enabled }, "is-active": { [WINDOW_TIMER]: "active" } }) };
};

const REARMED = '{"schema":1,"t0":"2026-10-02T09:00:00.000Z"}';
const STALE_MARKER = '{"schema":1,"t0":"2026-10-01T06:00:00.000Z"}';

test("#2971: the cross product -- (stop | no stop | stop then re-armed) x (enabled | disabled) -- and only the DISABLED, ENDED one is quiet", () => {
  const cases = [
    { name: "no stop row, disabled: today's finding, the positive control", record: TICK_ROW, marker: null, enabled: "disabled", problem: "NOT ENABLED" },
    { name: "no record at all, disabled", record: null, marker: null, enabled: "disabled", problem: "NOT ENABLED" },
    { name: "stop row, disabled", record: `${TICK_ROW}\n${STOP_ROW}\n`, marker: null, enabled: "disabled", problem: undefined },
    { name: "stop row, marker left over from the SAME window, disabled", record: `${STOP_ROW}\n`, marker: STALE_MARKER, enabled: "disabled", problem: undefined },
    { name: "stop row then a LATER marker, disabled", record: `${STOP_ROW}\n`, marker: REARMED, enabled: "disabled", problem: "NOT ENABLED" },
    { name: "no stop row, enabled", record: TICK_ROW, marker: null, enabled: "enabled", problem: undefined },
    { name: "stop row, enabled", record: `${STOP_ROW}\n`, marker: null, enabled: "enabled", problem: undefined },
    { name: "stop row then a LATER marker, enabled", record: `${STOP_ROW}\n`, marker: REARMED, enabled: "enabled", problem: undefined },
  ] as const;
  for (const testCase of cases) {
    const found = unitDrift([unitState(WINDOW_TIMER, windowHost(testCase))]).map((f) => f.problem);
    assert.deepEqual(found, testCase.problem === undefined ? [] : [testCase.problem], testCase.name);
  }
});

test("#2971: it is NAMED, not silent -- the ended window is a note with its cause, and a re-armed one is not", () => {
  const [note] = windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" }));
  assert.equal(note.unit, WINDOW_TIMER);
  assert.equal(note.problem, "EXPECTED DISABLED -- ITS WINDOW ENDED");
  assert.match(note.detail, /cancelled-by-chairman-ruling, 355 ticks/);
  assert.deepEqual(windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: REARMED, enabled: "disabled" })), []);
  assert.deepEqual(windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "enabled" })), [],
    "a timer that is enabled has nothing to explain");
});

/**
 * `hostUnitsInstall` over the real shipped directory, with the window timer's state and record faked, keeping every systemctl call and every line it printed.
 *
 * @param host the window timer's record, marker and enabled state, as `windowHost` takes them
 * @param host.record the diff record's text, or null when the file is missing
 * @param host.marker the marker's text, or null when the marker is absent
 * @param host.enabled whether the window timer is enabled
 */
const installOver = (host: { record: string | null; marker: string | null; enabled: "enabled" | "disabled" }) => {
  const base = windowHost(host);
  const calls: string[][] = [];
  const lines: string[] = [];
  const systemctl = (args: string[]) => {
    calls.push(args);
    return ["is-enabled", "is-active"].includes(args[0]) ? base.systemctl(args) : "";
  };
  hostUnitsInstall({ ...base, systemctl: systemctl as never, declaredKeys: WITHOUT_MESSAGING, write: (() => undefined) as never,
    mkdir: (() => undefined) as never, out: (line: string) => { lines.push(line); } } as never);
  return { enables: calls.filter((c) => c[0] === "enable"), lines };
};
const enablesWindowTimer = (enables: string[][]) => enables.some((c) => c[2] === WINDOW_TIMER);

test("#3484: a disabled timer with a `stop` row gets NO enable and is SKIPPED with the cause; the same install without the row DOES enable it", () => {
  const ended = installOver({ record: `${TICK_ROW}\n${STOP_ROW}\n`, marker: null, enabled: "disabled" });
  assert.equal(enablesWindowTimer(ended.enables), false, "the ended window is not restarted");
  assert.ok(ended.lines.some((line) => line.startsWith(`SKIPPED ${WINDOW_TIMER} -- its window ended (cancelled-by-chairman-ruling, 355 ticks, 2026-10-02T06:52:12.000Z)`)), ended.lines.join(""));
  assert.ok(ended.enables.length > 0, "CONTROL: it skips ONE timer and still enables the others");
  const control = installOver({ record: TICK_ROW, marker: null, enabled: "disabled" });
  assert.equal(enablesWindowTimer(control.enables), true, "POSITIVE CONTROL: no stop row, the same timer is enabled --now");
  assert.ok(!control.lines.some((line) => line.startsWith("SKIPPED")), "and nothing is reported skipped");
  assert.equal(control.enables.length, ended.enables.length + 1, "the skip declines exactly one timer");
});

test("#3484: the other two cases are enabled as before -- no record at all (a deliberate stop), and a stop that a LATER marker superseded", () => {
  assert.equal(enablesWindowTimer(installOver({ record: null, marker: null, enabled: "disabled" }).enables), true, "no window record: not this installer's to decide, so enabled");
  assert.equal(enablesWindowTimer(installOver({ record: `${STOP_ROW}\n`, marker: REARMED, enabled: "disabled" }).enables), true, "re-armed after the stop: enabled");
  assert.equal(enablesWindowTimer(installOver({ record: `${STOP_ROW}\n`, marker: null, enabled: "enabled" }).enables), true,
    "an enabled timer keeps its idempotent enable --now, which is what restarts one that is enabled but dead (#1858)");
});

test("#3484: no enable the installer makes is bare, skip or not -- and the checker's note says what the installer does", () => {
  for (const enables of [installOver({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" }).enables, installOver({ record: null, marker: null, enabled: "disabled" }).enables]) {
    for (const call of enables) assert.deepEqual(call.slice(0, 2), ["enable", "--now"], `bare enable in ${JSON.stringify(call)}`);
  }
  const [note] = windowEndNotes(windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" }));
  assert.doesNotMatch(note.detail, /would restart it/, "the installer no longer restarts it");
  assert.match(note.detail, /`host:install` skips it/);
});

test("#2971: a record or marker that cannot be read keeps the finding -- could-not-tell is not ended", () => {
  const unparsable = windowHost({ record: `${STOP_ROW}\nnot json\n`, marker: null, enabled: "disabled" });
  assert.equal(windowEnd(WINDOW_TIMER, unparsable), null, "a record with a line nobody can parse is not read");
  const garbledMarker = windowHost({ record: `${STOP_ROW}\n`, marker: "{", enabled: "disabled" });
  assert.equal(windowEnd(WINDOW_TIMER, garbledMarker), null, "a marker with no readable T0 may be a re-arm, so the stop is not trusted");
  assert.deepEqual(unitDrift([unitState(WINDOW_TIMER, garbledMarker)]).map((f) => f.problem), ["NOT ENABLED"]);
});

test("#2971: no other timer is excused -- one that names no record reads NOT ENABLED whatever file exists, and the record is found, not named", () => {
  const ended = windowHost({ record: `${STOP_ROW}\n`, marker: null, enabled: "disabled" });
  const others = shippedUnits().filter((u: string) => u.endsWith(".timer") && u !== WINDOW_TIMER);
  assert.ok(others.length > 0, "CONTROL: there are other shipped timers to check");
  for (const unit of others) {
    assert.equal(windowEnd(unit, ended), null, `${unit} names no window record`);
    const disabled = { ...ended, systemctl: systemctlStub({ "is-enabled": { [unit]: "disabled" }, "is-active": { [unit]: "inactive" } }) };
    assert.deepEqual(unitDrift([unitState(unit, disabled)]).map((f) => f.problem), ["NOT ENABLED"], unit);
  }
  assert.match(shippedText(WINDOW_TIMER), /^Requires=\S*shadow-window\.service$/m, "the pair is what the reader walks");
  assert.match(shippedText("a11ign-shadow-window.service"), /--record=\S+diff-record\.jsonl/, "and the service is where the record is named");
});

const TOOL_3443 = "/srv/tools/agent-org";
const fixtureHostJson = () => JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/host.json"), "utf8")) as Record<string, unknown>;
const hostWith = (extra: Record<string, unknown>) => parseHostConfig(JSON.stringify({ ...fixtureHostJson(), ...extra }), "toolVersion test host.json");
const refusedField = (extra: Record<string, unknown>): string | undefined => {
  try {
    hostWith(extra);
  } catch (err) {
    assert.ok(err instanceof HostConfigRefusal, `a refusal, not a crash: ${String(err)}`);
    return (err as any).field;
  }
  return undefined;
};

test("#3443 (5): `toolVersion` is `latest` or one release tag, every other value is refused BY NAME, and it rides with `tool`", () => {
  assert.equal(hostWith({ tool: TOOL_3443 }).toolVersion, "latest", "absent means latest");
  assert.equal(hostWith({ tool: TOOL_3443, toolVersion: "latest" }).toolVersion, "latest");
  assert.equal(hostWith({ tool: TOOL_3443, toolVersion: "v0.7.8" }).toolVersion, "v0.7.8", "a pin is read as written");
  assert.equal(hostWith({ tool: TOOL_3443, toolVersion: "v0.7.10" }).toolVersion, "v0.7.10");
  for (const bad of ["main", "0.7.8", "", "v0.7", "v0.7.8-rc1", "v01.2.3", "latest ", null, 7]) {
    assert.equal(refusedField({ tool: TOOL_3443, toolVersion: bad }), "toolVersion", `${JSON.stringify(bad)} must be refused naming the field`);
  }
  assert.equal(refusedField({ toolVersion: "v0.7.8" }), "toolVersion", "a pin on a host with no `tool` pins nothing, so it is refused rather than ignored");
  assert.equal(Object.hasOwn(hostWith({}), "toolVersion"), false, "and a host with no `tool` carries no `toolVersion` key, as it carries no `tool`");
});

/** The fixture host moved into tool form: the same machine, with the tool installed beside the project. */
const toolHost3443 = () => hostWith({ tool: TOOL_3443 });
const plainHost3443 = () => hostWith({});
/** A tool-form host that declares `webhook` and a funnel, so the event receiver's template and funnel render for the property below to walk them. */
const webhookToolHost3443 = () => hostWith({ tool: TOOL_3443, events: { source: "webhook", tunnel: "tailscale-funnel", publicUrl: "https://agents.example.ts.net/webhook", receiver: { port: 8787, secretPath: "/etc/a11ign/webhook-secret", tunnel: "tailscale" } } });

test("#3443 (6): the chairman listener and watcher render `node <tool>/src/...` with ATOMAUT_HOST in tool form, and today's bytes without a tool", () => {
  const units = readUnitsDeclaration();
  const checkout = PROJECT_ROOT;
  for (const [template, script, pnpmLine] of [
    ["chairman-listen.service.in", "src/messaging/listen.ts", "ExecStart=%h/.local/bin/pnpm run messaging:listen"],
    ["chairman-watch.service.in", "src/messaging/watch.ts", "ExecStart=%h/.local/bin/pnpm run messaging:watch"],
  ] as const) {
    const unit = renderedName(template, units.prefix);
    const plain = shippedUnitText(unit, { host: plainHost3443() }) ?? "";
    const todays = renderTemplate(readFileSync(join(SHIPPED_DIR, template), "utf8"), templateValues(plainHost3443(), units), unit);
    assert.equal(plain, todays, `${unit}: with no tool the unit is today's bytes, unchanged`);
    assert.ok(hasLine(plain, pnpmLine), `POSITIVE CONTROL: today's form runs ${pnpmLine}`);

    const installed = shippedUnitText(unit, { host: toolHost3443() }) ?? "";
    assert.ok(hasLine(installed, `ExecStart=%h/.local/bin/node ${script}`), `${unit} runs the tool's script: ${execCommands(installed).join(" | ")}`);
    assert.ok(hasLine(installed, `WorkingDirectory=${TOOL_3443}`), `${unit} runs from the tool checkout`);
    assert.ok(hasLine(installed, `Environment=ATOMAUT_HOST=${checkout}/.agent-org/host.json`), `${unit} says where the host's declaration is`);
    assert.doesNotMatch(installed, /^ExecStart=.*pnpm/m, `${unit} no longer runs the project's pinned copy through pnpm`);
    assert.ok(existsSync(join(TOOL_ROOT, script)), `and the script it names exists in the tool: ${script}`);
  }
});

/**
 * The wrapper a project's declared `beforeTick` is run in: its own checkout, since a unit cannot set a directory per line. The command after it is checked like any other.
 *
 * @param command the command as the unit runs it
 */
const IN_PROJECT_CHECKOUT = (command: string) => command.replace(/^\/usr\/bin\/env -C \S+ /, "");

/**
 * The `timeout` wrapper the prune's tool pass runs under. `timeout` runs the program after it and nothing of its own, so the walk checks that program.
 *
 * @param command the command as the unit runs it
 */
const UNDER_TIMEOUT = (command: string) => command.replace(/^\/usr\/bin\/timeout --kill-after=\d+ \d+ /, "");

test("#3443 + #3464: THE PROPERTY -- every shipped service in tool form runs atomaut code from the one tool checkout, and NOTHING is exempt", () => {
  const units = readUnitsDeclaration();
  const { beforeTick } = JSON.parse(readFileSync(join(PROJECT_ROOT, ".agent-org/project.json"), "utf8")) as { beforeTick: string };
  assert.equal(beforeTick, "atomaut primary:update", "POSITIVE CONTROL: the project declares a TOOL command, not `pnpm run`, so there is a beforeTick for the walk to reach");
  const templates = readdirSync(SHIPPED_DIR).filter((name: string) => name.endsWith(".service.in"));
  assert.ok(templates.includes("chairman-listen.service.in") && templates.includes("work-tick.service.in") && templates.includes("event-receiver.service.in"), `POSITIVE CONTROL: the walk sees the services (${templates.join(", ")})`);
  for (const template of templates) {
    const unit = renderedName(template, units.prefix);
    const installed = shippedUnitText(unit, { host: webhookToolHost3443() }) ?? "";
    assert.ok(hasLine(installed, `WorkingDirectory=${TOOL_3443}`), `${unit} runs from the tool checkout`);
    assert.ok(hasLine(installed, `Environment=ATOMAUT_HOST=${PROJECT_ROOT}/.agent-org/host.json`), `${unit} resolves its project from the host's declaration`);
    for (const command of execCommands(installed).map((c) => IN_PROJECT_CHECKOUT(UNDER_TIMEOUT(c)))) {
      assert.doesNotMatch(command, /\bpnpm\b|\bnpm\b|packages\/agent-org/, `${unit} runs ${command}, which is not the tool checkout's code`);
      const [program, ...args] = command.split(/\s+/);
      const script = args.find((arg, at) => !arg.startsWith("-") && args[at - 1] !== "--import");
      assert.ok(program === "%h/.local/bin/node" || program === "/usr/bin/bash", `${unit}: ${command} is run by an interpreter this walk knows`);
      assert.ok(script !== undefined && existsSync(script.startsWith("/") ? script.replace(TOOL_3443, TOOL_ROOT) : join(TOOL_ROOT, script)),
        `${unit}: ${command} names a script of the tool that exists there`);
    }
  }
  const workTick = shippedUnitText(renderedName("work-tick.service.in", units.prefix), { host: toolHost3443() }) ?? "";
  assert.ok(hasLine(workTick, `ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts`),
    "POSITIVE CONTROL: the project's beforeTick is rendered, and it is the tool's own update-primary");
});

test("#3464: a `beforeTick` naming a tool command runs it from the tool, one that does not is the project's own, and an unknown or foreign one REFUSES", () => {
  const rendered = renderTemplate(readFileSync(join(SHIPPED_DIR, "work-tick.service.in"), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), "work-tick");
  const pre = (command: string) => workTickToolForm(rendered, TOOL_3443, [{ checkout: PROJECT_ROOT, command }]).split("\n").filter((line) => line.startsWith("ExecStartPre=")).slice(1);
  assert.deepEqual(pre("atomaut primary:update"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts`]);
  assert.deepEqual(pre("atomaut primary:update --drift"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts --drift`], "arguments follow");
  assert.deepEqual(pre("atomaut host:install"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/host-units.ts --install`], "the table's own fixed arguments come first, as in bin.ts");
  assert.deepEqual(pre("npm run widgets:update"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} npm run widgets:update`], "a command of the project's own is run as written");
  assert.throws(() => pre("atomaut no:such-command"), HostConfigRefusal, "an unknown tool command refuses");
  assert.throws(() => pre("atomaut"), HostConfigRefusal, "and so does a bare `atomaut`");
});

test("#920: the work-tick unit weighs more than the default CPUWeight and the three maintenance units keep their Nice=", () => {
  const rendered = (template: string) => renderTemplate(readFileSync(join(SHIPPED_DIR, template), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), template.replace(/\.service\.in$/, ""));
  const weight = /^CPUWeight=(\d+)$/m.exec(rendered("work-tick.service.in"));
  assert.ok(weight, "the work-tick unit declares a CPUWeight=");
  assert.ok(Number(weight[1]) > 100, `a weight above the default 100 (it is ${weight[1]})`);
  for (const [template, nice] of [["tmp-prune.service.in", "19"], ["worktree-prune.service.in", "19"], ["shadow-window.service.in", "10"]]) {
    assert.match(rendered(template), new RegExp(`^Nice=${nice}$`, "m"), `${template} keeps Nice=${nice}`);
    assert.doesNotMatch(rendered(template), /^CPUWeight=/m, `${template} is slowed by Nice, not made heavier`);
  }
});

test("#3464: a tool command is the same command however its words are separated -- a tab or a run of spaces is accepted by parseBeforeTick, so it must not fall back to the project's pinned copy", () => {
  const rendered = renderTemplate(readFileSync(join(SHIPPED_DIR, "work-tick.service.in"), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), "work-tick");
  const pre = (command: string) => workTickToolForm(rendered, TOOL_3443, [{ checkout: PROJECT_ROOT, command }]).split("\n").filter((line) => line.startsWith("ExecStartPre=")).slice(1);
  const viaTool = [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} %h/.local/bin/node ${TOOL_3443}/src/update-primary.ts`];
  for (const spelling of ["atomaut\tprimary:update", "atomaut  primary:update", "atomaut \t primary:update"]) {
    const declared = JSON.stringify({ schema: 1, beforeTick: spelling });
    assert.equal(parseBeforeTick(declared), spelling, `POSITIVE CONTROL: parseBeforeTick ACCEPTS ${JSON.stringify(spelling)}, so the rendering below is what decides`);
    assert.deepEqual(pre(spelling), viaTool, `${JSON.stringify(spelling)} runs from the tool`);
  }
  assert.deepEqual(pre("atomaut  primary:update   --drift"), [`${viaTool[0]} --drift`], "arguments are split the same way, and joined by one space");
  assert.throws(() => pre("atomaut\tno:such-command"), HostConfigRefusal, "an unknown tool command refuses however it is spelt");
  assert.deepEqual(pre("npm\trun widgets:update"), [`ExecStartPre=-/usr/bin/env -C ${PROJECT_ROOT} npm\trun widgets:update`], "a project's own command is still run as written");
});

testEach("HEY-249: a trace unit is the kernel's first choice and weighs less than the board", [
  { name: "trace-ingest.service.in" }, { name: "trace-publish.service.in" }, { name: "trace-weekly.service.in" },
], ({ name }) => {
  const unit = renderTemplate(readFileSync(join(SHIPPED_DIR, name), "utf8"), templateValues(plainHost3443(), readUnitsDeclaration()), name.replace(/\.service\.in$/, ""));
  assert.match(unit, /^OOMScoreAdjust=500$/m);
  assert.match(unit, /^CPUWeight=25$/m);
});

testEach("#3627: installed as the tool, the weekly report's service runs the script from the tool and is told where the project's declaration is", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the project's declaration", check: (installed: string) => assert.match(installed, /^Environment=ATOMAUT_PROJECT=\/project\/\.agent-org\/project\.json$/m) },
  { name: "the script", check: (installed: string) => assert.match(installed, /^ExecStart=\/usr\/bin\/bash plugins\/github\/host\/trace-weekly-post\.sh$/m) },
], (c) => c.check(installedAsTool("trace-weekly.service.in")));

testEach("#912: installed as the tool, the daily manager-spend service runs the script from the tool and is told where the project's declaration is", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the project's declaration", check: (installed: string) => assert.match(installed, /^Environment=ATOMAUT_PROJECT=\/project\/\.agent-org\/project\.json$/m) },
  { name: "the script", check: (installed: string) => assert.match(installed, /^ExecStart=\/usr\/bin\/bash plugins\/github\/host\/manager-spend-post\.sh$/m) },
], (c) => c.check(installedAsTool("manager-spend-post.service.in")));

testEach("#3515: installed as the tool, the trace pages' service runs publish.ts from the tool and is told where the host's declaration is", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the host's declaration", check: (installed: string) => assert.match(installed, /^Environment=ATOMAUT_HOST=\/project\/\.agent-org\/host\.json$/m) },
  { name: "the script", check: (installed: string) => assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/trace\/publish\.ts$/m) },
  { name: "the workers account", check: (installed: string) => assert.match(installed, /^Environment=GH_CONFIG_DIR=\/w\/gh$/m, "it spends the workers account, never the person's") },
], (testCase) => {
  assert.match(renderedUnit("trace-publish.service.in"), /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/publish\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  testCase.check(installedAsTool("trace-publish.service.in"));
});

test("agent-org#498: the trace store's ingest unit declares its account and compile cache, its timer fires every five minutes, and the tool form runs freshness.ts from the tool", () => {
  const read = (name: string) => readFileSync(join(SHIPPED_DIR, name), "utf8");
  const service = read("trace-ingest.service.in");
  const timer = read("trace-ingest.timer.in");
  const ACCOUNT = /^Environment=GH_CONFIG_DIR=@@workersDir@@\/gh$/m;
  const CACHE = /^Environment=NODE_COMPILE_CACHE=%h\/\.cache\/node-compile-cache$/m;
  const FIVE_MINUTES = /^OnUnitActiveSec=5min$/m;
  assert.match(service, ACCOUNT, "the org's own account, never the person's: the one comment it can post spends it");
  assert.match(service, CACHE);
  assert.match(service, /^Type=oneshot$/m);
  assert.doesNotMatch(service, /^\[Install\]/m, "only the timer may start it");
  assert.match(timer, FIVE_MINUTES);
  assert.match(timer, /^Requires=@@prefix@@trace-ingest\.service$/m, "the timer names the service it runs");
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(service.replace("GH_CONFIG_DIR=@@workersDir@@/gh", "GH_CONFIG_DIR=@@home@@/.config/gh"), ACCOUNT);
  assert.doesNotMatch(service.replace(/^Environment=NODE_COMPILE_CACHE=.*$/m, ""), CACHE);
  assert.doesNotMatch(timer.replace("OnUnitActiveSec=5min", "OnUnitActiveSec=10min"), FIVE_MINUTES);

  const rendered = service.replaceAll("@@checkout@@", "/p").replaceAll("@@binDir@@", "/b").replaceAll("@@home@@", "/h").replaceAll("@@workersDir@@", "/w");
  assert.match(rendered, /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/freshness\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  const installed = toolForm("trace-ingest.service.in", rendered, { tool: "/tool", checkout: "/project", beforeTicks: [] });
  assert.match(installed, /^WorkingDirectory=\/tool$/m);
  assert.match(installed, /^Environment=ATOMAUT_HOST=\/project\/\.agent-org\/host\.json$/m, "told where the host's declaration is: the incident is posted on the declared tracker");
  assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/trace\/freshness\.ts$/m);
  assert.match(installed, /^Environment=GH_CONFIG_DIR=\/w\/gh$/m);
});

test("a11ign#4879: the daily confidence reading's pair ships, its service names ATOMAUT_HOST and the lines every service needs, and its timer is daily and persistent", () => {
  const read = (name: string) => readFileSync(join(SHIPPED_DIR, name), "utf8");
  const service = read("confidence-post.service.in");
  const timer = read("confidence-post.timer.in");
  const render = (text: string) => text.replaceAll("@@checkout@@", "/p").replaceAll("@@binDir@@", "/b").replaceAll("@@home@@", "/h").replaceAll("@@workersDir@@", "/w");

  assert.ok(TOOL_ENTRIES.includes("confidence-post.service.in") && TOOL_ENTRIES.includes("confidence-post.timer.in"));
  const listed = shippedUnits(SHIPPED_DIR, { projectUnitsDir: null, prefix: "a11ign-", declaredKeys: new Set() });
  assert.ok(listed.includes("a11ign-confidence-post.service") && listed.includes("a11ign-confidence-post.timer"), `the pair is shipped (${listed.join(", ")})`);
  assert.deepEqual(unclassifiedEntries({ shippedDir: SHIPPED_DIR, projectUnitsDir: null }), [], "and nothing in the host directory is classified nowhere");

  const rendered = render(service);
  assert.equal(hostVariableAsRun([rendered]), "/p/.agent-org/host.json", "POSITIVE CONTROL: the service names the host's declaration");
  const withoutIt = rendered.replace(/^Environment=ATOMAUT_HOST=.*\n/m, "");
  assert.notEqual(withoutIt, rendered, "the line was there to remove");
  assert.equal(hostVariableAsRun([withoutIt]), null, "NEGATIVE CONTROL: the same service with that line removed starts with no declaration");

  const LINES: Record<string, RegExp> = {
    "the compile cache under the home": /^Environment=NODE_COMPILE_CACHE=%h\/\.cache\/node-compile-cache$/m,
    "HOME, stated": /^Environment=HOME=@@home@@$/m,
    "the org's own account": /^Environment=GH_CONFIG_DIR=@@workersDir@@\/gh$/m,
    "PATH, with the routing wrapper's directory first": /^Environment=PATH=@@binDir@@:/m,
  };
  for (const [what, line] of Object.entries(LINES)) {
    assert.match(service, line, `the service declares ${what}`);
    assert.doesNotMatch(service.replace(new RegExp(line.source, "m"), ""), line, `NEGATIVE CONTROL: ${what} is a line, and removing it is seen`);
  }
  assert.match(service, /^Type=oneshot$/m);
  assert.doesNotMatch(service, /^\[Install\]/m, "only the timer may start it: an Install section would post at every boot");
  assert.match(service, /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/decision-confidence-post\.ts$/m);
  assert.ok(existsSync(join(TOOL_ROOT, "src/decision-confidence-post.ts")), "and the program it runs exists");

  const DAILY = /^OnCalendar=\*-\*-\* \d\d:\d\d:00 Europe\/London$/m;
  const PERSISTENT = /^Persistent=true$/m;
  assert.match(timer, DAILY);
  assert.match(timer, PERSISTENT);
  assert.match(timer, /^WantedBy=timers\.target$/m);
  assert.doesNotMatch(timer.replace(/^OnCalendar=.*$/m, "OnCalendar=Mon *-*-* 07:50:00 Europe/London"), DAILY, "NEGATIVE CONTROL: a weekly expression is not a daily one");
  assert.doesNotMatch(timer.replace(PERSISTENT, "Persistent=false"), PERSISTENT, "NEGATIVE CONTROL: a timer that forgot the missed morning is seen");
});

testEach("a11ign#4879: installed as the tool, the daily confidence reading runs its program from the tool and names the host's declaration once", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the program", check: (installed: string) => assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/decision-confidence-post\.ts$/m) },
  { name: "named once", check: (installed: string) => assert.equal(installed.match(/^Environment=ATOMAUT_HOST=/gm)?.length, 1, "named once") },
  { name: "the host the template was rendered for", check: (installed: string) => assert.equal(hostVariableAsRun([installed]), "/p/.agent-org/host.json", "and it is the declaration of the host the template was rendered for") },
], (testCase) => {
  assert.match(renderedUnit("confidence-post.service.in"), /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/decision-confidence-post\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  testCase.check(installedAsTool("confidence-post.service.in"));
});

test("#4071: the OTel receiver's unit is listed where this guard looks -- classified as the tool's, long-running with no timer, installed as the tool runs it", () => {
  assert.ok(TOOL_ENTRIES.includes("otel-receiver.service.in"));
  assert.ok(LONG_RUNNING_TEMPLATES.includes("otel-receiver.service.in"), "`enable --now` on the SERVICE is what starts it: no timer does");
  assert.ok(!TOOL_ENTRIES.includes("otel-receiver.timer.in"));
  const listed = shippedUnits(SHIPPED_DIR, { projectUnitsDir: null, prefix: "a11ign-", declaredKeys: new Set() });
  assert.ok(listed.includes("a11ign-otel-receiver.service"), "and `host:check` / `host:install` see it");
  assert.deepEqual(unclassifiedEntries({ shippedDir: SHIPPED_DIR, projectUnitsDir: null }), [], "and nothing in the host directory is classified nowhere");

  const stray = tmpDir("otel-shipped-");
  for (const name of TOOL_ENTRIES) if (existsSync(join(SHIPPED_DIR, name))) copyFileSync(join(SHIPPED_DIR, name), join(stray, name));
  mkdirSync(join(stray, "monitoring"));
  assert.deepEqual(unclassifiedEntries({ shippedDir: stray, projectUnitsDir: null }), []);
  copyFileSync(join(SHIPPED_DIR, "otel-receiver.service.in"), join(stray, "stray-otel.service.in"));
  assert.deepEqual(unclassifiedEntries({ shippedDir: stray, projectUnitsDir: null }).map((finding) => finding.unit), ["stray-otel.service.in"]);
});

testEach("#4071: installed as the tool, the OTel receiver's unit runs its program from the tool and takes no configurable address", [
  { name: "runs from the tool", check: (installed: string) => assert.match(installed, /^WorkingDirectory=\/tool$/m) },
  { name: "the program", check: (installed: string) => assert.match(installed, /^ExecStart=%h\/\.local\/bin\/node src\/trace\/otel-receiver\.ts$/m) },
  { name: "no address", check: (installed: string) => assert.doesNotMatch(installed, /--host|0\.0\.0\.0/, "no address is configurable from the unit") },
], (testCase) => {
  assert.match(renderedUnit("otel-receiver.service.in"), /^ExecStart=%h\/\.local\/bin\/node packages\/agent-org\/src\/trace\/otel-receiver\.ts$/m, "POSITIVE CONTROL: the shipped form is the one the tool form rewrites");
  testCase.check(installedAsTool("otel-receiver.service.in"));
});

const cloneHost = (clones: Record<string, string> | undefined) => ({ ...homeHostConfig(), home: "/h", ...(clones === undefined ? {} : { clones }) } as never);
const CLONES = { "agent-org": "/r/agent-org", toolchain: "/r/toolchain" };

test("#3702: a declared clone with no trusted table is a finding naming the clone, and the remedy edits nothing", () => {
  const host = cloneHost(CLONES);
  const readCodexConfig = () => trustingEvery(["/r/agent-org", "/r/other"]);
  const [finding, ...rest] = codexTrustDrift({ host, readCodexConfig });
  assert.deepEqual(rest, [], "only the clone without an entry");
  assert.equal(finding?.unit, "/r/toolchain");
  assert.equal(finding.problem, "CLONE NOT TRUSTED BY CODEX");
  assert.equal(finding.manualFix, true, "the grant is a ruling, so `host:install` is not offered as the fix");
  assert.match(finding.detail, /\[projects\."\/r\/toolchain"\]/, "it names the exact table to add");
  assert.match(finding.detail, /edits nothing/);
  assert.deepEqual(codexTrustDrift({ host, readCodexConfig: () => trustingEvery(["/r/agent-org", "/r/toolchain"]) }), []);
});

test("#3702: `trust_level` counts only inside the clone's own table, and only when it is \"trusted\"", () => {
  const host = cloneHost({ toolchain: "/r/toolchain" });
  const drift = (text: string) => codexTrustDrift({ host, readCodexConfig: () => text }).length;
  assert.equal(drift('[projects."/r/toolchain"]\ntrust_level = "untrusted"\n'), 1, "a table that says untrusted is not trust");
  assert.equal(drift('[projects."/r/toolchain"]\nother = 1\n[projects."/r/else"]\ntrust_level = "trusted"\n'), 1, "a neighbour's line is not this clone's");
  assert.equal(drift('[projects."/r/toolchain/sub"]\ntrust_level = "trusted"\n'), 1, "a child path is not the clone: nothing wider");
  assert.equal(drift('trust_level = "trusted"\n[projects."/r/toolchain"]\n'), 1, "a line above the table is not inside it");
  assert.equal(drift("[projects.'/r/toolchain']  # added by hand\ntrust_level = 'trusted' # ruled\n"), 0, "single quotes and trailing comments are TOML too");
  assert.deepEqual([...codexTrustedProjects(trustingEvery(["/a", "/b"]))], ["/a", "/b"]);
});

test("#3702: an absent or unreadable config says which, and no `clones` means nothing to check", () => {
  const host = cloneHost({ toolchain: "/r/toolchain" });
  const refuse = (code: string) => () => { throw Object.assign(new Error("boom"), { code }); };
  const [absent] = codexTrustDrift({ host, readCodexConfig: refuse("ENOENT") });
  assert.match(absent?.detail ?? "", /it does not exist/, "absent is a finding, not 'trusts everything'");
  const [unreadable] = codexTrustDrift({ host, readCodexConfig: refuse("EACCES") });
  assert.match(unreadable?.detail ?? "", /could not be read \(boom\)/, "unreadable is a finding that says it does not know");
  assert.deepEqual(codexTrustDrift({ host: cloneHost(undefined), readCodexConfig: refuse("ENOENT") }), [], "no clones declared: nothing to trust");
});

test("#3702: `host:check` REPORTS an untrusted clone -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  const host = { ...homeHostConfig(), clones: CLONES } as never;
  const flagged = (readCodexConfig: () => string) => hostUnitDrift({ ...clean, host, readCodexConfig }).filter((d) => d.problem === "CLONE NOT TRUSTED BY CODEX");
  assert.deepEqual(flagged(() => trustingEvery(Object.values(CLONES))), [], "CONTROL: every declared clone trusted reads clean");
  assert.deepEqual(flagged(() => "").map((d) => d.unit).sort(), Object.values(CLONES).sort(), "a config trusting nothing flags every declared clone");
});

test("#4437: `host:check` REPORTS a CLI and a daemon that disagree -- the check is wired in", () => {
  const clean = hostWithOneUnit("");
  const skewed = (cliVersion: string) => (program: string, args: string[]) => args[0] === "features" ? matchedCodex(program, args)
    : JSON.stringify({ status: "running", cliVersion, appServerVersion: "0.162.0", managedCodexPath: "/daemon/codex" });
  const flagged = (cliVersion: string) => hostUnitDrift({ ...clean, codexDrift: { run: skewed(cliVersion) } })
    .filter((d) => d.problem === "CODEX CLIENT AND DAEMON DISAGREE");
  assert.deepEqual(flagged("0.162.0"), [], "CONTROL: the pinned fixture, one build, reads clean");
  assert.equal(flagged("0.157.0").length, 1, "a CLI five releases behind its daemon is one finding");
  assert.match(flagged("0.157.0")[0].detail, /the CLI is 0\.157\.0 and the daemon it talks to is 0\.162\.0/);
});

test("#4823: the seats are the roster's standing entries minus ceo: not spare, not a family, and a name herdr could label", () => {
  const projectRoot = roster([
    { name: "ceo", role: "ceo" }, { name: "product-manager" }, { name: "orchestrator" }, { name: "liaison", persistent: true },
    { name: "worker-<n>", role: "engineer", spare: true, family: { prefix: "worker-", from: 4 } },
    { name: "reviewer", spare: true }, { name: "has space" }, { name: "a;rm" }, { role: "nameless" },
  ]);
  assert.deepEqual(autoMemorySeatLabels({ projectRoot }), ["product-manager", "orchestrator", "liaison"]);
});

test("#4823: a project that declares no roles has no seats ([]), and one whose declaration or roster cannot be read is NULL, which is not []", () => {
  const dir = tmpDir("claude-wrapper-");
  mkdirSync(join(dir, "none/.agent-org"), { recursive: true });
  writeFileSync(join(dir, "none/.agent-org/project.json"), JSON.stringify({ schema: 1 }));
  assert.deepEqual(autoMemorySeatLabels({ projectRoot: join(dir, "none") }), [], "the declaration is readable and has no `roles`: it says it has none");
  assert.equal(autoMemorySeatLabels({ projectRoot: join(dir, "absent") }), null, "no declaration at all is a reading that could not be made");
  const noRoster = roster([]);
  rmSync(join(noRoster, ".agent-org/roles/sessions.json"));
  assert.equal(autoMemorySeatLabels({ projectRoot: noRoster }), null, "roles are declared and the roster is not there");
  writeFileSync(join(noRoster, ".agent-org/roles/sessions.json"), "{ not json");
  assert.equal(autoMemorySeatLabels({ projectRoot: noRoster }), null, "malformed");
  assert.deepEqual(autoMemorySeatLabels({ projectRoot: roster([]) }), [], "the control: a roster that names no standing seat is empty, and readable");
});

test("#4823: an unreadable roster renders no wrapper, and the install refuses rather than write one that switches nobody", () => {
  const dir = tmpDir("claude-wrapper-");
  const deps = { host: { ...homeHostConfig(), binDir: join(dir, "bin") }, projectRoot: join(dir, "absent") };
  assert.equal(shippedScriptText("claude", deps as never), null);
  assert.throws(() => hostIdentityInstall({ ...deps, scriptDir: join(dir, "bin"), seatDir: join(dir, "seat"), workersDir: join(dir, "w"), leadsDir: join(dir, "l"),
    out: () => {} } as never), /shipped copy could not be read/);
});

/**
 * A host whose directories are temp directories, with the credential helper already right, since `hostIdentityDrift` reads that person's dotfile and a fixture that is wrong there would carry a finding into every test.
 *
 * @param projectRoot the project whose roster the wrapper is rendered from
 */
function where(projectRoot = roster([{ name: "ceo" }, { name: "product-manager" }, { name: "liaison" }])) {
  const root = tmpDir("claude-wrapper-");
  const binDir = join(root, "bin");
  const gitConfigPath = join(root, "gitconfig");
  writeFileSync(gitConfigPath, `[credential "https://github.com"]\n\thelper = \n\thelper = !${binDir}/gh auth git-credential\n`);
  return { host: { ...homeHostConfig(), binDir }, projectRoot, scriptDir: binDir, seatDir: join(root, "seat"), workersDir: join(root, "workers"),
    leadsDir: join(root, "leads"), gitConfigPath, out: () => {} };
}

/**
 * A project root whose declaration names `.agent-org/roles` and whose roster holds the given entries: what `roleBriefPath` resolves, not a path handed in.
 *
 * @param live the entries the roster lists as live
 */
function roster(live: object[]): string {
  const root = tmpDir("claude-wrapper-");
  mkdirSync(join(root, ".agent-org/roles"), { recursive: true });
  writeFileSync(join(root, ".agent-org/project.json"), JSON.stringify({ roles: { dir: ".agent-org/roles" } }));
  writeFileSync(join(root, ".agent-org/roles/sessions.json"), JSON.stringify({ live, retired: [] }));
  return root;
}

test("#4823: the wrapper is shipped by the tool and rendered with the host's binDir and the roster's seats, no placeholder left", () => {
  assert.ok(TOOL_ENTRIES.includes("claude"));
  assert.ok(existsSync(join(SHIPPED_DIR, "claude")));
  const deps = where();
  const text = shippedScriptText("claude", deps as never);
  assert.ok(text !== null && !text.includes("@@"), "a placeholder no value fills would have been refused");
  assert.ok(text.includes(`REAL=\${A11Y_CLAUDE_REAL:-${deps.host.binDir}/claude}`));
  assert.ok(text.includes("SEATS=${A11Y_CLAUDE_SEATS:-product-manager liaison}"));
});

test("#4823: `host:install` writes the rendered wrapper, executable, into seatDir; `host:check` is clean, then DIVERGED, then NOT INSTALLED", () => {
  const deps = where();
  hostIdentityInstall(deps as never);
  const target = join(deps.seatDir, "claude");
  assert.equal(readFileSync(target, "utf8"), shippedScriptText("claude", deps as never));
  assert.ok((statSync(target).mode & 0o111) === 0o111);
  const claude = (found: { unit: string, problem: string }[]) => found.filter((f) => f.unit === target);
  assert.deepEqual(hostIdentityDrift(deps as never), [], "the control: the installed host reads clean");
  writeFileSync(target, "#!/bin/sh\nexec /bin/true\n");
  assert.deepEqual(claude(hostIdentityDrift(deps as never)).map((f) => f.problem), ["DIVERGED"]);
  rmSync(target);
  assert.deepEqual(claude(hostIdentityDrift(deps as never)).map((f) => f.problem), ["NOT INSTALLED"]);
});

test("#4823: a roster that moves is a DIVERGED wrapper, since the seat list is baked into the file", () => {
  const deps = where();
  hostIdentityInstall(deps as never);
  const moved = { ...deps, projectRoot: roster([{ name: "product-manager" }, { name: "liaison" }, { name: "newcomer" }]) };
  assert.deepEqual(hostIdentityDrift(moved as never).map((f) => f.problem), ["DIVERGED"]);
});

test("#4823: a caller that moved scriptDir and named no seatDir is not made to own the real home's wrapper", () => {
  const { seatDir, ...fixture } = where();
  const labels = (d: object) => ownedIdentityFiles(d as never).map((f) => f.label);
  assert.ok(!labels(fixture).includes("claude seat wrapper"));
  assert.ok(labels({ ...fixture, seatDir }).includes("claude seat wrapper"), "the control: named, it is owned");
  const { scriptDir, ...production } = fixture;
  void scriptDir;
  assert.ok(ownedIdentityFiles(production as never).some((f) => f.label === "claude seat wrapper" && f.target.endsWith("/.opencode/bin/claude")),
    "the control: with nothing moved it is the real home's first PATH directory");
});

test("#4823: a pane that resolves claude to the symlink is reported; one that resolves to the wrapper is clean; one that could not be asked is said so", () => {
  const seatDir = "/h/.opencode/bin";
  assert.deepEqual(seatWrapperNotes({ seatDir, resolve: () => `${seatDir}/claude` }), []);
  const shadowed = seatWrapperNotes({ seatDir, resolve: () => "/h/.local/bin/claude" });
  assert.equal(shadowed.length, 1);
  assert.match(shadowed[0].detail, /resolves `claude` to \/h\/\.local\/bin\/claude/);
  const unknown = seatWrapperNotes({ seatDir, resolve: () => null });
  assert.equal(unknown.length, 1);
  assert.match(unknown[0].detail, /could not be asked/);
  assert.doesNotMatch(unknown[0].detail, /resolves `claude` to/);
});

function inSkillHome(body: (home: string) => void): void {
  body(tmpDir("row-review-skill-1268-"));
}
const skillHostOf = (home: string) => ({ host: { home } }) as unknown as Parameters<typeof rowReviewSkillPath>[0];
/**
 * Only the skill's own directory is placed; the rest of the host is the fixture's, which `hostUnitDrift` needs whole.
 *
 * @param home the home directory the skill is placed under
 */
const skillPlacedAt = (home: string) => ({ skillDir: join(home, ".codex", "skills", "row-review") });
const skillQuiet = { out: () => {} };

test("the shipped skill is the one the order names: its frontmatter says `row-review`, it has the three axes, and the licence is upstream's MIT", () => {
  const skill = readFileSync(join(ROW_REVIEW_SKILL_SOURCE, "SKILL.md"), "utf8");
  assert.match(skill, /^---\nname: row-review\ndescription: .+\n---\n/);
  for (const heading of ["## Axis 1: Spec", "## Axis 2: Tests and correctness", "## Axis 3: Standards", "## Verdict"]) assert.ok(skill.includes(heading), heading);
  assert.match(readFileSync(join(ROW_REVIEW_SKILL_SOURCE, "LICENSE"), "utf8"), /^MIT License\n\nCopyright \(c\) 2026 Matt Pocock/);
  assert.deepEqual([...ROW_REVIEW_SKILL_FILES], ["SKILL.md", "LICENSE"]);
});

test("the skill is read from where Codex reads it: under the host's home, `.codex/skills/row-review`", () => {
  assert.equal(rowReviewSkillPath({ host: { home: "/home/somebody" } } as never), "/home/somebody/.codex/skills/row-review");
});

test("`host:check`: NOT INSTALLED, then CURRENT after the install, then STALE when a file is edited or one is missing", () => {
  inSkillHome((home) => {
    const deps = skillHostOf(home);
    assert.equal(rowReviewSkillState(deps).state, "NOT INSTALLED");
    assert.equal(rowReviewSkillDrift(deps)[0].problem, "row-review skill NOT INSTALLED");
    assert.match(rowReviewSkillDrift(deps)[0].detail, /host:install/);

    const written = rowReviewSkillInstall({ ...deps, ...skillQuiet });
    assert.deepEqual(written.map((p) => p.slice(rowReviewSkillPath(deps).length + 1)), ["SKILL.md", "LICENSE"]);
    assert.equal(rowReviewSkillState(deps).state, "CURRENT");
    assert.deepEqual(rowReviewSkillDrift(deps), [], "the one-change control: CURRENT is no finding");
    for (const name of ROW_REVIEW_SKILL_FILES) assert.equal(readFileSync(join(rowReviewSkillPath(deps), name), "utf8"), readFileSync(join(ROW_REVIEW_SKILL_SOURCE, name), "utf8"));

    writeFileSync(join(rowReviewSkillPath(deps), "SKILL.md"), "an older skill\n");
    assert.deepEqual([rowReviewSkillState(deps).state, rowReviewSkillState(deps).differing], ["STALE", ["SKILL.md"]]);
    assert.equal(rowReviewSkillDrift(deps)[0].problem, "row-review skill STALE");

    rowReviewSkillInstall({ ...deps, ...skillQuiet });
    rmSync(join(rowReviewSkillPath(deps), "LICENSE"));
    assert.deepEqual([rowReviewSkillState(deps).state, rowReviewSkillState(deps).differing], ["STALE", ["LICENSE"]], "a half-installed skill is stale, not not-installed");
  });
});

test("`host:check`: a shipped copy that cannot be read is SOURCE UNREADABLE, never CURRENT and never STALE", () => {
  inSkillHome((home) => {
    const deps = { ...skillHostOf(home), source: join(home, "no-such-skill") };
    assert.equal(rowReviewSkillState(deps).state, "SOURCE UNREADABLE");
    assert.match(rowReviewSkillDrift(deps)[0].detail, /could not be read/);
    assert.throws(() => rowReviewSkillInstall({ ...deps, ...skillQuiet }), /cannot install the row-review skill/);
  });
});

test("`host:check` is WIRED to it: hostUnitDrift carries the finding and drops it once installed", () => {
  inSkillHome((home) => {
    const asked = { ...skillPlacedAt(home), systemctl: () => "LANG=C\n", shippedDir: home, installedDir: home };
    const mine = () => (hostUnitDrift(asked as never) as { unit: string; problem: string; }[]).filter((d) => d.unit === rowReviewSkillPath(asked as never));
    assert.deepEqual(mine().map((d) => d.problem), ["row-review skill NOT INSTALLED"]);
    rowReviewSkillInstall({ ...asked, ...skillQuiet });
    assert.deepEqual(mine(), []);
  });
});
