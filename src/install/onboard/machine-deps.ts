/**
 * This machine's dependencies for onboard: the process, the disk, the prompts, the installs and the programs it runs, and the questions a person is asked at a terminal.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { delimiter, join } from "node:path";
import { createInterface, type Interface } from "node:readline/promises";
import { Writable } from "node:stream";
import { realExec } from "../../plugins/active.ts";
import { loadedCodeHost } from "../../plugins/code-host-slot.ts";
import { loadEnabled } from "../../plugins/loader.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import { defaultGh } from "../../lib/tool-version-agreement.ts";
import { asAccount } from "../gh-account.ts";
import { ensureBun, realBunDependencies } from "../programs/bun.ts";
import { chromiumReport } from "../programs/chromium.ts";
import { defaultDoctorDependencies } from "../doctor/machine-dependencies.ts";
import { diagnose } from "../doctor/diagnose.ts";
import { installHerdr, realHerdrInstallDependencies } from "../herdr/herdr-install.ts";
import { newestPluginTag } from "../herdr-upkeep.ts";
import { defaultMoveDeps, startHerdr } from "../herdr/herdr-move.ts";
import { clackPrompts } from "../prompts.ts";
import { runProgram } from "../programs/plugin-install.ts";
import { readOrNull } from "../paths.ts";
import type { Env } from "../paths.types.ts";
import { keepListener } from "../listener-upkeep.ts";
import { type ServiceDeps, startService } from "../service.ts";
import { realShellDeps } from "../shell-command/shell-command.ts";
import { herdrConfigDirectory } from "../terminal.ts";
import { toolDir } from "../tool-copy/tool-versions.ts";
import { writeAtomic } from "../write-atomic.ts";
import type { OnboardDeps } from "./run-inputs.ts";
import { startEach } from "./service-starts.ts";

/**
 * This machine's wiring of onboard: `home` is the person's, and `services` starts what onboard starts.
 * herdr is started the way `atomaut start herdr` starts it: a server that runs outside its unit is refused, and said, never started beside (`--move` moves it, at a quiet moment).
 * @param home the person's home folder
 * @param services the service deps that start each service
 */
export function machineDeps(home: string, services: ServiceDeps): OnboardDeps {
  return {
    ...processDeps(home), ...diskDeps(), ...promptingDeps(), ...installDeps(home), ...programDeps(home),
    startServices: (names) => startEach(names, async (name) => (name === "herdr" ? startHerdr({ move: false }, defaultMoveDeps(services)) : startService(name, services))),
    keepListener: () => keepListener(services),
    out: console,
  };
}

function processDeps(home: string) {
  return {
    env: process.env, home, platform: process.platform, arch: process.arch, interactive: Boolean(process.stdin.isTTY && process.stdout.isTTY),
    ask, askHidden, exec: realExec, catalog: defaultCatalog, loadPlugins: (providers, pluginDeps) => loadEnabled(providers, defaultCatalog(), { deps: pluginDeps }),
  } satisfies Partial<OnboardDeps>;
}

function diskDeps() {
  return {
    readFile: (path) => readFileSync(path, "utf8"), writeFile: (path, text) => writeAtomic(path, text, 0o600),
    exists: (path) => existsSync(path),
    isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
    listDir: (path) => readdirSync(path),
  } satisfies Partial<OnboardDeps>;
}

function promptingDeps() {
  return {
    cwd: process.cwd(), codeHost: () => loadedCodeHost(process.env), prompts: clackPrompts(), now: () => new Date(), fetch: (input, init) => fetch(input, init),
    color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
  } satisfies Partial<OnboardDeps>;
}

function installDeps(home: string) {
  return {
    ensureBun: () => ensureBun(realBunDependencies({ home, env: process.env, platform: process.platform, arch: process.arch })),
    installHerdr: () => installHerdr(realHerdrInstallDependencies({ home, env: process.env, platform: process.platform, arch: process.arch })),
    putOnPath: (dir) => { process.env.PATH = [process.env.PATH, dir].filter(Boolean).join(delimiter); },
    herdrPlugins: () => readOrNull(join(herdrConfigDirectory(process.env, home), "plugins.json")),
    newestPluginTag: (repo) => newestPluginTag(repo),
  } satisfies Partial<OnboardDeps>;
}

function programDeps(home: string) {
  return {
    run: runProgram,
    which: (name) => whichOn(name, process.env),
    ghAs: (account) => asAccount(defaultGh, account),
    shell: realShellDeps(process.env, home, toolDir(process.env, home)),
    diagnose: () => diagnose(defaultDoctorDependencies()),
    chromium: () => chromiumReport(),
    isRoot: () => process.getuid?.() === 0,
  } satisfies Partial<OnboardDeps>;
}

/**
 * A readline whose output can be muted, so what is typed after the question is not echoed.
 * @param question the question to ask
 */
async function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({ write(chunk, _encoding, done) { if (!muted) process.stdout.write(chunk); done(); } });
  const lines = createInterface({ input: process.stdin, output, terminal: true });
  try {
    return await questionThenMute(lines, question, () => { muted = true; });
  } finally {
    process.stdout.write("\n");
    lines.close();
  }
}

/** Asks `question` on `lines`, then calls `mute`: the question is echoed, and what is typed after it is not. */
function questionThenMute(lines: Interface, question: string, mute: () => void): Promise<string> {
  const answer = lines.question(question);
  mute();
  return answer;
}

async function ask(question: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await lines.question(question);
  } finally {
    lines.close();
  }
}

/**
 * The first executable called `name` on the PATH of `env`, or null.
 * @param name the program's file name
 * @param env the environment whose `PATH` is searched, not this process's
 */
export const whichOn = (name: string, env: Env): string | null => (env.PATH ?? "").split(delimiter).filter((dir) => dir !== "")
  .map((dir) => join(dir, name)).find((path) => existsSync(path)) ?? null;
