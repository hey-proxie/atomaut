/**
 * Split out of `src/install/service.test.ts` so the test file and its support stay within 500 lines (max-lines burndown).
 * Moved: AGENTS_HOST, Answer, BOARD_ENTRY, LOCAL_BLOCK, ProbeCase, ROOT, SERVED, STATUS, TERMINAL_ENTRY, TERMINAL_TICKETS, absent, addSourceBuild, assertAsyncReadMatches, assertTerminalRefuses, deps, done, onTailnet, registered, serveCalls, serveConfig, systemdAnalyze, withFirstOnPath, withRelease, withTerminal.
 */
// @ts-check

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { COMMANDS } from "../commands.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { addRelease } from "./terminal-release-fixture.ts";
import {
  main, serviceState, serviceStateAsync, unitFor, type RunResult, type ServiceDeps,
} from "./service.ts";

export type Answer = (args: string[]) => RunResult;

export const done = (stdout = ""): RunResult => ({ status: 0, stdout, stderr: "" });

export const absent: RunResult = { status: 113, stdout: "", stderr: "Could not find service" };

export /** `withTerminal` on `platform` with `answers`, with the plugin in a temporary folder that holds a release and no `node_modules` or `dist`, on the machine's real files for it. */
function withRelease(platform: NodeJS.Platform, answers: Record<string, Answer> = {}) {
  const made = withTerminal(platform, {}, answers);
  const root = tmpDir("service-plugin-");
  const env = { PATH: "/opt/bin:/usr/bin", ATOMAUT_HOME: join(made.home, ".atomaut") };
  made.files.set(join(made.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.ovis", plugin_root: root, source: { owner: "devswha", repo: "herdr-web-ui" } }]));
  addRelease(root, "0.5.16-aaaa");
  const serviceDeps: ServiceDeps = { ...made.deps, env, exists: (path) => made.files.has(path) || existsSync(path) };
  return { ...made, deps: serviceDeps, root, staged: join(made.home, ".atomaut", "terminal", "releases", "0.5.16-aaaa") };
}

export // systemd-analyze is the reader systemd itself uses: it refuses a quoted WorkingDirectory as "path is not absolute", so a grep for the quotes alone would not prove the unit starts.
const systemdAnalyze = spawnSync("systemd-analyze", ["--version"]);

export // THE WEB TERMINAL (A11-66): herdr web ui's supervisor under bun, on loopback, attached to the tickets session's own socket.
const ROOT = "/u/.config/herdr/plugins/github/devswha.herdr-web-ui-210f619d6b7b";

export function withTerminal(platform: NodeJS.Platform, host: Record<string, unknown> = {}, answers: Record<string, Answer> = {}) {
  const made = deps(platform, answers);
  made.files.set(join(made.home, ".atomaut", "host.json"), JSON.stringify({ clones: { a: "/src/a" }, ...host }));
  made.files.set(join(made.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: ROOT }]));
  made.files.set(join(made.home, ".bun", "bin", "bun"), "");
  addSourceBuild(made.files, ROOT);
  return made;
}

export /** Adds to `files` the folders a source build leaves in the plugin's `root`, without which the terminal service has nothing to run. */
function addSourceBuild(files: Map<string, string>, root: string): void {
  for (const folder of ["node_modules", "dist"]) files.set(join(root, folder), "");
}

export function deps(platform: NodeJS.Platform, answers: Record<string, Answer> = {}, overrides: Partial<ServiceDeps> = {}) {
  const home = tmpDir("service-");
  const files = new Map<string, string>([[join(home, ".atomaut", "host.json"), "{}"]]);
  const calls: string[] = [];
  const value: ServiceDeps = {
    platform, env: { PATH: "/opt/bin:/usr/bin" }, home, uid: 501, node: "/opt/node/bin/node", toolRoot: "/opt/agent-org", commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: (file, args) => {
      calls.push([file, ...args].join(" "));
      return (answers[`${file} ${args[0]}`] ?? (() => done()))(args);
    },
    ...overrides,
  };
  return { deps: value, files, calls, home };
}

export async function assertTerminalRefuses(made: ReturnType<typeof deps>, [text, reason]: readonly [string | null, RegExp]) {
  const hostFile = join(made.home, ".atomaut", "host.json");
  if (text === null) made.files.delete(hostFile);
  else made.files.set(hostFile, text);
  assert.throws(() => unitFor("terminal", made.deps), (err: Error) => reason.test(err.message) && err.message.includes(hostFile));
  const errors: string[] = [];
  assert.equal(await main(["start", "terminal"], made.deps, { log: () => {}, error: (line: string) => errors.push(line) }), 2);
  assert.ok(!made.files.has(join(made.home, ".config", "systemd", "user", "atomaut-terminal.service")), "no unit is written on the defaults");
  assert.equal(serviceState("terminal", made.deps), "not-registered");
}

export // THE EXPOSURE (A11-162; `tickets.serve` is its alias for tailscale): the page and the terminal are served by the Tailscale plugin with `tailscale serve`, never Funnel, and nothing else on the host is named.
const STATUS = JSON.stringify({ BackendState: "Running", Self: { DNSName: "agents.tail1234.ts.net.", TailscaleIPs: ["100.64.0.7"] } });

export /** The agents host's serve config: Funnel on :443 for `/webhook`, a plain serve on :8443, and this board's own entry on :9443. */
const AGENTS_HOST = JSON.stringify({
  TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true }, 9443: { HTTPS: true } },
  Web: {
    "agents.tail1234.ts.net:443": { Handlers: { "/webhook": { Proxy: "http://127.0.0.1:8787" } } },
    "agents.tail1234.ts.net:8443": { Handlers: { "/": { Proxy: "http://127.0.0.1:8788" } } },
    "agents.tail1234.ts.net:9443": { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } },
  },
  AllowFunnel: { "agents.tail1234.ts.net:443": true },
});

export const SERVED = { serve: "tailscale", uiPort: 4748 };

export const LOCAL_BLOCK = { providers: { exposure: { provider: "local", uiPort: 4748 } } };

export function withFirstOnPath(dir: string, check: () => void) {
  const previousPath = process.env.PATH;
  try {
    process.env.PATH = `${dir}:${previousPath ?? ""}`;
    check();
  } finally {
    process.env.PATH = previousPath;
  }
}

export const BOARD_ENTRY = { Handlers: { "/": { Proxy: "http://127.0.0.1:4748" } } };

export const TERMINAL_ENTRY = { Handlers: { "/": { Proxy: "http://127.0.0.1:7400" } } };

export const serveConfig = (web: Record<string, unknown>) => JSON.stringify({ Web: Object.fromEntries(Object.entries(web).map(([port, entry]) => [`agents.tail1234.ts.net:${port}`, entry])) });

export const TERMINAL_TICKETS = { ...SERVED, terminal: "http://127.0.0.1:7400/?ws={workspace}&pane={pane}&view=terminal" };

export /** A tailnet machine whose ui and terminal units are registered and `running` as systemd says (`running` false: stopped), and whose serve config is `serve`. */
function registered(serve: string, tickets: Record<string, unknown> = TERMINAL_TICKETS, answers: Parameters<typeof onTailnet>[1] = {}, { running = true }: { running?: boolean } = {}) {
  const tailnet = onTailnet(tickets, { ...answers, serve });
  for (const name of ["ui", "terminal"] as const) tailnet.files.set(unitFor(name, tailnet.deps).path, "");
  const run = tailnet.deps.run;
  const deps: ServiceDeps = { ...tailnet.deps, run: (file, args) => (file === "systemctl" && args[1] === "is-active" ? done(running ? "active\n" : "inactive\n") : run(file, args)) };
  return { ...tailnet, deps };
}

export /** A machine on a tailnet: its `tailscale` answers as `answers` says, a host file with `tickets`, and every call made, in order. */
function onTailnet(tickets: Record<string, unknown>, answers: { status?: RunResult; serve?: string; put?: RunResult; remove?: RunResult } = {}) {
  const calls: string[] = [];
  const run = (file: string, args: string[]): RunResult => {
    calls.push([file, ...args].join(" "));
    if (file !== "tailscale") return done();
    if (args[0] === "status") return answers.status ?? done(STATUS);
    if (args[1] === "status") return done(answers.serve ?? "{}");
    if (args.includes("off")) return answers.remove ?? done();
    return answers.put ?? done();
  };
  const made = deps("linux", {}, { run });
  made.files.set(join(made.home, ".atomaut", "host.json"), JSON.stringify({ clones: { a: "/src/a" }, tickets }));
  made.files.set(join(made.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: ROOT }]));
  made.files.set(join(made.home, ".bun", "bin", "bun"), "");
  addSourceBuild(made.files, ROOT);
  return { ...made, calls, tailscale: () => calls.filter((call) => call.startsWith("tailscale")) };
}

export const serveCalls = (t: ReturnType<typeof onTailnet>) => t.tailscale().filter((call) => call.includes("--bg") || call.includes(" off") || call.includes("reset"));

export type ProbeCase = readonly [platform: "linux" | "darwin", file: "systemctl" | "launchctl", answer: string, interval: boolean];

export async function assertAsyncReadMatches([platform, file, answer, interval]: ProbeCase) {
  const made = deps(platform, { [`${file} ${file === "systemctl" ? "--user" : "print"}`]: () => done(answer) });
  const name = interval ? "auto-update" : "instance";
  made.files.set(unitFor(name, made.deps).path, "unit");
  const sync = serviceState(name, made.deps);
  made.calls.length = 0;
  const asked: string[] = [];
  const state = await serviceStateAsync(name, made.deps, async (called, args) => { asked.push([called, ...args].join(" ")); return done(answer); });
  assert.deepEqual([state, sync], ["running", "running"], `${platform} ${name}`);
  assert.deepEqual(made.calls, [], "no synchronous call");
  assert.equal(asked.length, 1);
  assert.ok(asked[0].startsWith(file));
}
