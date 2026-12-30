/**
 * This machine's dependencies for onboard: the process, the disk, the prompts, the installs and the programs it runs, and the questions a person is asked at a terminal.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import type { Interface } from "node:readline/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

import { defaultGh } from "../../lib/versions/tool-version-agreement/host-commands.ts";
import { loadedCodeHost } from "../../plugins/activation/code-host-slot.ts";
import { loadEnabled } from "../../plugins/activation/loader.ts";
import { realExec } from "../../plugins/active.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { diagnose } from "../doctor/diagnose.ts";
import { defaultDoctorDependencies } from "../doctor/machine-dependencies.ts";
import { asAccount } from "../github-account/gh-account.ts";
import { installHerdr, realHerdrInstallDependencies } from "../herdr/herdr-install.ts";
import { defaultMoveDependencies, startHerdr } from "../herdr/herdr-move.ts";
import { newestPluginTag } from "../herdr-upkeep/herdr-upkeep.ts";
import { keepListener } from "../listener/listener-upkeep.ts";
import { readOrNull } from "../paths.ts";
import type { Environment } from "../paths.types.ts";
import { ensureBun, realBunDependencies } from "../programs/bun.ts";
import { chromiumReport } from "../programs/chromium.ts";
import { runProgram } from "../programs/plugin-install.ts";
import { clackPrompts } from "../prompts/prompts.ts";
import type { ServiceDependencies } from "../service.ts";
import { startService } from "../service.ts";
import { realShellDependencies } from "../shell-command/shell-command.ts";
import { herdrConfigDirectory } from "../terminal.ts";
import { toolDirectory } from "../tool-copy/tool-versions.ts";
import { writeAtomic } from "../write-atomic.ts";
import type { MuteTyping } from "./machine-dependencies.types.ts";
import type { OnboardDependencies } from "./run-inputs.types.ts";
import { startEach } from "./service-starts.ts";

/**
 * This machine's wiring of onboard: `home` is the person's, and `services` starts what onboard starts.
 * herdr is started the way `atomaut start herdr` starts it: a server that runs outside its unit is refused, and said, never started beside (`--move` moves it, at a quiet moment).
 * @param home the person's home folder
 * @param services the service deps that start each service
 */
export function machineDependencies(home: string, services: ServiceDependencies): OnboardDependencies {
  return {
    ...processDependencies(home), ...diskDependencies(), ...promptingDependencies(), ...installDependencies(home), ...programDependencies(home),
    startServices: (names) => startEach(names, async (name) => (name === "herdr" ? startHerdr({ move: false }, defaultMoveDependencies(services)) : startService(name, services))),
    keepListener: () => keepListener(services),
    out: console,
  };
}

function processDependencies(home: string) {
  return {
    env: process.env, home, platform: process.platform, arch: process.arch, interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask, askHidden, exec: realExec, catalog: defaultCatalog, loadPlugins: (providers, pluginDependencies) => loadEnabled(providers, defaultCatalog(), { deps: pluginDependencies }),
  } satisfies Partial<OnboardDependencies>;
}

function diskDependencies() {
  return {
    readFile: (path) => readFileSync(path, "utf8"), writeFile: (path, text) => writeAtomic(path, text, 0o600),
    exists: (path) => existsSync(path),
    isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
    listDir: (path) => readdirSync(path),
  } satisfies Partial<OnboardDependencies>;
}

function promptingDependencies() {
  return {
    cwd: process.cwd(), codeHost: () => loadedCodeHost(process.env), prompts: clackPrompts(), now: () => new Date(), fetch: (input, init) => fetch(input, init),
    color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
  } satisfies Partial<OnboardDependencies>;
}

function installDependencies(home: string) {
  return {
    ensureBun: () => ensureBun(realBunDependencies({ home, env: process.env, platform: process.platform, arch: process.arch })),
    installHerdr: () => installHerdr(realHerdrInstallDependencies({ home, env: process.env, platform: process.platform, arch: process.arch })),
    putOnPath: (directory) => { process.env.PATH = [process.env.PATH, directory].filter(Boolean).join(delimiter); },
    herdrPlugins: () => readOrNull(join(herdrConfigDirectory(process.env, home), "plugins.json")),
    newestPluginTag: (repository) => newestPluginTag(repository),
  } satisfies Partial<OnboardDependencies>;
}

function programDependencies(home: string) {
  return {
    run: runProgram,
    which: (name) => whichOn(name, process.env),
    ghAs: (account) => asAccount(defaultGh, account),
    shell: realShellDependencies(process.env, home, toolDirectory(process.env, home)),
    diagnose: () => diagnose(defaultDoctorDependencies()),
    chromium: () => chromiumReport(),
    isRoot: () => process.getuid?.() === 0,
  } satisfies Partial<OnboardDependencies>;
}

/**
 * A readline whose output can be muted, so what is typed after the question is not echoed.
 * @param question the question to ask
 */
async function askHidden(question: string): Promise<string> {
  let isMuted = false;
  const output = new Writable({ write(chunk, _encoding, done) { if (!isMuted) process.stdout.write(chunk); done(); } });
  const lines = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await questionThenMute(lines, question, () => { isMuted = true; });
  } finally {
    process.stdout.write("\n");
    lines.close();
  }
}

/** Asks `question` on `lines`, then calls `mute`: the question is echoed, and what is typed after it is not. */
function questionThenMute(lines: Interface, question: string, mute: MuteTyping): Promise<string> {
  const answer = lines.question(question);
  mute();
  return answer;
}

async function ask(question: string): Promise<string> {
  using lines = createInterface({ input: process.stdin, output: process.stdout });
  return await lines.question(question);
}

/**
 * The first executable called `name` on the PATH of `env`, or null.
 * @param name the program's file name
 * @param environment the environment whose `PATH` is searched, not this process's
 */
export const whichOn = (name: string, environment: Environment): string | null => (environment.PATH ?? "").split(delimiter).filter((directory) => directory !== "")
  .map((directory) => join(directory, name)).find((path) => existsSync(path)) ?? null;
