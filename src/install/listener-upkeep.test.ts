// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the service manager, its files and every step of the update and of onboard are stand-ins; no program is started
/** HEY-374: the listener is loaded only where messaging is set. The update and `onboard` unload a loaded one on a Mac with none. */
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { listenerWanted } from "../messaging/listener-wanted.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { onboard } from "./onboard.ts";
import { onboardWorld, KEY, options } from "./onboard/onboard-world-fixture.ts";
import { listenerPlist, switchListenerWith } from "./listener-switch.ts";
import { keepListener } from "./listener-upkeep.ts";
import { unitFor } from "./service.ts";
import type { UpdateDependencies } from "./update/index.types.ts";
import { runUpkeep } from "./update/upkeep.ts";
import { stubServices } from "./update/update-fixture.ts";
import { listenerWiring } from "./update/wiring.ts";
import type { ListenerReach } from "./listener-upkeep.types.ts";
import assert from "node:assert/strict";

const BARE = { schema: 1, clones: {} };
const VOICE = { clones: { app: "/tmp/app" }, tickets: { messaging: { provider: "voice" } } };

/** A machine of `platform` with the listener's plist, its host file holding `host`, and a `launchctl` that says the job is `loaded`. */
function machine(host: unknown, { loaded = true, platform = "darwin" as "darwin" | "linux" } = {}) {
  const home = temporaryDirectory("listener-upkeep-");
  const stub = stubServices(home, {}, platform);
  stub.files.set(join(home, ".atomaut", "host.json"), JSON.stringify(host));
  if (platform === "darwin") stub.files.set(unitFor("listener", stub.services).path, "<plist/>");
  const services = { ...stub.services, run: (file: string, arguments_: string[]) => {
    stub.calls.push([file, ...arguments_].join(" "));
    return { status: !loaded && arguments_[0] === "print" ? 113 : 0, stdout: "", stderr: "" };
  } };
  const changes = () => stub.calls.filter((call) => / (bootout|disable|bootstrap|enable|kickstart) /.test(call));
  return { services, changes, home };
}

test("a loaded listener where no messaging is set is booted out and disabled, and said once", () => {
  const made = machine(BARE);
  const upkeep = keepListener(made.services);
  assert.deepEqual(made.changes().map((call) => call.split(" ", 2)[1]), ["bootout", "disable"]);
  assert.equal(upkeep.said.length, 1);
  assert.match(upkeep.said[0]!, /^unloaded the listener service: no messaging is set in .*host\.json\./);
  assert.deepEqual(upkeep.failed, []);
});

test("a listener is left as it is with messaging on, unreadable, not loaded, or on Linux", () => {
  const unreadable = { clones: {}, tickets: { messaging: { provider: "no-such-provider" } } };
  for (const made of [machine(VOICE), machine(unreadable), machine(BARE, { loaded: false }), machine(BARE, { platform: "linux" })]) {
    assert.deepEqual(keepListener(made.services), { said: [], failed: [] });
    assert.deepEqual(made.changes(), []);
  }
});

test("listenerWanted reads the primary project's messaging key on a project host, from its settings folder", () => {
  const home = temporaryDirectory("listener-wanted-");
  const hostPath = join(home, "host.json");
  const wanted = (declaration: object | null) => {
    const settings = join(home, "settings");
    mkdirSync(join(settings, ".agent-org"), { recursive: true });
    writeFileSync(join(settings, ".agent-org", "project.json"), declaration === null ? "{ not json" : JSON.stringify(declaration));
    writeFileSync(hostPath, JSON.stringify({ primary: "app", projects: [{ id: "app", checkout: join(home, "app"), settings }] }));
    return listenerWanted({ hostPath, home });
  };
  assert.equal(wanted({ messaging: { provider: "voice" } }), "on");
  assert.equal(wanted({ messaging: { provider: "voice", enabled: false } }), "off");
  assert.equal(wanted({}), "off");
  assert.equal(wanted(null), "unknown");
  assert.equal(listenerWanted({ hostPath: join(home, "absent.json"), home }), "unknown");
});

const quiet = () => ({ said: [], failed: [] });
/** How many services had started each time an onboard run reached the listener step; `start` is false for `--no-start`. */
async function reachedOn({ start }: ListenerReach): Promise<number[]> {
  const { deps, repo, stored, started } = onboardWorld();
  stored.set("keychain:agent-org-linear", KEY);
  const reached: number[] = [];
  await onboard(options({ repos: [repo], keychain: "agent-org-linear", start }), { ...deps, keepListener: () => { reached.push(started.length); return quiet(); } });
  return reached;
}

test("an update's upkeep reaches the listener step, and says what it unloaded", () => {
  const made = machine(BARE);
  const said: string[] = [];
  const dependencies = {
    upkeep: () => [], conventions: quiet, hostInstall: quiet, herdr: () => ({ ...quiet(), newFailures: 0 }), watchdog: quiet, runsSlice: quiet,
    listener: listenerWiring(made.services).listener, restarts: quiet, out: { log: (line: string) => { said.push(line); }, error: (line: string) => { said.push(line); } },
  } as unknown as UpdateDependencies;
  runUpkeep(dependencies);
  assert.equal(said.filter((line) => line.startsWith("atomaut update: unloaded the listener service")).length, 1, said.join("\n"));
});

test("an onboard run reaches the listener step after the services start, and not with --no-start", async () => {
  const reached = await reachedOn({ start: true });
  assert.equal(reached.length, 1);
  assert.ok(reached[0]! > 0, "services had started");
  assert.deepEqual(await reachedOn({ start: false }), []);
});

test("the switch looks for the plist the service writes", () => {
  const { services, home } = machine(BARE);
  assert.equal(listenerPlist(home), unitFor("listener", services).path);
});

test("the live switch runs atomaut only on a Mac, and stops nothing that is not registered", async () => {
  const ran: string[] = [];
  const runAtomaut = async (arguments_: readonly string[]) => { ran.push(arguments_.join(" ")); return { ok: true, said: "" }; };
  await switchListenerWith({ platform: "linux", registered: () => true, runAtomaut })("start");
  await switchListenerWith({ platform: "darwin", registered: () => false, runAtomaut })("stop");
  assert.deepEqual(ran, []);
  await switchListenerWith({ platform: "darwin", registered: () => false, runAtomaut })("start");
  await switchListenerWith({ platform: "darwin", registered: () => true, runAtomaut })("stop");
  assert.deepEqual(ran, ["start listener", "stop listener"]);
});
