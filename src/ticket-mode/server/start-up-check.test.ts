/**
 * The child runs the host module's check, which these tests stub; what it finds is tested in packaging/gh-wrapper-guard.test.ts.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { checkGhWrapperAtStart } from "../server.ts";
import type { CheckRecord } from "./start-up-check.types.ts";

/** A host file that is not there, so these tests run the check whatever this machine's own host file declares. */
const hostPath = join(tmpdir(), "start-up-check-no-such-host.json");

test("A11-84: the start-up runs the host module's check in a child process, and a clean run says nothing", async () => {
  const said: string[] = [];
  const asked: string[] = [];
  await checkGhWrapperAtStart({ hostPath, err: (line) => { said.push(line); }, run: (program) => { asked.push(program); return { status: 0 }; } });
  assert.equal(asked.length, 1);
  assert.match(asked[0], /host-units\/gh-wrapper-and-notes\/wrapper-start-up\.ts".*\.then\(\(host\) => host\.startupGhWrapper\(\)\)/s, "the child loads the host module and runs its check");
  assert.equal(said.join(""), "", "the child logs its own findings, so a clean start adds nothing");
});

test("A11-84: a child that exits non-zero is an ERROR line, and the instance is not stopped: the check returns", async () => {
  const said: string[] = [];
  await assert.doesNotReject(checkGhWrapperAtStart({ hostPath, err: (line) => { said.push(line); }, run: () => ({ status: 1 }) }));
  assert.equal(said.join(""), "ERROR gh wrapper: cannot be checked (the check exited 1), so the instance does not know its App identity is in place\n");
});

test("A11-84: a child that cannot be started is an ERROR line, first line only, and the instance still starts", async () => {
  const said: string[] = [];
  await assert.doesNotReject(checkGhWrapperAtStart({ hostPath, err: (line) => { said.push(line); }, run: () => Promise.resolve({ status: null, error: new Error("spawn node ENOENT\nmore") }) }));
  assert.equal(said.join(""), "ERROR gh wrapper: cannot be checked (spawn node ENOENT), so the instance does not know its App identity is in place\n");
});

const TICKETS = { clones: {}, tickets: {} };

for (const [name, host] of [
  ["a ticket-only host with `projects` absent", TICKETS],
  ["a ticket-only host with `projects` empty", { ...TICKETS, projects: [] }],
  ["a bare host", { clones: {} }],
] as const) {
  test(`HEY-522: ${name} starts no check and logs nothing`, async () => {
    const { asked, said } = await checkedWith(JSON.stringify(host));
    assert.equal(asked, 0);
    assert.equal(said, "");
  });
}

for (const [name, text] of [
  ["a host with a primary and projects", JSON.stringify({ ...TICKETS, primary: "a", projects: [{}] })],
  ["a host with projects and no primary", JSON.stringify({ ...TICKETS, projects: [{}] })],
  ["a host file that is not there", undefined],
  ["a host file that is not JSON", "{"],
] as const) {
  test(`HEY-522: ${name} is still checked, and a failed check is still an ERROR line`, async () => {
    const { asked, said } = await checkedWith(text);
    assert.equal(asked, 1);
    assert.match(said, /^ERROR gh wrapper: cannot be checked \(the check exited 1\)/);
  });
}

/** How many programs the check ran, each of them failing, and what it wrote, for a host file holding `text`; with no `text`, for a file that is not there. */
async function checkedWith(text: string | undefined): Promise<CheckRecord> {
  const directory = mkdtempSync(join(tmpdir(), "start-up-check-"));
  try {
    return await checkedIn(directory, text);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function checkedIn(directory: string, text: string | undefined): Promise<CheckRecord> {
  const ownHostPath = join(directory, "host.json");
  if (text !== undefined) writeFileSync(ownHostPath, text);
  const record = { asked: 0, said: "" };
  await checkGhWrapperAtStart({ hostPath: ownHostPath, err: (line) => { record.said += line; }, run: () => { record.asked += 1; return { status: 1 }; } });
  return record;
}
