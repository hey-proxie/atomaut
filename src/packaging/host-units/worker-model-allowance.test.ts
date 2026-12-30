/**
 * Nothing here spawns `gh` or reaches the network: every reader is injected, and the real reads are of the tool's own `host/` directory, a fixture project and a two-commit repository built in a temp directory. A checkout that changes under the test, or whose history depth someone else chose, is never read.
 */

import "../host-units-project.ts";

import assert from "node:assert/strict";
import { test } from "node:test";

import { liveClaudeSessions, sessionModelNotes } from "../../host-units/gh-wrapper-and-notes.ts";
import { permissionModeDrift } from "../../host-units/session-drift/host-settings-drift.ts";
import { sessionModelDrift } from "../../host-units/session-drift/session-and-seat-drift.ts";
import { hostUnitDrift } from "../../host-units/unit-drift/installed-unit-drift.ts";
import { testEach } from "../../lib/test-each.ts";
import { HAIKU_MODEL_ID, HAIKU_TIER_LABEL } from "../../worker-profile.ts";
import { answered, inTemporaryDirectory, keys, NO_SYSTEMD, rosterSeats, sessionsDirectory, settings, tierRows } from "./host-units-fixture.ts";

testEach("agent-org#795: a worker on a model NEITHER the org nor the router names is still the finding, and it says the router's Haiku is allowed", [
  { name: "names what it found", check: (detail: string) => assert.match(detail, /`claude-sonnet-5`/, "it names what it found") },
  { name: "the org's model", check: (detail: string) => assert.match(detail, /the org declares `claude-sonnet-5-5`/, "and the org's model") },
  { name: "the router's Haiku", check: (detail: string) => assert.match(detail, new RegExp(`may also be on \`${HAIKU_MODEL_ID}\``), "and that the router's Haiku is not what it is reporting") },
  { name: "the in-place remedy", check: (detail: string) => assert.match(detail, /\/model <alias>/, "and keeps the in-place remedy") },
], (testCase) => {
  inTemporaryDirectory(() => sessionsDirectory({ "-x/o.jsonl": `${answered("claude-sonnet-5")}\n` }), (projectsDirectory) => {
    const assertSessionFinding = (name: string) => {
      const drift = sessionModelDrift({ sessions: [{ name, cwd: "/x", sessionId: "o" }], projectsDir: projectsDirectory, seatModels: rosterSeats({}), rowLabels: () => ["in-progress"], ...keys });
      assert.deepEqual(drift.map((d) => d.unit), [`session ${name}`]);
      testCase.check(drift[0].detail);
    };
    for (const name of ["worker-agent-org-791", "worker-4918"]) assertSessionFinding(name);
  });
});

test("#4457: a worker on an UNLABELLED row or one that cannot be read is judged on its start (agent-org#795), not on a label it does not carry", () => {
  inTemporaryDirectory(() => sessionsDirectory({
    "-wt-13/a.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-wt-14/b.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-wt-15/c.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  }), (projectsDirectory) => {
    const sessions = [{ name: "worker-13", cwd: "/wt-13", sessionId: "a" }, { name: "worker-14", cwd: "/wt-14", sessionId: "b" },
      { name: "worker-15", cwd: "/wt-15", sessionId: "c" }];
    const drift = sessionModelDrift({ sessions, projectsDir: projectsDirectory, seatModels: rosterSeats({}), ...keys,
      rowLabels: tierRows({ 13: ["in-progress"], 14: null, 15: ["in-progress"] }) });
    assert.deepEqual(drift, [], "Haiku on a plain row and on an unreadable one is a router start, and Sonnet on a plain row is clean");
  });
});

test("#4457: a session that is not a worker is never looked up, whatever the lookup would say", () => {
  inTemporaryDirectory(() => sessionsDirectory({ "-x/ceo.jsonl": `${answered(HAIKU_MODEL_ID)}\n` }), (projectsDirectory) => {
    const asked: number[] = [];
    const drift = sessionModelDrift({ sessions: [{ name: "ceo", cwd: "/x", sessionId: "ceo" }], projectsDir: projectsDirectory, seatModels: rosterSeats({}), ...keys,
      rowLabels: (row) => { asked.push(row); return [HAIKU_TIER_LABEL]; } });
    assert.deepEqual(drift.map((d) => d.unit), ["session ceo"], "a standing seat on Haiku is drift");
    assert.deepEqual(asked, [], "no row was read for it");
  });
});

testEach("#4762: a seat on the model its roster entry declares is clean; one on another is the finding, naming the roster and a remedy that keeps the declaration", [
  { name: "names the roster", check: (detail: string) => assert.match(detail, /its roster entry declares `claude-haiku-5-5`/, "it names the roster as the source") },
  { name: "what it found", check: (detail: string) => assert.match(detail, /`claude-sonnet-5-5`/, "and what it found") },
  { name: "the declared model", check: (detail: string) => assert.match(detail, new RegExp(`/model ${HAIKU_MODEL_ID}`), "the remedy names the DECLARED model") },
  { name: "no bare placeholder", check: (detail: string) => assert.doesNotMatch(detail, /\/model (<alias>|sonnet)/, "and never Sonnet or a bare placeholder") },
  { name: "not the org's table", check: (detail: string) => assert.doesNotMatch(detail, /the org declares/, "the org's table is not the source for this seat") },
], (testCase) => {
  inTemporaryDirectory(() => sessionsDirectory({
    "-x/lh.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/ls.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  }), (projectsDirectory) => {
    const seatModels = rosterSeats({ liaison: HAIKU_MODEL_ID, scribe: HAIKU_MODEL_ID });
    const onHaiku = sessionModelDrift({ sessions: [{ name: "liaison", cwd: "/x", sessionId: "lh" }], projectsDir: projectsDirectory, seatModels });
    assert.deepEqual(onHaiku, [], "POSITIVE CONTROL: the declared model, which is NOT the org's Sonnet, raises nothing");
    const onSonnet = sessionModelDrift({ sessions: [{ name: "scribe", cwd: "/x", sessionId: "ls" }], projectsDir: projectsDirectory, seatModels });
    assert.deepEqual(onSonnet.map((d) => d.unit), ["session scribe"]);
    testCase.check(onSonnet[0].detail);
  });
});

test("#4762: a seat declaring nothing, a worker and an unreadable roster are judged as before", () => {
  inTemporaryDirectory(() => sessionsDirectory({
    "-x/c.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/w.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/o.jsonl": `${answered("claude-sonnet-5-5")}\n`,
  }), (projectsDirectory) => {
    const sessions = [{ name: "ceo", cwd: "/x", sessionId: "c" }, { name: "worker-7", cwd: "/x", sessionId: "w" }, { name: "liaison", cwd: "/x", sessionId: "o" }];
    const rowLabels = tierRows({ 7: [HAIKU_TIER_LABEL] });
    const declares = sessionModelDrift({ sessions, projectsDir: projectsDirectory, rowLabels, ...keys, seatModels: rosterSeats({ liaison: HAIKU_MODEL_ID }) });
    assert.deepEqual(declares.map((d) => d.unit), ["session ceo", "session liaison"],
      "ceo declares nothing so Haiku is drift; the tier worker is still expected on Haiku; liaison declared Haiku and is on Sonnet");
    assert.match(declares[0].detail, /\/model <alias>/, "the undeclared seat keeps the org remedy");
    const unreadable = sessionModelDrift({ sessions, projectsDir: projectsDirectory, rowLabels, ...keys, seatModels: rosterSeats(null) });
    assert.deepEqual(unreadable.map((d) => d.unit), ["session ceo"], "an unreadable roster declares nothing: Sonnet is clean, as before");
  });
});

test("#4762: a declared ALIAS resolves to the id the org names for it, a context suffix is dropped, and one it cannot resolve is not a finding", () => {
  inTemporaryDirectory(() => sessionsDirectory({
    "-x/a.jsonl": `${answered("claude-sonnet-5-5")}\n`,
    "-x/b.jsonl": `${answered(HAIKU_MODEL_ID)}\n`,
    "-x/c.jsonl": `${answered("claude-opus-5-5")}\n`,
  }), (projectsDirectory) => {
    const sessions = [{ name: "a", cwd: "/x", sessionId: "a" }, { name: "b", cwd: "/x", sessionId: "b" }, { name: "c", cwd: "/x", sessionId: "c" }];
    const clean = sessionModelDrift({ sessions, projectsDir: projectsDirectory, seatModels: rosterSeats({ a: "sonnet[1m]", b: "haiku", c: "opus[1m]" }) });
    assert.deepEqual(clean, [], "sonnet[1m] -> claude-sonnet-5-5 and haiku -> HAIKU_MODEL_ID match; opus has no id here, so it is not judged");
    const withSuffixed = [...sessions, { name: "d", cwd: "/x", sessionId: "b" }];
    const drifted = sessionModelDrift({ sessions: withSuffixed, projectsDir: projectsDirectory, seatModels: rosterSeats({ a: "haiku", b: "sonnet", c: "opus", d: "sonnet[1m]" }) });
    assert.deepEqual(drifted.map((d) => d.unit), ["session a", "session b", "session d"], "an alias is checked against ITS id, in both directions, suffixed or not");
    assert.match(drifted[0].detail, /declares `haiku` \(`claude-haiku-5-5`\)[\s\S]*\/model haiku/, "the alias is shown with the id it stands for, and is the remedy");
  });
});

test("#2783: a session with no answer yet is a NOTE, never a finding and never silently clean", () => {
  inTemporaryDirectory(() => sessionsDirectory({ "-home-agent-repos-a11y-witness/fresh.jsonl": '{"type":"mode"}\n' }), (projectsDirectory) => {
    const sessions = [{ name: "orchestrator", cwd: "/home/agent/repos/a11y-witness", sessionId: "fresh" },
      { name: "no-file", cwd: "/home/agent/repos/a11y-witness", sessionId: "missing" }];
    assert.deepEqual(sessionModelDrift({ sessions, projectsDir: projectsDirectory, seatModels: rosterSeats({}) }), [],
      "the gate wakes a session on any finding, and 'has not answered yet' is nothing to wake anybody for");
    assert.deepEqual(sessionModelNotes({ sessions, projectsDir: projectsDirectory }).map((n) => [n.unit, n.problem]),
      [["session orchestrator", "MODEL UNKNOWN"], ["session no-file", "MODEL UNKNOWN"]]);
  });
});

test("#2783: only the TAIL of a transcript is read, so a multi-megabyte one costs a bounded read", () => {
  const filler = `${JSON.stringify({ type: "user", pad: "x".repeat(1000) })}\n`.repeat(600);
  inTemporaryDirectory(() => sessionsDirectory({
    "-home-agent-repos-a11y-witness/big.jsonl": `${answered("claude-sonnet-5")}\n${filler}${answered("claude-sonnet-5-5")}\n`,
  }), (projectsDirectory) => {
    const sessions = [{ name: "ceo", cwd: "/home/agent/repos/a11y-witness", sessionId: "big" }];
    assert.deepEqual(sessionModelDrift({ sessions, projectsDir: projectsDirectory, seatModels: rosterSeats({}) }), [], "the newest answer wins across the real file read");
  });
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
