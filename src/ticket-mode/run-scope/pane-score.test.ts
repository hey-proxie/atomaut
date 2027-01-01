/** HEY-673: in a memory-limited scope a command made for itself, the raise keeps the order the command set */
import assert from "node:assert/strict";
import { test } from "node:test";

import { raiseTree, scopeShell } from "./scope.ts";
import type { ScopeSeams } from "./scope.types.ts";
import { fakeHost, inHerdr } from "./scope-fixture.ts";

const RUN = { unit: "agent-org-run-HEY_673", at: 100, shellPid: 10, session: "board" };
const USER = "/user.slice/app.slice";
const RUNS = "/user.slice/agent-org-runs.slice";
const OWN_SCOPE = `${USER}/run-u7.scope`;
const LIMIT = "2147483648\n";

/** The score after a raise of a process at `score` in `cgroup`, whose `memory.max` reads as `limits` says. */
async function raisedScore(cgroup: string, score: number, limits: Readonly<Record<string, string>>): Promise<number> {
  const host = fakeHost({ 10: { cgroup, score, children: [] } });
  await raiseTree(withLimits(host.seams, limits), 10);
  return host.processes[10].score;
}

/** `seams` on which the `memory.max` of each cgroup in `limits` reads as given, and that of any other cannot be read. */
function withLimits(seams: ScopeSeams, limits: Readonly<Record<string, string>>): ScopeSeams {
  const byFile = new Map(Object.entries(limits).map(([cgroup, text]) => [`/sys/fs/cgroup${cgroup}/memory.max`, text]));
  return {
    ...seams,
    read: (path) => {
      if (!path.endsWith("/memory.max")) return seams.read(path);
      const text = byFile.get(path);
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
  };
}

test("HEY-673: a process at 200 in a command's own limited scope keeps it through a run's minute pass", async () => {
  const shell = { cgroup: `${RUNS}/agent-org-run-HEY_673-100.scope`, score: 500, children: [11] };
  const host = fakeHost({ 10: shell, 11: { cgroup: OWN_SCOPE, score: 200, children: [12] }, 12: { ...inHerdr(), score: 200 } });
  assert.equal(await scopeShell(withLimits(host.seams, { [OWN_SCOPE]: LIMIT }), RUN), null);
  assert.equal(host.processes[11].score, 200);
  assert.equal(host.processes[12].score, 500, "a process under it that is in no such scope is still raised");
});

test("HEY-673: a process at 200 in a command's own limited scope keeps it through a raise of the tree", async () => {
  assert.equal(await raisedScore(OWN_SCOPE, 200, { [OWN_SCOPE]: LIMIT }), 200);
});

test("HEY-673: in a command's own limited scope 200 is the floor, and no score is lowered", async () => {
  const limits = { [OWN_SCOPE]: LIMIT };
  assert.equal(await raisedScore(OWN_SCOPE, 0, limits), 200);
  assert.equal(await raisedScore(OWN_SCOPE, 300, limits), 300);
  assert.equal(await raisedScore(OWN_SCOPE, 500, limits), 500);
});

test("HEY-673: a process is still raised to 500 in a scope with no limit, or whose limit cannot be read", async () => {
  assert.equal(await raisedScore(OWN_SCOPE, 200, { [OWN_SCOPE]: "max\n" }), 500);
  assert.equal(await raisedScore(OWN_SCOPE, 200, {}), 500);
});

test("HEY-673: a process is still raised to 500 in the board's own limited scopes and in a limited group that is no scope", async () => {
  const cgroups = [
    `${RUNS}/agent-org-run-HEY_673-100.scope/commands`,
    `${RUNS}/agent-org-run-reviewer_HEY_673-100.scope`,
    `${RUNS}/agent-org-run-HEY_673-cmd-1798000000000123.scope`,
    `${RUNS}/agent-org-run-HEY_673-bare-100.scope`,
    `${USER}/some.service`,
  ];
  for (const cgroup of cgroups) assert.equal(await raisedScore(cgroup, 200, { [cgroup]: LIMIT }), 500, cgroup);
});

test("HEY-673: a process whose cgroup cannot be read is raised to 500", async () => {
  const host = fakeHost({ 10: { cgroup: OWN_SCOPE, score: 200, children: [] } });
  const unread = (path: string): string => {
    if (path.endsWith("/cgroup")) throw new Error("EACCES");
    return host.seams.read(path);
  };
  await raiseTree({ ...host.seams, read: unread }, 10);
  assert.equal(host.processes[10].score, 500);
});

test("HEY-673: a process at the floor of its own limited scope is not written to", async () => {
  const host = fakeHost({ 10: { cgroup: OWN_SCOPE, score: 200, children: [] } });
  const written: string[] = [];
  const seams = withLimits(host.seams, { [OWN_SCOPE]: LIMIT });
  await raiseTree({ ...seams, write: (path) => void written.push(path) }, 10);
  assert.deepEqual(written, []);
});

test("HEY-673: the limit is not read for a process that is already at 500", async () => {
  const host = fakeHost({ 10: { cgroup: OWN_SCOPE, score: 500, children: [] } });
  const read: string[] = [];
  await raiseTree({ ...host.seams, read: (path) => (read.push(path), host.seams.read(path)) }, 10);
  assert.deepEqual(read.filter((path) => path.endsWith("/cgroup") || path.endsWith("/memory.max")), []);
});
