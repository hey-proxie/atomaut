import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { present } from "../../lib/present.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { walkImports } from "./import-walk.test.support.ts";

const CHECKOUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
/** A synchronous spawn: one in a module the request thread runs holds every request on that thread again. */
const SYNC_SPAWN = /\b(?:spawnSync|execFileSync|execSync)\s*\(/;

/** The reached modules that spawn synchronously, each with why no read on the request thread runs it. Paths from the checkout's root. */
const MODULE_EXCEPTIONS: Readonly<Record<string, string>> = {
  "src/plugins/programs/real-seams.ts": "`realExec` is the `exec` handed to plugins: the request thread's tracker reads over `fetch`, and the Plugins read loads the enabled plugins without running a program (their checks run in child processes)",
  "plugins/linear/key.ts": "the Linear key is read once, as the tracker is activated, before the request thread listens",
  "src/ticket-mode/plugin-settings/plugin-contract.ts": "`onPathDefault` runs `sh -c command -v` and `agentOrgVersionDefault` runs `git`: the request thread hands the Plugins and Settings reads its own, which read the disk and the release the board thread read at start",
  "src/lib/versions/tool-version.ts": "`gitIn` runs `git` for the tool's version: the request thread hands the Plugins read the version the board thread read at start",
  "src/project/project-config.ts": "its `git rev-parse` runs when it is first imported, which the Settings read does once, on a host with a project; it is not imported at start, since an instance that starts no reviewer loads none of the reviewer gate's modules",
};

/** The import edges the walk does not follow, `from -> to`, each with why nothing past it runs on the request thread. */
const EDGE_EXCEPTIONS: Readonly<Record<string, string>> = {
  "src/ticket-mode/request-thread.ts -> src/plugins/handed-to-plugins/reviewing-gate.ts": "the reviewer gate's helpers (`gateHelpers`), handed to a reviewer plugin and called only by a review it runs, which only the board thread's pool starts; the gate's own modules load only when one is asked for",
  "src/plugins/health-report/check-child-program.ts -> src/plugins/handed-to-plugins/reviewing-gate.ts": "the same helpers, handed to the deps of the checks the Plugins read runs in a child process; the gate's own modules load only when a reviewer asks for them, and none does on that thread",
  "src/plugins/management/cli/outgoing.ts -> src/plugins/handed-to-plugins/reviewing-gate.ts": "the same helpers, handed to the deps of the `plugin` commands, whose read loads no reviewer; the gate's own modules load only when a reviewer asks for them, and none does on that thread",
  "src/messaging/providers/plugin.ts -> src/plugins/handed-to-plugins/reviewing-gate.ts": "the same helpers, handed to the deps of a messaging plugin, which reviews nothing; the gate's own modules load only when a reviewer asks for them, and none does on that thread",
};

/** The page service's synchronous spawns: its file, each call's text, and why it holds no request. */
const PAGE_SERVICE = "src/ticket-mode/ui-server.ts";
const PAGE_SERVICE_SPAWNS: Readonly<Record<string, string>> = {
  "execFileSync(\"open\", [url])": "once, as the page service starts listening, on darwin only: it opens the board in the person's browser",
};

const read = (file: string): string | null => (existsSync(join(CHECKOUT, file)) ? readFileSync(join(CHECKOUT, file), "utf8") : null);
/**
 * The modules reached from `from`. The walk sees only static imports, so the request thread's runtime ledger (`/api/health`'s `requestThreadSyncCalls`, which `request-thread-load.test.ts` holds to 0) counts the synchronous calls it misses.
 * @param from the modules the walk starts from
 */
const walk = (from: readonly string[]) => walkImports(from, { read, cuts: EDGE_EXCEPTIONS });

const doesSpawnSynchronously = (file: string): boolean => SYNC_SPAWN.test(readFileSync(join(CHECKOUT, file), "utf8"));

/** The request thread, and the entry module of each bundled tracker plugin, which it activates. */
function seeds(): string[] {
  const trackers = defaultCatalog().plugins.filter((plugin) => plugin.concern === "tracker" && plugin.dir !== null && plugin.entry !== null);
  return ["src/ticket-mode/request-thread.ts", ...trackers.map((plugin) => relative(CHECKOUT, join(present(plugin.dir, "the directory of a tracker plugin"), present(plugin.entry, "the entry module of a tracker plugin"))))];
}

test("no module the request thread runs spawns synchronously, but those listed with their reason", () => {
  const { reached } = walk(seeds());
  assert.ok(reached.has("src/ticket-mode/read-routes.ts") && reached.has("plugins/linear/index.ts"), `the walk reaches the reads and the tracker: ${reached.size} modules`);
  const spawning = [...reached].filter(doesSpawnSynchronously).toSorted(compareCodeUnits);
  assert.deepEqual(spawning.filter((file) => !Object.hasOwn(MODULE_EXCEPTIONS, file)), [], "a module the request thread runs spawns synchronously: make the call asynchronous, or hand the request thread what it reads");
  assert.deepEqual(Object.keys(MODULE_EXCEPTIONS).filter((file) => !spawning.includes(file)), [], "an exception that no longer holds: the module is not reached, or spawns nothing synchronously");
});

test("every edge the walk does not follow is still an import, so its reason still says something", () => {
  assert.deepEqual(Object.keys(EDGE_EXCEPTIONS).filter((edge) => !walk(seeds()).cut.has(edge)), [], "an edge exception the request thread's imports no longer make");
});

test("the page service's only synchronous spawn opens the browser as it starts", () => {
  const text = readFileSync(join(CHECKOUT, PAGE_SERVICE), "utf8");
  const calls = text.split("\n").filter((line) => SYNC_SPAWN.test(line)).map((line) => /\b(?:spawnSync|execFileSync|execSync)\([^)]*\)/.exec(line)?.[0] ?? line.trim());
  assert.deepEqual(calls, Object.keys(PAGE_SERVICE_SPAWNS));
});
