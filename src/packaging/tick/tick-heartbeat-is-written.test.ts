// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh

/**
 * Nothing here may reach the network or the real `gh`: the tick runs from a temporary `src/`, with PATH pointing at one directory holding a `gh` stub.
 * Node strips the types itself, so no enum, namespace or parameter property may be used in this file.
 */

/**
 * a11ign/a11ign#3880: the gate's last COMPLETION is written to one GitHub object (the Actions variable `GATE_LAST_TICK`), so the control plane (#3851)
 * can read it without an ssh into the agents host. The write is the file's sibling and inherits its meaning: a tick that reached the end of `main()`.
 * a11ign/a11ign#3896: the same completion is also written to one standing COMMENT, because the control plane's token has no scopes and GitHub refuses it the
 * variable; the comment's `updated_at` is what a tokenless reader takes.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { homeProjectDeclaration } from "../../project/project-config.ts";
import { EXIT, HEARTBEAT_COMMENT_ID, HEARTBEAT_COMMENT_MARKER, HEARTBEAT_ACTIONS_NAME, heartbeatCommentBody, writeHeartbeat } from "../../work-tick-program.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { completionPath } from "../../lib/state-files/tick-completion.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import type { TestBody } from "../../lib/stand-ins/environment-fixture.types.ts";
import type { Restore } from "../suite-slots/suite-slot-hold.types.ts";
import type { LaysTickFolder } from "./tick-heartbeat-is-written.types.ts";
import { tickHere, type TickAnswers } from "../../work-tick-cost/tick-in-process.test.support.ts";

afterEach(() => forgetActivation());

const TRACKERS = homeProjectDeclaration().tracker.map((tracker) => tracker.repo);
const TRACKER = TRACKERS[0];
/**
 * Every declared tracker gets its variable written, and the standing comment goes to the first tracker alone, so the write count follows the project's declaration.
 */
const WRITES = TRACKERS.length + 1;
const STANDING = "the standing comment";

/**
 * One tick in this process against that host.
 * @param answers what the gate and `wake` answer
 * @param prepare lays anything in the tick's folder before it starts
 */
function runTick(answers: TickAnswers = {}, prepare: LaysTickFolder = () => undefined) {
  const world = hostWithStandingComment();
  const directory = temporaryDirectory("tick-heartbeat-");
  prepare(directory);
  const ran = tickHere(directory, { host: world.host, ...answers });
  return { ran, record: ran.record, ...world };
}

/** A code host that holds the standing comment the tick edits. */
function hostWithStandingComment() {
  const host = createFakeCodeHost();
  const row = fakeRow(host.rowsWorld, 1);
  row.comments.push({ id: HEARTBEAT_COMMENT_ID, body: STANDING, createdAt: new Date(host.rowsWorld.now()).toISOString() });
  host.rowsWorld.rows.set(1, row);
  return { host, comment: () => row.comments[0]!.body, variables: () => host.rowsWorld.calls.filter((call) => call.startsWith("writeHeartbeatVariable")) };
}

test("#3880: every exit a COMPLETED tick can have writes it -- the organisation waiting (ATTENTION) is not the gate crashing", () => {
  const attention = runTick({ gate: () => ({ status: 1 }), wake: () => ({ status: 1 }) });
  assert.equal(attention.ran.status, EXIT.ATTENTION, attention.ran.stderr);
  assert.equal(attention.variables().length, TRACKERS.length);
  assert.ok(attention.comment().startsWith(HEARTBEAT_COMMENT_MARKER), "and the comment");
  const cannotAsk = runTick({ gate: () => ({ status: 2 }) });
  assert.equal(cannotAsk.ran.status, EXIT.CANNOT_ASK, cannotAsk.ran.stderr);
  assert.equal(cannotAsk.variables().length, TRACKERS.length);
  assert.ok(cannotAsk.comment().startsWith(HEARTBEAT_COMMENT_MARKER));
});

const refused = () => Object.assign(new Error("refused"), { stderr: "gh: Resource not accessible (HTTP 403)" });

/**
 * A tick against a host that refuses the named operations.
 * @param operations the fake's operations that throw
 */
function refusingTick(...operations: string[]) {
  const world = hostWithStandingComment();
  for (const operation of operations) world.host.rowsWorld.failures.set(operation, refused());
  return { ...world, ran: tickHere(temporaryDirectory("tick-heartbeat-refused-"), { host: world.host }) };
}

test("#3880: a write that FAILS leaves the exit code unchanged and says one line on stderr naming the object", () => {
  const { ran } = refusingTick("writeHeartbeatVariable", "editComment");
  assert.equal(ran.status, EXIT.QUIET, "the tick did its work");
  assert.equal(ran.stderr.split("\n").filter((line) => /HEARTBEAT (COMMENT )?NOT WRITTEN/.test(line)).length, WRITES, "one attempt at each object, no retry");
  assert.ok(ran.record !== null, "the file is written regardless");
  const lines = ran.stderr.split("\n").filter((line) => line.includes("HEARTBEAT NOT WRITTEN"));
  assert.equal(lines.length, TRACKERS.length, ran.stderr);
  for (const [index, repository] of TRACKERS.entries()) {
    assert.ok(lines[index].includes(HEARTBEAT_ACTIONS_NAME) && lines[index].includes(repository), lines[index]);
    assert.ok(lines[index].includes("HTTP 403"), "it carries gh's own reason");
  }
});

test("#3896: a comment write that FAILS says HEARTBEAT COMMENT NOT WRITTEN once, leaves the exit unchanged, and the variable write still happened (positive control: a stub failing ONLY the comment call)", () => {
  const { ran, variables, comment } = refusingTick("editComment");
  assert.equal(ran.status, EXIT.QUIET, "the tick did its work");
  assert.ok(ran.record !== null, "the file is written regardless");
  assert.deepEqual(variables(), TRACKERS.map((repository) => `writeHeartbeatVariable ${repository}`), "every tracker's variable was still written");
  assert.equal(comment(), STANDING);
  const lines = ran.stderr.split("\n").filter((line) => line.includes("HEARTBEAT COMMENT NOT WRITTEN"));
  assert.equal(lines.length, 1, ran.stderr);
  assert.ok(lines[0].includes(String(HEARTBEAT_COMMENT_ID)) && lines[0].includes(TRACKER) && lines[0].includes("HTTP 403"), lines[0]);
  assert.equal(ran.stderr.split("\n").filter((line) => line.includes("HEARTBEAT NOT WRITTEN")).length, 0, "the variable write did not fail, so it says nothing");
});

test("#3896: two consecutive completions carry DIFFERENT bodies, each opening with the marker (an edit that changes nothing does not move `updated_at`, measured)", () => {
  const bodies = [1_000, 1_001].map((at) => heartbeatCommentBody(at));
  assert.notEqual(bodies[0], bodies[1]);
  assert.ok(bodies.every((body) => body.startsWith(`${HEARTBEAT_COMMENT_MARKER}\n`)));
  const host = createFakeCodeHost();
  const standing = fakeRow(host.rowsWorld, 1);
  standing.comments.push({ id: HEARTBEAT_COMMENT_ID, body: "the standing comment", createdAt: new Date(host.rowsWorld.now()).toISOString() });
  host.rowsWorld.rows.set(1, standing);
  substituteCodeHost(host);
  const sent: string[] = [];
  for (const at of [Date.now(), Date.now() + 1]) {
    writeHeartbeat(at, () => [{ repo: TRACKER }]);
    sent.push(standing.comments[0]!.body);
  }
  assert.equal(sent.length, 2);
  assert.notEqual(sent[0], sent[1]);
  assert.ok(sent.every((body) => body.startsWith(`${HEARTBEAT_COMMENT_MARKER}\n`)), "and the standing comment holds what was sent");
});

test("#3880: a completion record that could NOT be written leaves the heartbeat alone -- the off-host reader sees the stale value the file's reader sees", () => {
  const { ran, variables, comment } = runTick({}, (directory) => mkdirSync(completionPath(join(directory, "ledger.jsonl"))));
  assert.equal(ran.status, EXIT.QUIET, "the tick did its work");
  assert.match(ran.stderr, /COMPLETION NOT RECORDED/);
  assert.deepEqual([variables(), comment()], [[], STANDING]);
});

test("#3880: the unit-level `writeHeartbeat` never throws, whatever the code host does", () => {
  const host = createFakeCodeHost();
  host.rowsWorld.failures.set("writeHeartbeatVariable", Object.assign(new Error("boom"), { stderr: "gh: nope" }));
  host.rowsWorld.failures.set("editComment", Object.assign(new Error("boom"), { stderr: "gh: nope" }));
  substituteCodeHost(host);
  const written = captureStderr(() => assert.doesNotThrow(() => writeHeartbeat(1, () => TRACKERS.map((repository) => ({ repo: repository })))));
  assert.equal(written.length, WRITES, "one line per object, the comment is attempted though the variable failed, and a refusal on one tracker stops no other write");
  assert.match(written[0], new RegExp(`HEARTBEAT NOT WRITTEN to ${TRACKER} variable ${HEARTBEAT_ACTIONS_NAME}: gh: nope`));
  assert.match(written[1], new RegExp(`HEARTBEAT COMMENT NOT WRITTEN to ${TRACKER} comment ${HEARTBEAT_COMMENT_ID}: gh: nope`));
  for (const [index, repository] of TRACKERS.slice(1).entries()) {
    assert.match(written[2 + index], new RegExp(`HEARTBEAT NOT WRITTEN to ${repository} variable ${HEARTBEAT_ACTIONS_NAME}: gh: nope`));
  }
});

function captureStderr(body: TestBody): string[] {
  const written: string[] = [];
  runThenRestore(body, redirectStderr(written));
  return written;
}

function redirectStderr(written: string[]): Restore {
  const realWrite = process.stderr.write;
  process.stderr.write = ((text: string) => { written.push(text); return true; }) as typeof process.stderr.write;
  return () => { process.stderr.write = realWrite; };
}

function runThenRestore(body: TestBody, restore: Restore) {
  try {
    body();
  } finally {
    restore();
  }
}

