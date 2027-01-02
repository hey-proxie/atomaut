/** HEY-487: the board the instance makes gives its runs their memory folder and holds those folders to their limits. The host's shared memory is a directory, and its sizes are stated. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { userInfo } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { closedAfter, socketStateDirectory, until } from "../jobserver/desk.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { startAgent } from "../pool-start/agent-pane-start.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { activateForReview } from "../review-command.ts";
import { fakeHost, inHerdr } from "../run-scope/scope-fixture.ts";
import { activeWithReviewing, boardDependenciesOf } from "../server/instance.ts";
import type { ActivationSeams } from "../server/instance.types.ts";
import type { Activation, ActivationStandIn, InstanceParts, ReviewerScoping, ReviewersPlace, ReviewersRemembered, ReviewersScoped } from "./board-runs.test.types.ts";

const TMPFS = 0x01_02_19_94;
const GIB = 1024 ** 3;

/** The board's dependencies as the instance makes them, on a host whose shared memory is under `root` and whose every entry there measures `entryBytes`. */
function instanceOn(entryBytes: number) {
  process.env[RUNS_CGROUP_ENV] = temporaryDirectory("instance-slice-");
  const root = temporaryDirectory("instance-memory-");
  const stateDirectory = socketStateDirectory();
  const settings = { stateDir: stateDirectory, clones: {}, planner: null, fleetCommand: [] };
  const plugins = { active: { exposure: () => undefined }, reviewerHeads: new Map(), reviewerSeen: new Map() };
  const around = {
    load: { look: async () => [], noteSetAside: () => {}, view: () => ({ share: null }) },
    served: { read: () => ({}) },
    live: { thread: null },
    board: () => ({ pool: {}, store: { get: () => emptyQueue(1) } }),
    memoryHost: {
      place: { root, uid: userInfo().uid, filesystemType: () => TMPFS, access: () => {}, temporaryBase: "/home/a/tmp", accountTemporaryBase: "/home/a/tmp" },
      bytesUnder: async () => entryBytes,
    },
  };
  const made = boardDependenciesOf(...([settings, plugins, around] as unknown as InstanceParts));
  closedAfter(() => made.jobserver.close());
  return { ...made, base: join(root, `atomaut-${userInfo().uid}`), stateDirectory };
}

test("HEY-487: a run started by the instance's board gets its memory folder and the preload", async () => {
  const { boardDeps, base, stateDirectory } = instanceOn(0);
  const made = poolFixture({ privateTmpBase: temporaryDirectory("board-run-tmp-") });
  const folder = temporaryDirectory("board-run-folder-");
  await startAgent(newPoolContext(made.store, { ...made.deps({}), memory: present(boardDeps.poolDeps, "the pool dependencies of the board").memory }), { name: "writer-1", folder, dir: folder }, { env: {}, tail: [], what: "the new-ticket run" });
  const create = present(made.herdr.calls.find((commandArguments) => commandArguments.includes("create")), "the herdr call that creates the run");
  assert.ok(create.includes(`ATOMAUT_MEMORY_FOLDER=${join(base, "run-t-writer-1")}`), create.join(" "));
  assert.ok(create.some((argument) => argument.startsWith("NODE_OPTIONS=") && argument.includes(`--require=${join(stateDirectory, "preloads", "memory-folder-")}`)), create.join(" "));
  assert.ok(existsSync(join(base, "run-t-writer-1")));
});

test("HEY-487: a look of the instance's pressure guard removes what an over-size memory folder holds", async () => {
  const { jobserver, base } = instanceOn(3 * GIB);
  const entry = join(base, "run-t-HEY-1", "large");
  mkdirSync(entry, { recursive: true });
  await jobserver.tick();
  await until(() => !existsSync(entry));
  assert.equal(existsSync(entry), false);
});

/**
 * The memory folders' place that the reviewers of an activation are given.
 * @param activation activates the plugins, with a stand-in for their activation
 */
async function reviewersPlace(activation: Activation) {
  const root = temporaryDirectory("instance-memory-");
  const stateDirectory = socketStateDirectory();
  const given: (ReviewersPlace | undefined)[] = [];
  const seams = {
    activate: (async (_providers, _catalog, { deps }) => {
      given.push(deps.reviewing.board().memoryFolders);
      return { codeHost: () => null, reviewer: () => null };
    }) satisfies ActivationStandIn,
    memoryHost: { place: { root, uid: userInfo().uid, filesystemType: () => TMPFS, access: () => {}, temporaryBase: "/home/a/tmp", accountTemporaryBase: "/home/a/tmp" } },
  } as unknown as ActivationSeams;
  await activation({ stateDir: stateDirectory, clones: {}, herdrSession: "s", providers: {}, pick: {} } as never, seams);
  return { place: given[0], base: join(root, `atomaut-${userInfo().uid}`), stateDirectory };
}

test("HEY-487: a host whose memory cannot be used is said by the board once, not also as its reviewers are set up", async () => {
  const said: string[] = [];
  const write = process.stderr.write.bind(process.stderr);
  after(() => { process.stderr.write = write; });
  process.stderr.write = (line: string | Uint8Array) => { said.push(String(line)); return true; };
  const stateDirectory = socketStateDirectory();
  const seams = { activate: async () => ({ codeHost: () => null, reviewer: () => null }), memoryHost: { place: { root: temporaryDirectory("instance-memory-"), filesystemType: () => 0 } } } as unknown as ActivationSeams;
  await activeWithReviewing({ stateDir: stateDirectory, clones: {}, herdrSession: "s", providers: {}, pick: {} } as never, { heads: new Map(), seen: new Map() }, seams);
  process.stderr.write = write;
  assert.deepEqual(said.filter((line) => line.includes("no memory folders")), []);
});

test("HEY-487: the board's reviewing helpers are given what the board remembers of its reviewers", async () => {
  const [heads, seen] = [new Map<string, string>(), new Map<string, number>()];
  const given: unknown[] = [];
  const seams = { activate: (async (_providers, _catalog, { deps }) => {
    const board = deps.reviewing.board() as ReviewersRemembered;
    given.push(board.heads, board.seen);
    return { codeHost: () => null, reviewer: () => null };
  }) satisfies ActivationStandIn, memoryHost: { place: { root: "/nowhere/shm" } } } as unknown as ActivationSeams;
  await activeWithReviewing({ stateDir: socketStateDirectory(), clones: {}, herdrSession: "s", providers: {}, pick: {} } as never, { heads, seen }, seams);
  assert.ok(given[0] === heads && given[1] === seen);
});

const ACTIVATIONS: readonly (readonly [string, Activation])[] = [
  ["the board's", (settings, seams) => activeWithReviewing(settings, { heads: new Map(), seen: new Map() }, seams)],
  ["ticket:review's", (settings, seams) => activateForReview(settings, { heads: new Map(), seen: new Map() } as never, { ...seams, originRun: async () => ({ status: 1, stdout: "" }) })],
];

for (const [name, activation] of ACTIVATIONS) {
  test(`HEY-487: ${name} reviewers are given the memory folders' place`, async () => {
    const { place, base, stateDirectory } = await reviewersPlace(activation);
    assert.equal(place?.base, base);
    assert.ok(place?.preload.startsWith(join(stateDirectory, "preloads", "memory-folder-")), place?.preload);
  });
}

for (const [name, activation] of ACTIVATIONS) {
  test(`HEY-553: ${name} reviewers are given what puts their pane in its scope`, async () => {
    const shell = 4000;
    const host = fakeHost({ [shell]: inHerdr() });
    const given: (ReviewerScoping | undefined)[] = [];
    const seams = {
      activate: (async (_providers, _catalog, { deps }) => {
        given.push((deps.reviewing.board() as ReviewersScoped).scopePane);
        return { codeHost: () => null, reviewer: () => null };
      }) satisfies ActivationStandIn,
      memoryHost: { place: { root: "/nowhere/shm" } },
      runScopes: host.seams,
      herdrCall: async () => JSON.stringify({ result: { process_info: { shell_pid: shell } } }),
    } as unknown as ActivationSeams;
    await activation({ stateDir: socketStateDirectory(), clones: {}, herdrSession: "s", providers: {}, pick: {} } as never, seams);
    await given[0]?.("reviewer-7", "w7:p1");
    assert.match(present(host.processes[shell], "the reviewer's shell").cgroup, /\/agent-org-run-reviewer_7-\d+\.scope$/);
  });
}
