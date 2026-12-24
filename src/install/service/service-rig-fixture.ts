import type { RunResult, ServiceDeps } from "../service.ts";
import { COMMANDS } from "../../commands.ts";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import { join } from "node:path";

export type Answer = (args: string[]) => RunResult;
export const done = (stdout = ""): RunResult => ({ status: 0, stdout, stderr: "" });
export const absent: RunResult = { status: 113, stdout: "", stderr: "Could not find service" };

export const ROOT = "/u/.config/herdr/plugins/github/devswha.herdr-web-ui-210f619d6b7b";
export function withTerminal(platform: NodeJS.Platform, host: Record<string, unknown> = {}, answers: Record<string, Answer> = {}) {
  const made = deps(platform, answers);
  made.files.set(join(made.home, ".atomaut", "host.json"), JSON.stringify({ clones: { a: "/src/a" }, ...host }));
  made.files.set(join(made.home, ".config", "herdr", "plugins.json"), JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: ROOT }]));
  made.files.set(join(made.home, ".bun", "bin", "bun"), "");
  addSourceBuild(made.files, ROOT);
  return made;
}

/** Adds to `files` the folders a source build leaves in the plugin's `root`, without which the terminal service has nothing to run. */
export function addSourceBuild(files: Map<string, string>, root: string): void {
  for (const folder of ["node_modules", "dist"]) files.set(join(root, folder), "");
}

export function deps(platform: NodeJS.Platform, answers: Record<string, Answer> = {}, overrides: Partial<ServiceDeps> = {}) {
  const home = tmpDir("service-");
  const files = new Map<string, string>([[join(home, ".atomaut", "host.json"), "{}"]]);
  const calls: string[] = [];
  const value: ServiceDeps = {
    platform, env: { PATH: "/opt/bin:/usr/bin" }, home, uid: 501, node: "/opt/node/bin/node", toolRoot: "/opt/agent-org", commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: recordAndAnswer(answers, calls),
    ...overrides,
  };
  return { deps: value, files, calls, home };
}

function recordAndAnswer(answers: Record<string, Answer>, calls: string[]): ServiceDeps["run"] {
  return (file, args) => {
    calls.push([file, ...args].join(" "));
    return (answers[`${file} ${args[0]}`] ?? (() => done()))(args);
  };
}
