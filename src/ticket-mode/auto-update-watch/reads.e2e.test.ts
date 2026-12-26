// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary home, with a stand-in service manager; no unit of this machine is asked about or changed
/** HEY-280: the board starts the auto-update of 2026-12-19 again, against a real laid host and the stand-in `systemctl` it starts */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { COMMANDS } from "../../commands.ts";
import { UPDATER_NAMES, unitFor, UPDATER } from "../../install/service.ts";
import type { RunResult, ServiceDependencies } from "../../install/service.ts";
import { cutShortHost } from "../../install/update/update-cut-short-fixture.ts";
import type { OldHost } from "../../install/update/update-cut-short-fixture.ts";
import { readUpdateStatus, updatesOffPath, updateStatusPath } from "../../install/update/update-safety.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { loadSignals } from "../board-signals/store.ts";
import { startAutoUpdate, updaterState } from "./reads.ts";
import { syncAutoUpdate } from "./sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/**
 * The machine of the laid `host`, and its stand-in service manager.
 * @param host the host of 2026-12-19
 */
function machineOf(host: OldHost) {
  const dependencies: ServiceDependencies = { platform: "linux", uid: 501, user: "me", commands: COMMANDS, read: () => null, write: refused, run: refused, env: environmentOf(host), home: host.home, node: process.execPath, toolRoot: process.cwd(), exists: existsSync };
  const call = (_file: string, arguments_: readonly string[]) => new Promise<RunResult>((done) => {
    execFile("systemctl", [...arguments_], { env: environmentOf(host), encoding: "utf8" }, (error, stdout, stderr) => done({ status: error === null ? 0 : Number(error.code), stdout, stderr }));
  });
  return { deps: dependencies, call };
}

/**
 * What a process needs to act on a laid host and on nothing of this machine.
 * @param host the host it acts on
 */
const environmentOf = (host: OldHost): Record<string, string> =>
  ({ HOME: host.home, PATH: `${host.at("stand-in")}:/usr/bin:/bin`, ATOMAUT_HOME: host.at(".agent-org"), ATOMAUT_HOST: host.at(".agent-org", "host.json") });

const refused = (): never => { throw new Error("the board's thread runs and writes nothing here"); };

test("HEY-280: on the host of 2026-12-19 the board starts the auto-update once, which registers its timer and removes the old unit, and the item goes", { skip: process.platform !== "linux" }, async () => {
  const host = cutShortHost();
  const { deps, call } = machineOf(host);
  const stateDirectory = temporaryDirectory("auto-update-watch-");
  const results: (string | null)[] = [];
  const clock = { now: Date.parse("2026-12-19T15:45:00.000Z") };
  const autoUpdate = {
    startedAt: Date.parse("2026-12-19T15:30:36.000Z"), state: () => updaterState(deps, call), status: () => readUpdateStatus(updateStatusPath(deps.env, deps.home)),
    start: async () => { results.push(await startAutoUpdate(deps, environmentOf(host))); return results.at(-1) ?? null; },
  };
  const look = async () => {
    await syncAutoUpdate({ settings: { stateDir: stateDirectory }, now: () => clock.now, deps: { autoUpdate } } as unknown as PoolContext);
    return loadSignals(stateDirectory).map(({ target }) => target);
  };
  assert.deepEqual(await look(), ["auto-update:cut-short"]);
  assert.deepEqual(results, [null]);
  assert.ok(host.activeUnits().includes(UPDATER_NAMES.timer), host.activeUnits().join(" "));
  assert.deepEqual(host.unitFiles().filter((name) => name.includes(UPDATER)), ["atomaut-auto-update.service", "atomaut-auto-update.timer"]);
  assert.equal(existsSync(unitFor(UPDATER, deps).path), true);
  assert.equal(existsSync(updatesOffPath(deps.env, deps.home)), false);
  clock.now += 60_000;
  assert.deepEqual(await look(), []);
  assert.equal(results.length, 1);
});
