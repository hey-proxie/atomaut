/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { TERMINAL, execOf, dependencies, byName, HOST } from "./fake-machine-fixture.ts";
import { type TailscaleState, freshState, createTailscale } from "../../../plugins/tailscale/stub.ts";
import type { DoctorDeps as DoctorDependencies } from "./doctor-dependencies.types.ts";
import { test } from "node:test";
import { diagnose } from "./diagnose.ts";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { TAILSCALE_OPT_IN_ENV } from "../../plugins/real-seams.ts";
import { spawnSync } from "node:child_process";
import { runPlugin } from "../../plugins/cli.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import type { EnvironmentWork } from "./tailnet-rows.types.ts";

const checksFrom = async (dependencies: Parameters<typeof diagnose>[0]) => byName(await diagnose(dependencies));

const checksOf = async (over: Partial<DoctorDependencies> = {}) => await checksFrom(dependencies(over));

const SERVED_HOST = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { port: 4800, uiPort: 4801, linearKey: { keychain: "agent-org-linear" }, terminal: TERMINAL, serve: "tailscale" } });
const NAME = "agents.tail1234.ts.net";

/**
 * A Tailscale that holds this board's entries on 9443 and 9444 (to the page on 4801 and the terminal on 7318), with Funnel off for both.
 * @param over the fields of the fresh state to override, such as the backend
 */
const servingHere = (over: Partial<TailscaleState> = {}): TailscaleState => {
  const state = freshState(over);
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:4801" } } };
  state.web[`${NAME}:9444`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:7318" } } };
  return state;
};

/**
 * This machine served on the tailnet: the Tailscale plugin runs `tailscale` through the doctor's `exec`, so this answers it from `state`. Every port answers unless `probe` says otherwise.
 * @param state the tailnet's serve and Funnel entries
 * @param over the doctor dependencies to replace, such as `probe`
 */
function tailnetDependencies(state: TailscaleState, over: Partial<DoctorDependencies> = {}): DoctorDependencies {
  const programs = execOf();
  const tailscale = createTailscale(state);
  return dependencies({ readFile: () => SERVED_HOST, exec: (file, arguments_) => (file === "tailscale" ? tailscale(file, arguments_) : programs(file, arguments_)), probe: async () => 200, ...over });
}

test("with the exposure on the tailnet, doctor checks each served port's entry, that it is not on Funnel, and that it answers under the machine's name", async () => {
  const checks = await checksFrom(tailnetDependencies(servingHere()));
  for (const name of ["tailscale", "ui tailnet entry", "ui tailnet only", "ui tailnet answering", "terminal tailnet entry", "terminal tailnet only", "terminal tailnet answering"]) {
    assert.equal(checks[name]?.ok, true, name);
  }
  assert.equal(checks["ui tailnet entry"].detail, `https://${NAME}:9443/ serves 127.0.0.1:4801`);
  assert.equal(checks["exposure (tailscale)"].ok, true, "the exposure's row summarises them and passes");
  assert.equal(checks["local ports"], undefined, "and the local plugin's rows are not asked of a host that does not enable it");
});

test("a served port with no entry, another entry, or Funnel on it fails with its fix, and the exposure's row fails with the first", async () => {
  const none = await checksFrom(tailnetDependencies(freshState()));
  assert.equal(none["ui tailnet entry"].ok, false);
  assert.equal(none["ui tailnet entry"].fix, "run `atomaut start ui`");
  assert.equal(none["exposure (tailscale)"].ok, false);
  assert.equal(none["exposure (tailscale)"].fix, "run `atomaut start ui`");
  const open = servingHere();
  open.funnel[`${NAME}:9443`] = true;
  const funnel = await checksFrom(tailnetDependencies(open));
  assert.equal(funnel["ui tailnet only"].ok, false);
  assert.match(funnel["ui tailnet only"].fix ?? "", /tailscale funnel --https=9443 off/);
  assert.equal(funnel["ui tailnet entry"].ok, true, "its entry is still there: only Funnel is wrong");
  const taken = freshState();
  taken.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } };
  const foreign = await checksFrom(tailnetDependencies(taken));
  assert.match(foreign["ui tailnet entry"].detail, /serves http:\/\/127\.0\.0\.1:9999 instead/);
  assert.match(foreign["ui tailnet entry"].fix ?? "", /set `tickets\.providers\.exposure\.tailnetPorts\.ui` to a port nothing serves/);
});

test("a node that is not Running, or no tailscale at all, is the one tailscale failure, with its fix", async () => {
  const stopped = await checksFrom(tailnetDependencies(servingHere({ backend: "Stopped" })));
  assert.equal(stopped.tailscale.ok, false);
  assert.equal(stopped.tailscale.detail, "Tailscale is Stopped, not Running");
  assert.equal(stopped.tailscale.fix, "run `sudo tailscale up`, and turn MagicDNS on in the admin console");
  const absent = await checksFrom(tailnetDependencies(servingHere(), { exec: (file, arguments_) => (file === "tailscale" ? { status: null, stdout: "", stderr: "ENOENT" } : execOf()(file, arguments_)) }));
  assert.equal(absent.tailscale.detail, "tailscale is not on PATH");
});

test("a served port that does not answer under the machine's name fails, and a host on the loopback exposure never asks tailscale", async () => {
  const silent = await checksFrom(tailnetDependencies(servingHere(), { probe: async () => null }));
  assert.equal(silent["terminal tailnet answering"].ok, false);
  assert.equal(silent["ui tailnet answering"].detail, `nothing answers https://${NAME}:9443/`);
  const plain = await checksOf({ exec: (file, arguments_) => { if (file === "tailscale") throw new Error("tailscale is asked only by the tailscale exposure"); return execOf()(file, arguments_); } });
  assert.equal(plain.tailscale, undefined);
  assert.equal(plain["local ports"].ok, true, "the local plugin's rows stand in its place");
  assert.equal(plain["local terminal"].ok, true);
  assert.equal(plain["exposure (local)"].ok, true);
});

test("doctor fails the tailnet serve check on a serve config it cannot read, and judges no entry from it", async () => {
  const state = servingHere();
  const stub = createTailscale(state);
  const checks = await checksFrom(tailnetDependencies(state, { exec: (file, arguments_) => (file === "tailscale" && arguments_[0] === "serve" && arguments_[1] === "status" ? { status: 0, stdout: JSON.stringify({ Web: "unreadable" }), stderr: "" } : (file === "tailscale" ? stub(file, arguments_) : execOf()(file, arguments_))) }));
  assert.equal(checks["tailscale serve"].ok, false);
  assert.match(checks["tailscale serve"].detail, /did not answer/);
  assert.equal(checks["ui tailnet entry"], undefined, "no entry is read from a config that cannot be read");
});

test("A11-162: a loopback exposure that does not answer fails its ports row, and the exposure's row says which service to start", async () => {
  const { "local ports": ports, "exposure (local)": exposure } = await checksOf({ probe: async ({ port }) => (port === 4800 ? 200 : null) });
  assert.deepEqual([ports.ok, ports.detail], [false, "nothing answers on 127.0.0.1 for the ui (port 4801)"]);
  assert.deepEqual([exposure.ok, exposure.fix], [false, "run `atomaut start ui`"]);
});

test("A11-162 done-when: `atomaut plugin enable local` takes a served board off the tailnet through the real plugin, and doctor is green before and after, asking Tailscale nothing after", async () => {
  const directory = mkdtempSync(join(tmpdir(), "switch-"));
  try {
    await assertSwitchToLocalIsGreen(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

/**
 * Runs the switch to local under the real plugin, with the stand-in `tailscale` first on PATH, which keeps its serve config in a file the command and this test both read.
 * The real loader's `exec` refuses `tailscale` under the test runner, so this opts in.
 * @param directory the temporary folder that holds the host file, the stand-in and its state
 */
async function assertSwitchToLocalIsGreen(directory: string): Promise<void> {
  const bin = join(directory, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "tailscale"), `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(new URL("../../../plugins/tailscale/stub.ts", import.meta.url))}" "$@"\n`, { mode: 0o755 });
  const stateFile = join(directory, "tailscale.json");
  const environment = { PATH: `${bin}:${process.env.PATH ?? ""}`, TAILSCALE_STUB_STATE: stateFile, [TAILSCALE_OPT_IN_ENV]: "1" };
  const tailscale = (...arguments_: string[]) => spawnSync("tailscale", arguments_, { env: { ...process.env, ...environment }, encoding: "utf8" });
  const held = () => Object.keys(JSON.parse(readFileSync(stateFile, "utf8")).web as Record<string, unknown>);
  const hostPath = join(directory, "host.json");
  const served = JSON.parse(HOST);
  served.tickets.providers.exposure = { ...served.tickets.providers.exposure, provider: "tailscale" };
  writeFileSync(hostPath, JSON.stringify(served));
  assert.equal(tailscale("serve", "--bg", "--https=9443", "http://127.0.0.1:4801").status, 0);
  assert.equal(tailscale("serve", "--bg", "--https=9444", "http://127.0.0.1:7318").status, 0);
  const doctorOver = async (hostText: string, state: ReturnType<typeof freshState>, over: Partial<DoctorDependencies> = {}) => {
    const programs = execOf();
    const stub = createTailscale(state);
    return diagnose(dependencies({ readFile: () => hostText, exec: (file, arguments_) => (file === "tailscale" ? stub(file, arguments_) : programs(file, arguments_)), ...over }));
  };
  const before = await doctorOver(readFileSync(hostPath, "utf8"), JSON.parse(readFileSync(stateFile, "utf8")), { probe: async () => 200 });
  assert.deepEqual(before.filter((check) => !check.ok), [], "POSITIVE CONTROL: doctor is green while the board is served on the tailnet, so the green after is not an inert harness");
  assert.equal(byName(before)["exposure (tailscale)"].ok, true);
  assert.deepEqual(held().toSorted((a, b) => Number(a > b) - Number(a < b)), ["agents.tail1234.ts.net:9443", "agents.tail1234.ts.net:9444"]);

  const lines: string[] = [];
  const status = await withProcessEnvironment(environment, () => runPlugin(["enable", "local"], { hostPath, catalog: defaultCatalog(), log: (line) => { lines.push(line); }, error: (line) => { lines.push(line); } }));
  assert.equal(status, 0, lines.join("\n"));
  assert.match(lines.join("\n"), /took this board's tailscale serve entries off the tailnet: ui \(port 9443\), terminal \(port 9444\)/);
  assert.deepEqual(held(), [], "both of this board's entries are gone from the tailnet");
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tickets.providers.exposure.provider, "local");
  assert.match(lines.join("\n"), /run `atomaut start instance`, `atomaut start ui` and `atomaut start terminal`/, "the restart it names");

  const after = JSON.parse(readFileSync(stateFile, "utf8"));
  const calls = after.calls.length;
  const green = await doctorOver(readFileSync(hostPath, "utf8"), freshState(after));
  assert.deepEqual(green.filter((check) => !check.ok), [], "doctor is green once the exposure is local");
  assert.equal(byName(green)["exposure (local)"].ok, true);
  assert.equal(byName(green).tailscale, undefined, "and says nothing of the tailnet");
  assert.equal(after.calls.length, calls);
}

function withProcessEnvironment(environment: Record<string, string>, work: EnvironmentWork): Promise<number> {
  const saved = { PATH: process.env.PATH, TAILSCALE_STUB_STATE: process.env.TAILSCALE_STUB_STATE, [TAILSCALE_OPT_IN_ENV]: process.env[TAILSCALE_OPT_IN_ENV] };
  Object.assign(process.env, environment);
  return restoringProcessEnvironment(saved, work);
}

async function restoringProcessEnvironment(saved: Record<string, string | undefined>, work: EnvironmentWork): Promise<number> {
  try {
    return await work();
  } finally {
    process.env.PATH = saved.PATH;
    for (const name of ["TAILSCALE_STUB_STATE", TAILSCALE_OPT_IN_ENV]) restoreVariable(name, saved[name]);
  }
}

/**
 * Puts one environment variable back as it was: deleted when it was not set.
 * @param name the variable's name
 * @param value the value it had before, or undefined when it had none
 */
function restoreVariable(name: string, value: string | undefined): void {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}
