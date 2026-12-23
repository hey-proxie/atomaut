/**
 * no-token: none -- every check's reading is injected: no `node`, PATH, Keychain, service manager or port is asked
 */

import { TERMINAL, execOf, deps, byName, HOST } from "./fake-machine-fixture.ts";
import { type TailscaleState, freshState, createTailscale } from "../../../plugins/tailscale/stub.ts";
import type { DoctorDeps } from "./doctor-deps.ts";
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

const SERVED_HOST = JSON.stringify({ clones: { netbox: "/src/netbox" }, tickets: { port: 4800, uiPort: 4801, linearKey: { keychain: "agent-org-linear" }, terminal: TERMINAL, serve: "tailscale" } });
const NAME = "agents.tail1234.ts.net";

/** A Tailscale that holds this board's entries on 9443 and 9444 (to the page on 4801 and the terminal on 7318), with Funnel off for both. */
const servingHere = (over: Partial<TailscaleState> = {}): TailscaleState => {
  const state = freshState(over);
  state.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:4801" } } };
  state.web[`${NAME}:9444`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:7318" } } };
  return state;
};

/** This machine served on the tailnet (A11-162: by the Tailscale plugin, which runs its `tailscale` through the doctor's `exec`, here a stand-in over `state`), every port answering unless `probe` says otherwise. */
function tailnetDeps(state: TailscaleState, over: Partial<DoctorDeps> = {}): DoctorDeps {
  const programs = execOf();
  const tailscale = createTailscale(state);
  return deps({ readFile: () => SERVED_HOST, exec: (file, args) => (file === "tailscale" ? tailscale(file, args) : programs(file, args)), probe: async () => 200, ...over });
}

test("with the exposure on the tailnet, doctor checks each served port's entry, that it is not on Funnel, and that it answers under the machine's name", async () => {
  const checks = byName(await diagnose(tailnetDeps(servingHere())));
  for (const name of ["tailscale", "ui tailnet entry", "ui tailnet only", "ui tailnet answering", "terminal tailnet entry", "terminal tailnet only", "terminal tailnet answering"]) {
    assert.equal(checks[name]?.ok, true, name);
  }
  assert.equal(checks["ui tailnet entry"].detail, `https://${NAME}:9443/ serves 127.0.0.1:4801`);
  assert.equal(checks["exposure (tailscale)"].ok, true, "the exposure's row summarises them and passes");
  assert.equal(checks["local ports"], undefined, "and the local plugin's rows are not asked of a host that does not enable it");
});

test("a served port with no entry, another entry, or Funnel on it fails with its fix, and the exposure's row fails with the first", async () => {
  const none = byName(await diagnose(tailnetDeps(freshState())));
  assert.equal(none["ui tailnet entry"].ok, false);
  assert.equal(none["ui tailnet entry"].fix, "run `atomaut start ui`");
  assert.equal(none["exposure (tailscale)"].ok, false);
  assert.equal(none["exposure (tailscale)"].fix, "run `atomaut start ui`");
  const open = servingHere();
  open.funnel[`${NAME}:9443`] = true;
  const funnel = byName(await diagnose(tailnetDeps(open)));
  assert.equal(funnel["ui tailnet only"].ok, false);
  assert.match(funnel["ui tailnet only"].fix ?? "", /tailscale funnel --https=9443 off/);
  assert.equal(funnel["ui tailnet entry"].ok, true, "its entry is still there: only Funnel is wrong");
  const taken = freshState();
  taken.web[`${NAME}:9443`] = { Handlers: { "/": { Proxy: "http://127.0.0.1:9999" } } };
  const foreign = byName(await diagnose(tailnetDeps(taken)));
  assert.match(foreign["ui tailnet entry"].detail, /serves http:\/\/127\.0\.0\.1:9999 instead/);
  assert.match(foreign["ui tailnet entry"].fix ?? "", /set `tickets\.providers\.exposure\.tailnetPorts\.ui` to a port nothing serves/);
});

test("a node that is not Running, or no tailscale at all, is the one tailscale failure, with its fix", async () => {
  const stopped = byName(await diagnose(tailnetDeps(servingHere({ backend: "Stopped" }))));
  assert.equal(stopped.tailscale.ok, false);
  assert.equal(stopped.tailscale.detail, "Tailscale is Stopped, not Running");
  assert.equal(stopped.tailscale.fix, "run `sudo tailscale up`, and turn MagicDNS on in the admin console");
  const absent = byName(await diagnose(tailnetDeps(servingHere(), { exec: (file, args) => (file === "tailscale" ? { status: null, stdout: "", stderr: "ENOENT" } : execOf()(file, args)) })));
  assert.equal(absent.tailscale.detail, "tailscale is not on PATH");
});

test("a served port that does not answer under the machine's name fails, and a host on the loopback exposure never asks tailscale", async () => {
  const silent = byName(await diagnose(tailnetDeps(servingHere(), { probe: async () => null })));
  assert.equal(silent["terminal tailnet answering"].ok, false);
  assert.equal(silent["ui tailnet answering"].detail, `nothing answers https://${NAME}:9443/`);
  const plain = byName(await diagnose(deps({ exec: (file, args) => { if (file === "tailscale") throw new Error("tailscale is asked only by the tailscale exposure"); return execOf()(file, args); } })));
  assert.equal(plain.tailscale, undefined);
  assert.equal(plain["local ports"].ok, true, "the local plugin's rows stand in its place");
  assert.equal(plain["local terminal"].ok, true);
  assert.equal(plain["exposure (local)"].ok, true);
});

test("doctor fails the tailnet serve check on a serve config it cannot read, and judges no entry from it", async () => {
  const state = servingHere();
  const stub = createTailscale(state);
  const checks = byName(await diagnose(tailnetDeps(state, { exec: (file, args) => (file === "tailscale" && args[0] === "serve" && args[1] === "status" ? { status: 0, stdout: JSON.stringify({ Web: "unreadable" }), stderr: "" } : file === "tailscale" ? stub(file, args) : execOf()(file, args)) })));
  assert.equal(checks["tailscale serve"].ok, false);
  assert.match(checks["tailscale serve"].detail, /did not answer/);
  assert.equal(checks["ui tailnet entry"], undefined, "no entry is read from a config that cannot be read");
});

test("A11-162: a loopback exposure that does not answer fails its ports row, and the exposure's row says which service to start", async () => {
  const { "local ports": ports, "exposure (local)": exposure } = byName(await diagnose(deps({ probe: async ({ port }) => (port === 4800 ? 200 : null) })));
  assert.deepEqual([ports.ok, ports.detail], [false, "nothing answers on 127.0.0.1 for the ui (port 4801)"]);
  assert.deepEqual([exposure.ok, exposure.fix], [false, "run `atomaut start ui`"]);
});

// ---- A11-162 DONE-WHEN: switching exposure from tailscale to local is `atomaut plugin enable local` plus a restart, with doctor green

test("A11-162 done-when: `atomaut plugin enable local` takes a served board off the tailnet through the real plugin, and doctor is green before and after, asking Tailscale nothing after", async () => {
  const dir = mkdtempSync(join(tmpdir(), "switch-"));
  try {
    await assertSwitchToLocalIsGreen(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function assertSwitchToLocalIsGreen(dir: string): Promise<void> {
  // A `tailscale` on PATH that holds its serve config in a file, so the command (a process of its own, for the real loader) and this test see one machine.
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "tailscale"), `#!/bin/sh\nexec "${process.execPath}" "${fileURLToPath(new URL("../../../plugins/tailscale/stub.ts", import.meta.url))}" "$@"\n`, { mode: 0o755 });
  const stateFile = join(dir, "tailscale.json");
  // The real loader's `exec` refuses `tailscale` under the test runner (A11-279): this test opts in on purpose, for the stand-in first on PATH.
  const environment = { PATH: `${bin}:${process.env.PATH ?? ""}`, TAILSCALE_STUB_STATE: stateFile, [TAILSCALE_OPT_IN_ENV]: "1" };
  const tailscale = (...args: string[]) => spawnSync("tailscale", args, { env: { ...process.env, ...environment }, encoding: "utf8" });
  const held = () => Object.keys(JSON.parse(readFileSync(stateFile, "utf8")).web as Record<string, unknown>);
  // The host: its exposure block names tailscale, over the ports and terminal the doctor tests use; the board is served as `atomaut start ui` and `start terminal` serve it.
  const hostPath = join(dir, "host.json");
  const served = JSON.parse(HOST);
  served.tickets.providers.exposure = { ...served.tickets.providers.exposure, provider: "tailscale" };
  writeFileSync(hostPath, JSON.stringify(served));
  assert.equal(tailscale("serve", "--bg", "--https=9443", "http://127.0.0.1:4801").status, 0);
  assert.equal(tailscale("serve", "--bg", "--https=9444", "http://127.0.0.1:7318").status, 0);
  const doctorOver = async (hostText: string, state: ReturnType<typeof freshState>, over: Partial<DoctorDeps> = {}) => {
    const programs = execOf();
    const stub = createTailscale(state);
    return diagnose(deps({ readFile: () => hostText, exec: (file, args) => (file === "tailscale" ? stub(file, args) : programs(file, args)), ...over }));
  };
  const before = await doctorOver(readFileSync(hostPath, "utf8"), JSON.parse(readFileSync(stateFile, "utf8")), { probe: async () => 200 });
  assert.deepEqual(before.filter((check) => !check.ok), [], "POSITIVE CONTROL: doctor is green while the board is served on the tailnet, so the green after is not an inert harness");
  assert.equal(byName(before)["exposure (tailscale)"].ok, true);
  assert.deepEqual(held().sort(), ["agents.tail1234.ts.net:9443", "agents.tail1234.ts.net:9444"]);

  const lines: string[] = [];
  const status = await withProcessEnv(environment, () => runPlugin(["enable", "local"], { hostPath, catalog: defaultCatalog(), log: (line) => lines.push(line), error: (line) => lines.push(line) }));
  assert.equal(status, 0, lines.join("\n"));
  assert.match(lines.join("\n"), /took this board's tailscale serve entries off the tailnet: ui \(port 9443\), terminal \(port 9444\)/);
  assert.deepEqual(held(), [], "both of this board's entries are gone from the tailnet");
  assert.equal(JSON.parse(readFileSync(hostPath, "utf8")).tickets.providers.exposure.provider, "local");
  assert.match(lines.join("\n"), /run `atomaut start instance`, `atomaut start ui` and `atomaut start terminal`/, "the restart it names");

  // The restart and the doctor ask Tailscale nothing: it is not the exposure now.
  const after = JSON.parse(readFileSync(stateFile, "utf8"));
  const calls = after.calls.length;
  const green = await doctorOver(readFileSync(hostPath, "utf8"), freshState(after));
  assert.deepEqual(green.filter((check) => !check.ok), [], "doctor is green once the exposure is local");
  assert.equal(byName(green)["exposure (local)"].ok, true);
  assert.equal(byName(green).tailscale, undefined, "and says nothing of the tailnet");
  assert.equal(after.calls.length, calls);
}

function withProcessEnv(environment: Record<string, string>, work: () => Promise<number>): Promise<number> {
  const saved = { PATH: process.env.PATH, TAILSCALE_STUB_STATE: process.env.TAILSCALE_STUB_STATE, [TAILSCALE_OPT_IN_ENV]: process.env[TAILSCALE_OPT_IN_ENV] };
  Object.assign(process.env, environment);
  return restoringProcessEnv(saved, work);
}

async function restoringProcessEnv(saved: Record<string, string | undefined>, work: () => Promise<number>): Promise<number> {
  try {
    return await work();
  } finally {
    process.env.PATH = saved.PATH;
    ["TAILSCALE_STUB_STATE", TAILSCALE_OPT_IN_ENV].forEach((name) => {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    });
  }
}
