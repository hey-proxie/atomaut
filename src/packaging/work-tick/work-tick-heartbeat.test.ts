// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * The tick's heartbeat over fake trackers and the fake code host: the variable and the standing comment, in every declared repository.
 */
import { afterEach, test } from "node:test";
import type { Restore } from "../../index.types.ts";
import type { TestStep, TextSink, TrackerRef } from "./work-tick-heartbeat.types.ts";
import assert from "node:assert/strict";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import { HEARTBEAT_COMMENT_ID, heartbeatCommentBody, writeHeartbeat } from "../../work-tick-program.ts";

afterEach(() => forgetActivation());

/**
 * `writeHeartbeat` over fake trackers and the fake code host: every write it makes, and every line it says on stderr. The standing comment is a comment of the code host (id `HEARTBEAT_COMMENT_ID`): the tick edits it, never creates it.
 * @param trackers the declared trackers, each with its key and repository
 * @param refuse the repositories whose writes the code host refuses
 */
function heartbeatTo(trackers: TrackerRef[], refuse: string[] = []) {
  const host = createFakeCodeHost();
  const standing = fakeRow(host.rowsWorld, 1);
  standing.comments.push({ id: HEARTBEAT_COMMENT_ID, body: "the standing comment", createdAt: new Date(host.rowsWorld.now()).toISOString() });
  host.rowsWorld.rows.set(1, standing);
  for (const repository of refuse) {
    for (const operation of ["writeHeartbeatVariable", "editComment"]) host.rowsWorld.failures.set(`${operation} ${repository}`, Object.assign(new Error("boom"), { stderr: "gh: HTTP 403" }));
  }
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  const said: string[] = [];
  withStderrTo((text) => { said.push(text); }, () => writeHeartbeat(1_700_000_000_000, () => trackers));
  const calls = watched.calls.filter(({ op }) => op === "writeHeartbeatVariable" || op === "editComment").map(({ op, request }) => `${op} ${request.repo}`);
  return { calls, said, audit: host.rowsWorld.tail.audit, standingBody: standing.comments[0]!.body };
}

function withStderrTo(say: TextSink, action: TestStep): void {
  const restore = redirectStderr(say);
  try {
    action();
  } finally {
    restore();
  }
}

function redirectStderr(say: TextSink): Restore {
  const write = process.stderr.write.bind(process.stderr);
  process.stderr.write = ((chunk: string) => { say(chunk); return true; }) as typeof process.stderr.write;
  return () => {
    process.stderr.write = write;
  };
}

const HOME = { key: "", repo: "a11ign/a11ign" };
const ORG = { key: "agent-org", repo: "a11ign/agent-org" };
const variableOf = (repository: string) => `writeHeartbeatVariable ${repository}`;
const commentOf = (repository: string) => `editComment ${repository}`;

test("#4080 CONTROL: with ONE declared tracker the heartbeat is the two writes it always was, the variable then the standing comment, both to that repository", () => {
  const { calls, said, audit, standingBody } = heartbeatTo([HOME]);
  assert.deepEqual(calls, [variableOf(HOME.repo), commentOf(HOME.repo)]);
  assert.deepEqual(said, []);
  assert.equal(audit.variables.get(`${HOME.repo}/GATE_LAST_TICK`), "1700000000000", "the variable holds the completion's own epoch milliseconds");
  assert.equal(standingBody, heartbeatCommentBody(1_700_000_000_000), "and the standing comment its body");
});

test("#4080: with TWO declared trackers the variable is written to BOTH repositories, and the standing comment to the first only (its id is an object of that repository)", () => {
  const { calls } = heartbeatTo([HOME, ORG]);
  assert.deepEqual(calls, [variableOf(HOME.repo), commentOf(HOME.repo), variableOf(ORG.repo)]);
});

test("#4080: a refusal on the SECOND tracker is a line naming that repository and the first tracker's writes are made; a refusal on the first does not stop the second", () => {
  const second = heartbeatTo([HOME, ORG], [ORG.repo]);
  assert.deepEqual(second.calls, [variableOf(HOME.repo), commentOf(HOME.repo), variableOf(ORG.repo)]);
  assert.equal(second.said.length, 1);
  assert.match(second.said[0], new RegExp(`HEARTBEAT NOT WRITTEN to ${ORG.repo} variable GATE_LAST_TICK: gh: HTTP 403`));
  const first = heartbeatTo([HOME, ORG], [HOME.repo]);
  assert.ok(first.calls.includes(variableOf(ORG.repo)), "the second tracker is written although the first refused");
  assert.equal(first.said.filter((line) => line.includes(HOME.repo)).length, 2, "the variable and the comment each say they were refused, naming the first repository");
});
