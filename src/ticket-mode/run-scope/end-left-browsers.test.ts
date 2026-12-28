/**
 * HEY-294: the board stops the browser scopes a run left. Each case is the processes of a made-up host; what is stopped is what the fake `busctl` was asked to stop.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { logged } from "../pool-tracker/pool-blocker-cleared.test.support.ts";
import { endLeftBrowsers } from "./end-left-browsers.ts";
import type { BrowserBoardSetup } from "./end-left-browsers.types.ts";
import { endLeftProcesses } from "./end-left-processes.ts";
import type { ProcessSeams, ProcInfo } from "./end-left-processes.types.ts";
import type { ScopeSeams } from "./scope.types.ts";
import { fakeHost } from "./scope-fixture.ts";

const ROOT = "/w";
const TMP_BASE = "/t/runs";
const MEMORY_BASE = "/dev/shm/atomaut-1000";
const SCOPE = "app-org.chromium.Chromium-200.scope";
const CHROME = "app-com.google.Chrome-300.scope";

/** The process `pid` in the browser scope `group`, working in `cwd`: an orphan unless `over` says otherwise. */
const proc = (pid: number, cwd: string | null, over: Partial<ProcInfo> = {}): ProcInfo =>
  ({ pid, ppid: 1, started: pid * 10, startedMs: 1000, cwd, tty: false, orphan: true, group: SCOPE, ...over });

/** A browser of a run's worktree: its main process, which is an orphan, and a renderer under it. */
const inTree = (): ProcInfo[] => [proc(200, `${ROOT}/HEY-1/atomaut`), proc(201, "/", { ppid: 200, orphan: false })];

/** Assert that a Chrome working nowhere of the board's, with `cmdline`, is stopped and said to be of HEY-2. */
async function assertStoppedByDataDirectory(cmdline: string): Promise<void> {
  const made = board({ procs: [proc(300, "/", { group: CHROME })], cmdlines: { 300: cmdline } });
  const lines = await logged(async () => void (await afterPasses(made)));
  assert.deepEqual(made.stopped, [CHROME]);
  assert.deepEqual(lines, [`ticket:serve: ${CHROME}: stopped a leftover browser of HEY-2, 1 process\n`]);
}

/** What the board `made` stopped after `passes` passes. */
async function afterPasses(made: ReturnType<typeof board>, passes = 2): Promise<string[]> {
  for (let pass = 0; pass < passes; pass += 1) await endLeftBrowsers(made.ctx);
  return made.stopped;
}

/** A board over a made-up host of `procs` and their `cmdlines`, whose processes cannot be listed when `listFails` and whose panes cannot be read when `panesFail`, whose stops are refused for `refuse` or find the scope `gone`, and the scopes it was asked to stop. */
function board({ procs, cmdlines = {}, listFails = false, panesFail = false, refuse, gone = false }: BrowserBoardSetup) {
  const host = fakeHost({});
  const stopped: string[] = [];
  const scopes: ScopeSeams = {
    ...host.seams,
    scopes: async () => [],
    isLoaded: async () => !gone,
    busctl: async (commandArguments) => {
      if (!commandArguments.includes("StopUnit")) return;
      if (gone) throw new Error(`Call failed: Unit ${present(commandArguments.at(-2), "the unit name in the stop call")} not loaded.`);
      if (refuse !== undefined) throw new Error(refuse);
      stopped.push(present(commandArguments.at(-2), "the unit name in the stop call"));
    },
    read: (path) => {
      const text = cmdlines[Number(/^\/proc\/(\d+)\/cmdline$/.exec(path)?.[1])];
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
  };
  const seams: ProcessSeams = {
    list: async () => {
      if (listFails) throw new Error("no /proc");
      return procs;
    },
    signal: () => {},
    startOf: async () => null,
    later: () => {},
    ownPid: 100,
  };
  const herdrCall = async (): Promise<string> => {
    if (panesFail) throw new Error("herdr is not answering");
    return JSON.stringify({ result: { panes: [] } });
  };
  const context = { deps: { runScopes: scopes, strayProcesses: seams }, runTmpBase: TMP_BASE, memory: { base: MEMORY_BASE, preload: "/state/preload.cjs" }, settings: { stateDir: "/nonexistent-state", worktreeRoot: ROOT, herdrSession: "s" }, herdrCall, store: { get: () => ({ entries: [] }) } } as unknown as PoolContext;
  return { ctx: context, stopped, procs };
}

test("HEY-294: an orphan browser scope working in a worktree is stopped on the second pass, and the log names the run and how many processes it held", async () => {
  const made = board({ procs: inTree() });
  assert.deepEqual(await logged(() => endLeftBrowsers(made.ctx)), []);
  assert.deepEqual(made.stopped, []);
  assert.deepEqual(await logged(() => endLeftBrowsers(made.ctx)), [`ticket:serve: ${SCOPE}: stopped a leftover browser of HEY-1, 2 processes\n`]);
  assert.deepEqual(made.stopped, [SCOPE]);
});

test("HEY-486: a stop that finds the browser's scope gone logs nothing", async () => {
  const made = board({ procs: inTree(), gone: true });
  assert.deepEqual(await logged(async () => void (await afterPasses(made))), []);
});

test("HEY-486: a refused stop of a browser's scope is one line with the manager's error", async () => {
  const made = board({ procs: inTree(), refuse: "Access denied" });
  assert.deepEqual(await logged(async () => void (await afterPasses(made))), [`ticket:serve: ${SCOPE}: a leftover browser of HEY-1 was not stopped (Access denied)\n`]);
});

test("HEY-294: a browser known only by its --user-data-dir under the runs' TMPDIRs is stopped, whether its command line is NUL- or space-separated", async () => {
  for (const separator of ["\0", " "]) await assertStoppedByDataDirectory(["chrome", `--user-data-dir=${TMP_BASE}/run-t-HEY-2/profile`, "--headless"].join(separator));
});

test("HEY-294: a scope with a living parent, a person's browser and a scope that is no browser's are spared", async () => {
  const parented = [proc(200, `${ROOT}/HEY-1/a`, { ppid: 50, orphan: false })];
  const persons = [proc(300, "/home/me", { group: CHROME })];
  const other = [proc(400, `${ROOT}/HEY-1/a`, { group: "app-something-400.scope" })];
  const made = board({ procs: [...parented, ...persons, ...other], cmdlines: { 300: "chrome\0--user-data-dir=/home/me/.config/chrome\0" } });
  assert.deepEqual(await afterPasses(made, 3), []);
});

test("HEY-294: a browser seen only once, and one whose pid another process took, are spared", async () => {
  const once = board({ procs: inTree() });
  await endLeftBrowsers(once.ctx);
  once.procs.length = 0;
  await endLeftBrowsers(once.ctx);
  once.procs.push(...inTree());
  await endLeftBrowsers(once.ctx);
  assert.deepEqual(once.stopped, []);
  const taken = board({ procs: [proc(200, `${ROOT}/HEY-1/a`)] });
  await endLeftBrowsers(taken.ctx);
  taken.procs[0] = proc(200, `${ROOT}/HEY-1/a`, { started: 99_999 });
  await endLeftBrowsers(taken.ctx);
  assert.deepEqual(taken.stopped, []);
});

test("HEY-294: when the processes or a command line cannot be read, nothing is stopped and the log says why", async () => {
  const unlisted = board({ procs: inTree(), listFails: true });
  const lines = await logged(async () => void (await afterPasses(unlisted)));
  assert.deepEqual(unlisted.stopped, []);
  assert.match(lines[0], /leftover browser scopes were not checked \(no \/proc\); none was stopped/);
  const unread = board({ procs: [...inTree(), proc(300, "/", { group: CHROME })] });
  await logged(async () => void (await afterPasses(unread)));
  assert.deepEqual(unread.stopped, [], "the browser in the worktree is not stopped either");
});

test("HEY-294: the pass of finished runs stops them too, even when it cannot read the panes", async () => {
  const made = board({ procs: inTree(), panesFail: true });
  await logged(async () => {
    await endLeftProcesses(made.ctx);
    await endLeftProcesses(made.ctx);
  });
  assert.deepEqual(made.stopped, [SCOPE]);
});

test("HEY-294: a pass that keeps failing is said once, however many minutes pass", async () => {
  const made = board({ procs: inTree(), listFails: true });
  const lines = await logged(async () => {
    for (let pass = 0; pass < 3; pass += 1) await endLeftProcesses(made.ctx);
  });
  assert.equal(lines.filter((line) => line.includes("leftover browser scopes")).length, 1);
});

test("HEY-487: a browser whose profile is in a run's memory folder is stopped and named", async () => {
  await assertStoppedByDataDirectory(`chrome\0--user-data-dir=${MEMORY_BASE}/run-t-HEY-2/playwright_chromiumdev_profile-x\0--headless`);
});

test("HEY-487: a browser whose profile is in another user's memory folder, or elsewhere in /dev/shm, is left alone", async () => {
  for (const directory of ["/dev/shm/atomaut-1001/run-t-HEY-2/p", "/dev/shm/mine/p", `${MEMORY_BASE}/../atomaut-1001/run-t-HEY-2/p`]) {
    const made = board({ procs: [proc(300, "/", { group: CHROME })], cmdlines: { 300: `chrome\0--user-data-dir=${directory}\0` } });
    assert.deepEqual(await afterPasses(made), [], directory);
  }
});
