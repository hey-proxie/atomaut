import { join } from "node:path";

import { COMMANDS } from "../../commands.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { RunResult, ServiceDependencies } from "../service.ts";
import type { Answer, FixtureOptions, WithTerminalOptions } from "./service-rig-fixture.types.ts";

export const done = (stdout = ""): RunResult => ({ status: 0, stdout, stderr: "" });
export const absent: RunResult = { status: 113, stdout: "", stderr: "Could not find service" };

export const ROOT = "/u/.config/herdr/plugins/github/devswha.herdr-web-ui-210f619d6b7b";
export function withTerminal(platform: NodeJS.Platform, { host = {}, answers = {} }: WithTerminalOptions = {}) {
  const made = dependencies(platform, { answers });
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

export function dependencies(platform: NodeJS.Platform, { answers = {}, overrides = {} }: FixtureOptions = {}) {
  const home = temporaryDirectory("service-");
  const files = new Map<string, string>([[join(home, ".atomaut", "host.json"), "{}"]]);
  const calls: string[] = [];
  const value: ServiceDependencies = {
    platform, env: { PATH: "/opt/bin:/usr/bin" }, home, uid: 501, node: "/opt/node/bin/node", toolRoot: "/opt/agent-org", commands: COMMANDS, user: "alice",
    exists: (path) => files.has(path), read: (path) => files.get(path) ?? null, write: (path, text) => { files.set(path, text); },
    run: recordAndAnswer(answers, calls),
    ...overrides,
  };
  return { deps: value, files, calls, home };
}

function recordAndAnswer(answers: Record<string, Answer>, calls: string[]): ServiceDependencies["run"] {
  return (file, arguments_) => {
    calls.push([file, ...arguments_].join(" "));
    return (answers[`${file} ${arguments_[0]}`] ?? (() => done()))(arguments_);
  };
}
