/**
 * The child runs the host module's check, which these tests stub; what it finds is tested in packaging/gh-wrapper-guard.test.ts.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkGhWrapperAtStart } from "../server.ts";

test("A11-84: the start-up runs the host module's check in a child process, and a clean run says nothing", async () => {
  const said: string[] = [];
  const asked: string[] = [];
  await checkGhWrapperAtStart({ err: (line) => { said.push(line); }, run: (program) => { asked.push(program); return { status: 0 }; } });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /host-units\/gh-wrapper-and-notes\.ts".*\.then\(\(host\) => host\.startupGhWrapper\(\)\)/s, "the child loads the host module and runs its check");
  assert.equal(said.join(""), "", "the child logs its own findings, so a clean start adds nothing");
});

test("A11-84: a child that exits non-zero is an ERROR line, and the instance is not stopped: the check returns", async () => {
  const said: string[] = [];
  await assert.doesNotReject(checkGhWrapperAtStart({ err: (line) => { said.push(line); }, run: () => ({ status: 1 }) }));
  assert.equal(said.join(""), "ERROR gh wrapper: cannot be checked (the check exited 1), so the instance does not know its App identity is in place\n");
});

test("A11-84: a child that cannot be started is an ERROR line, first line only, and the instance still starts", async () => {
  const said: string[] = [];
  await assert.doesNotReject(checkGhWrapperAtStart({ err: (line) => { said.push(line); }, run: () => Promise.resolve({ status: null, error: new Error("spawn node ENOENT\nmore") }) }));
  assert.equal(said.join(""), "ERROR gh wrapper: cannot be checked (spawn node ENOENT), so the instance does not know its App identity is in place\n");
});
