/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import "../host-units-project.ts";

import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { after, test } from "node:test";

import { lastModelIn } from "../../host-units/gh-wrapper-and-notes.ts";
import { modelEffortDrift, permissionModeDrift } from "../../host-units/session-drift/host-settings-drift.ts";
import { sessionModelDrift } from "../../host-units/session-drift/session-and-seat-drift.ts";
import { hostUnitDrift } from "../../host-units/unit-drift/installed-unit-drift.ts";
import { hostProbes } from "../../lib/stand-ins/host-probes.test.support.ts";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import { CLAUDE_EFFORTS, DECLARED_CLAUDE_MODELS, HAIKU_MODEL_ID, HAIKU_TIER_LABEL, PROFILES } from "../../worker-profile.ts";
import { answered, hostWithOneUnit, inTemporaryDirectory, keys, rosterSeats, sessionsDirectory, settings, tierRows, withEffort } from "./host-units-fixture.ts";
import type { EffortSetting } from "./index.types.ts";
import type { SessionProfile } from "./session-model-drift.types.ts";

after(standInForFile(hostProbes));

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

const assertDeclaredAtLeast = (alias: string, rank: number) => {
  const declared = (DECLARED_CLAUDE_MODELS as Record<string, EffortSetting>)[alias];
  assert.ok(declared, `PROFILES runs \`${alias}\` and DECLARED_CLAUDE_MODELS does not declare it`);
  assert.ok(CLAUDE_EFFORTS.includes(declared.effortLevel),
    "a declared effort outside the vocabulary would rank -1 and make every host entry compare as satisfying it");
  assert.ok(CLAUDE_EFFORTS.indexOf(declared.effortLevel) >= rank,
    `${alias} is declared at ${declared.effortLevel}, below an effort a PROFILES cause asks for`);
};

test("#2783: the declaration is tied to PROFILES -- every claude alias the org runs is declared, at the highest effort asked", () => {
  const asked = new Map<string, number>();
  for (const profile of Object.values(PROFILES) as SessionProfile[]) {
    if (profile.kind !== "claude") continue;
    asked.set(profile.model, Math.max(asked.get(profile.model) ?? -1, CLAUDE_EFFORTS.indexOf(profile.effort)));
  }
  assert.ok(asked.size > 0, "the population is not empty: PROFILES has claude causes");
  for (const [alias, rank] of asked) assertDeclaredAtLeast(alias, rank);
});

test("#2783: hostUnitDrift carries it -- a host with the permission posture but no effort entry has the finding", () => {
  const host = hostWithOneUnit("");
  const clean = hostUnitDrift(host).filter((d) => /EFFORT/.test(d.problem));
  assert.deepEqual(clean, [], "SATISFIED_SETTINGS satisfies it");
  writeFileSync(host.settingsPath, '{"permissions":{"defaultMode":"bypassPermissions"}}');
  assert.deepEqual(hostUnitDrift(host).filter((d) => /EFFORT/.test(d.problem)).map((d) => d.problem),
    ["EFFORT NOT SET FOR claude-sonnet-5-5"]);
});

test("#2783: lastModelIn reads the LAST assistant answer, ignores <synthetic>, and survives a record cut in half", () => {
  const text = ["}, cut mid-record", answered("claude-sonnet-5"), '{"type":"user","message":{"role":"user"}}',
    answered("claude-sonnet-5-5"), answered("<synthetic>"), '{"type":"last-prompt"}', '{"half":'].join("\n");
  assert.equal(lastModelIn(text), "claude-sonnet-5-5", "the newest real model, not the first and not the placeholder");
  assert.equal(lastModelIn('{"type":"user"}\n'), null, "no answer is null, never a guess");
});

test("#2783: a session on the declared model is clean; one still on the OLD model is the finding, with its remedy", () => {
  inTemporaryDirectory(() => sessionsDirectory({
    "-home-agent-repos-a11y-witness/aaa.jsonl": `${answered("claude-sonnet-5-5")}\n`,
    "-home-agent-repos-a11y-witness/bbb.jsonl": `${answered("claude-sonnet-5")}\n`,
    "-home-agent-repos-wt-2783/ccc.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  }), (projectsDirectory) => {
    const sessions = [
      { name: "ceo", cwd: "/home/agent/repos/a11y-witness", sessionId: "aaa" },
      { name: "product-manager", cwd: "/home/agent/repos/a11y-witness", sessionId: "bbb" },
      { name: "worker-2783", cwd: "/home/agent/repos/wt-2783", sessionId: "ccc" },
    ];
    const drift = sessionModelDrift({ sessions, projectsDir: projectsDirectory, seatModels: rosterSeats({}), rowLabels: () => [] });
    assert.deepEqual(drift.map((d) => d.unit), ["session product-manager"],
      "only the resumed one; the transcript directory is the cwd with `/` and `.` turned into `-`");
    assert.equal(drift[0].problem, "SESSION ON AN UNDECLARED MODEL");
    assert.match(drift[0].detail, /`claude-sonnet-5`/, "it names what it found");
    assert.match(drift[0].detail, /\/model <alias>/, "and the in-place remedy");
    assert.match(drift[0].detail, /cannot switch/, "and says it only reads");
  });
});

test("#4457: a worker on a tier:haiku row is expected on Haiku -- Haiku is clean, Sonnet is the finding naming the row and both ids", () => {
  inTemporaryDirectory(() => sessionsDirectory({
    "-wt-11/h.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-wt-12/s.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  }), (projectsDirectory) => {
    const sessions = [{ name: "worker-11", cwd: "/wt-11", sessionId: "h" },
      { name: "worker-12", cwd: "/wt-12", sessionId: "s" }];
    const rowLabels = tierRows({ 11: [HAIKU_TIER_LABEL], 12: [HAIKU_TIER_LABEL] });
    const drift = sessionModelDrift({ sessions, projectsDir: projectsDirectory, seatModels: rosterSeats({}), rowLabels, ...keys });
    assert.deepEqual(drift.map((d) => d.unit), ["session worker-12"], "Haiku on a Haiku row raises nothing; Sonnet on it does");
    assert.match(drift[0].detail, /row #12/, "it names the row");
    assert.match(drift[0].detail, /`claude-sonnet-5-5`/, "and what it found");
    assert.match(drift[0].detail, new RegExp(`\`${HAIKU_MODEL_ID}\``), "and what the tier expects");
    assert.doesNotMatch(drift[0].detail, /\/model <alias>/, "and does not send the reader to put a Haiku-tier worker on Sonnet");
  });
});

/**
 * Runs one session on Haiku under the given name, so the cases differ only by that name.
 *
 * @param name the session's name, which decides whether it is a worker
 * @param extra overrides for the other inputs of `sessionModelDrift`, such as `trackerKeys` or `rowLabels`
 */
const onHaiku = (name: string, extra: Partial<Parameters<typeof sessionModelDrift>[0]> = {}) => {
  const projectsDirectory = sessionsDirectory({ "-x/s.jsonl": `${answered(HAIKU_MODEL_ID)}\n` });
  try {
    return sessionModelDrift({ sessions: [{ name, cwd: "/x", sessionId: "s" }], projectsDir: projectsDirectory, seatModels: rosterSeats({}), rowLabels: () => ["in-progress"], ...keys, ...extra });
  } finally { rmSync(projectsDirectory, { recursive: true, force: true }); }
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
  inTemporaryDirectory(() => sessionsDirectory({ "-x/s.jsonl": `${answered(HAIKU_MODEL_ID)}\n` }), (projectsDirectory) => {
    const run = (name: string) => sessionModelDrift({ sessions: [{ name, cwd: "/x", sessionId: "s" }], projectsDir: projectsDirectory, seatModels: rosterSeats({}), rowLabels: () => ["in-progress"] }).length;
    assert.deepEqual({ plainWorker: run("worker-4918"), seat: run("orchestrator") }, { plainWorker: 0, seat: 1 });
  });
});
