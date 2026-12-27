/** HEY-487: the board the instance makes gives its runs their memory folder and holds those folders to their limits. The host's shared memory is a directory, and its sizes are stated. */
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { RUNS_CGROUP_ENV } from "../host-memory/reading.ts";
import { closedAfter, socketStateDirectory, until } from "../jobserver/desk.test.support.ts";
import { newPoolContext } from "../pool/pool-context.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { startAgent } from "../pool-start/agent-pane-start.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { boardDependenciesOf } from "../server/instance.ts";
import type { InstanceParts } from "./board-runs.test.types.ts";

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
      place: { root, uid: process.getuid!(), filesystemType: () => TMPFS, access: () => {}, temporaryBase: "/home/a/tmp", accountTemporaryBase: "/home/a/tmp" },
      bytesUnder: async () => entryBytes,
    },
  };
  const made = boardDependenciesOf(...([settings, plugins, around] as unknown as InstanceParts));
  closedAfter(() => made.jobserver.close());
  return { ...made, base: join(root, `atomaut-${process.getuid!()}`), stateDirectory };
}

test("HEY-487: a run started by the instance's board gets its memory folder and the preload", async () => {
  const { boardDeps, base, stateDirectory } = instanceOn(0);
  const made = poolFixture({ privateTmpBase: temporaryDirectory("board-run-tmp-") });
  const folder = temporaryDirectory("board-run-folder-");
  await startAgent(newPoolContext(made.store, { ...made.deps({}), memory: boardDeps.poolDeps!.memory }), { name: "writer-1", folder, dir: folder }, { env: {}, tail: [], what: "the new-ticket run" });
  const create = made.herdr.calls.find((commandArguments) => commandArguments.includes("create"))!;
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
