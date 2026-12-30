/** The scratch machine onboard runs on: every program answers from memory, and every file is written inside the scratch home. */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";

import { loadEnabled } from "../../../plugins/activation/loader.ts";
import { createFakeCodeHost } from "../../../plugins/fakes/code-host.ts";
import { defaultCatalog } from "../../../plugins/registry.ts";
import type { ProgramRunner } from "../../github-account/gh-account.types.ts";
import type { OnboardDependencies } from "../../onboard.ts";
import type { ChromiumReport } from "../../programs/chromium.types.ts";
import type { RunResult } from "../../service.ts";
import type { Terminal, World } from "../onboard-transcript.types.ts";
import type { Program } from "./scratch-machine.types.ts";

/** The key the transcripts' Linear accepts: a fixed string that is visibly fake, so a check can search a transcript for it. */
export const FAKE_KEY = "lin_api_TRANSCRIPT_FAKE_KEY";

const OK: RunResult = { status: 0, stdout: "", stderr: "" };

const GH_STACK_LISTED = "gh stack  github/gh-stack  v0.2.1\n";

const HERDR_PLUGINS = JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1" }]);

/** Both Chromium builds start, which is what onboard finds on a machine that can capture. */
const BROWSERS_READY: ChromiumReport = {
  builds: [{ build: "chromium", binary: "/cache/chromium-1243/chrome", missing: [] }, { build: "chromium-headless-shell", binary: "/cache/shell/chrome-headless-shell", missing: [] }],
  unchecked: null,
};

/**
 * The machine onboard runs on: a laptop whose folder `~/repos` holds two checkouts, and whose code host knows an organisation's four repositories. Every program is answered from memory and every file lives in the
 * scratch `world`'s home. `which` finds every program, so herdr is never installed and PATH never changed; both throw if they are asked. The person is at `terminal`.
 */
export function sceneOf(world: World, terminal: Terminal): OnboardDependencies {
  return { ...machineDependencies(world), ...fileDependencies(world), ...terminalDependencies(terminal), ...programDependencies(world.home), ...pluginDependencies(world.home) };
}

/** The deps that say which machine the `world` is, and that a person is at its terminal. */
function machineDependencies(world: World): Pick<OnboardDependencies, "env" | "home" | "platform" | "arch" | "interactive" | "ask" | "now" | "color" | "cwd" | "isRoot"> {
  return {
    env: {}, home: world.home, platform: world.platform, arch: world.arch, interactive: true, ask: async () => "", now: () => new Date("2026-10-20T10:00:00.000Z"),
    color: false, cwd: join(world.home, "repos"), isRoot: () => false,
  };
}

/** The deps that read and write files: real files, and the writes only inside the scratch home of the `world`, while it is there. */
function fileDependencies(world: World): Pick<OnboardDependencies, "readFile" | "writeFile" | "exists" | "isDirectory" | "listDir"> {
  return {
    readFile: (path) => readFileSync(path, "utf8"), writeFile: (path, text) => writeWhileOpen(world, path, text), exists: (path) => existsSync(path),
    isDirectory: (path) => { try { return statSync(path).isDirectory(); } catch { return false; } },
    listDir: (path) => { try { return readdirSync(path); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return []; throw error; } },
  };
}

/** The deps a person answers through: the real prompts on `terminal`, the hidden prompt, and the line printer, each drawn on its screen. */
function terminalDependencies(terminal: Terminal): Pick<OnboardDependencies, "prompts" | "askHidden" | "out"> {
  return {
    prompts: terminal.prompts,
    askHidden: async (question) => { terminal.screen.feed(`${question}\n`); return FAKE_KEY; },
    out: { log: (line: string) => terminal.screen.feed(`${line}\n`) },
  };
}

/** The deps that would run a program or start a service: each answers from memory, so none starts anything. herdr lists its web terminal once a `herdr plugin install` was asked for it. The shell is read at `home`. */
function programDependencies(home: string): Pick<OnboardDependencies, "exec" | "run" | "which" | "ghAs" | "shell" | "diagnose" | "chromium" | "fetch" | "startServices" | "keepListener" | "herdrPlugins"> {
  const keychain = new Map<string, string>();
  let isInstalled = false;
  const run: OnboardDependencies["run"] = (file, commandArguments) => { isInstalled ||= file === "herdr" && commandArguments[0] === "plugin" && commandArguments[1] === "install"; return OK; };
  return {
    exec: (file, commandArguments, options) => execOf({ file, args: commandArguments, input: options?.input }, keychain, run), run, which: () => "/usr/local/bin/tool", ghAs: () => listedGh(),
    shell: { env: {}, home, type: () => null, read: () => null, readlink: () => null, which: () => null, compare: () => ({ kind: "no-install" }), hasInstall: () => false },
    diagnose: async () => [], chromium: () => BROWSERS_READY, fetch: linearKnowsTheKey, herdrPlugins: () => (isInstalled ? HERDR_PLUGINS : null),
    keepListener: () => ({ said: [], failed: [] }),
    startServices: async (names) => names.map((name) => ({ name, ok: true, line: `started the ${name} service`, address: name === "ui" ? "http://127.0.0.1:4748/" : null })),
  };
}

/** The deps for the plugins and what they install: the code host knows an organisation's four repositories and the checkouts in `home`, and herdr and bun are there already, so neither is installed. */
function pluginDependencies(home: string): Pick<OnboardDependencies, "catalog" | "loadPlugins" | "codeHost" | "ensureBun" | "installHerdr" | "putOnPath" | "newestPluginTag"> {
  const host = codeHostWith(home);
  return {
    catalog: defaultCatalog, loadPlugins: (providers, dependencies) => loadEnabled(providers, defaultCatalog(), { deps: dependencies }), codeHost: () => host,
    ensureBun: async () => ({ path: "/h/.bun/bin/bun", installed: false }), newestPluginTag: () => "v0.4.13",
    installHerdr: async () => { throw new Error("must not be asked: herdr is on PATH"); }, putOnPath: () => { throw new Error("must not be asked: nothing was installed"); },
  };
}

/** The code host of the scratch machine, which knows an account and an organisation with four repositories, and the two checkouts in `home`'s `~/repos`, as a person's laptop has. */
function codeHostWith(home: string): ReturnType<typeof createFakeCodeHost> {
  const host = createFakeCodeHost("octo");
  host.seedOwners([{ login: "octo", kind: "account" }, { login: "a11ign", kind: "organisation" }]);
  host.seedRepositories("a11ign", ["a11ign/agent-org", "a11ign/documents", "a11ign/plugin", "a11ign/toolchain"]);
  checkoutAt(join(home, "repos", "agent-org"), "https://github.com/a11ign/agent-org.git");
  checkoutAt(join(home, "repos", "docs-site"), "git@github.com:a11ign/documents.git");
  return host;
}

/**
 * The GitHub CLI as the flow sees it: the stacking extension is listed, and nothing else is asked.
 * @param commandArguments the arguments `gh` is run with
 */
const listGhStacks: ProgramRunner = (commandArguments: string[]) => ({ status: 0, stdout: commandArguments[1] === "list" ? GH_STACK_LISTED : "", stderr: "" });

/** The GitHub CLI's answers for the stacking extension: `listGhStacks`. */
const listedGh = (): ProgramRunner => listGhStacks;

/** Linear knows the key: it is the viewer's, and the step says whose. */
const linearKnowsTheKey: typeof fetch = async () => Response.json({ data: { viewer: { id: "u1", name: "Casey Chairman", email: "casey@example.com" } } }, { status: 200 });

/** What the `program` a plugin's step runs answers: `security` is the Keychain held in `keychain`, `gh` lists the extension, `which codex` finds one, and every other program is `run`, which answers exit 0. */
function execOf(program: Program, keychain: Map<string, string>, run: OnboardDependencies["run"]): RunResult {
  if (program.file === "security") return keychainAnswer(program, keychain);
  if (program.file === "gh") return { status: 0, stdout: program.args[1] === "list" ? GH_STACK_LISTED : "", stderr: "" };
  if (program.file === "which" && program.args[0] === "codex") return { status: 0, stdout: "/usr/local/bin/codex\n", stderr: "" };
  return run(program.file, [...program.args]);
}

/** What `security` answers for the `program`: `find-generic-password` reads a service from the `keychain` map, and `-i` stores the key that the command on its input adds. */
function keychainAnswer(program: Program, keychain: Map<string, string>): RunResult {
  const [command, , service] = program.args;
  if (command === "-i") return storedInto(keychain, program.input ?? "");
  const key = keychain.get(service);
  return key === undefined ? { status: 44, stdout: "", stderr: "could not be found" } : { status: 0, stdout: `${key}\n`, stderr: "" };
}

/** Stores the fake key in `keychain` under the service that the `add-generic-password` `command` names (`-s`). */
function storedInto(keychain: Map<string, string>, command: string): RunResult {
  keychain.set(/-s "([^"]+)"/.exec(command)?.[1] ?? "", FAKE_KEY);
  return OK;
}

/** Writes `text` at `path` in the scratch home of the `world`, unless the run that made it has ended. THROWS then, so a flow that outlives its run cannot make its directory again. */
function writeWhileOpen(world: World, path: string, text: string): void {
  if (!world.open()) throw new Error("the transcript run has ended, and its scratch home with it");
  writeWithin(world.home, path, text);
}

/** Writes `text` at `path`, made private, when `path` is inside `home`. THROWS for any other path: the flow writes in its scratch home only. */
export function writeWithin(home: string, path: string, text: string): void {
  const inside = relative(home, path);
  if (inside.startsWith("..") || isAbsolute(inside)) throw new Error(`the transcript run would write outside its scratch home: ${path}`);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text, { mode: 0o600 });
}

/** Makes a main checkout at `path` whose `origin` is `url`. */
function checkoutAt(path: string, url: string): void {
  mkdirSync(join(path, ".git"), { recursive: true });
  writeFileSync(join(path, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
}
