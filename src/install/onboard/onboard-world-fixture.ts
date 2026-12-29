import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { loadEnabled } from "../../plugins/loader.ts";
import type { ExecOptions } from "../../plugins/manifest.types.ts";
import { defaultCatalog } from "../../plugins/registry.ts";
import type { Program, ProgramRunner } from "../gh-account.types.ts";
import type { OnboardDependencies, OnboardOptions } from "../onboard.ts";
import type { ChromiumReport } from "../programs/chromium.types.ts";
import type { Prompts } from "../prompts.types.ts";
import type { RunResult } from "../service.ts";
import type { ProfileRepository } from "./onboard-profile.types.ts";
import type { CallRecord, Fake, HomeOf, Marketplace, OnboardedHost,ProgramCall, RunOverride, RunProgram, Seen } from "./onboard-world-fixture.types.ts";

export const STACK_LISTED = "gh stack  github/gh-stack  v0.2.1\n";
/** The GitHub CLI as the tests see it by default: the stack extension is listed, and nothing else is asked. */
/**
 * The GitHub CLI's answer to `commandArguments`: the stack extension is listed for `gh ... list`.
 * @param commandArguments the arguments `gh` is run with
 */
const listGhStacks = (commandArguments: string[]): Program => ({ status: 0, stdout: commandArguments[1] === "list" ? STACK_LISTED : "", stderr: "" });
const listedGh = (): ProgramRunner => listGhStacks;
const OK: RunResult = { status: 0, stdout: "", stderr: "" };
/**
 * The lines onboard printed, without the indent a ✓ or ✗ line puts on its details, so a sentence is compared as it was written.
 * @param lines the lines onboard printed, as the test receives them
 */
export const trimmed = (lines: readonly string[]): string[] => lines.map((line) => line.trim());

export const KEY = "lin_api_SECRETSECRETSECRET";
export const PEM = "-----BEGIN PRIVATE KEY-----\nSECRETPEMSECRET\n-----END PRIVATE KEY-----\n";
export const PLUGIN = "example@example-marketplace";
const REPO = "example-org/example-plugin";
export const TERMINAL = "http://127.0.0.1:7318/?ws={workspace}&pane={pane}&view=terminal";
export const options = (over: Partial<OnboardOptions> = {}): OnboardOptions => ({
  repos: [], keychain: undefined, keyFile: undefined, profile: undefined, start: true, terminal: true, autoUpdate: true, updateChannel: undefined, verbose: false, ...over,
});
export const PLUGINS = JSON.stringify([{ plugin_id: "devswha.herdr-web-ui", plugin_root: "/h/.config/herdr/plugins/github/devswha.herdr-web-ui-1" }]);
/** The contract the example plugin declares in its installed manifest (A11-137): a planner and a writer, both the same skill. */
const MANIFEST = {
  name: "example", version: "1.0.0",
  metadata: { agentOrg: { contract: "1.0", agentOrg: ">=0.258.0 <1.0.0", provides: { planner: { skill: "example:create-ticket", planFile: "<issue-id>-0001-plan-<slug>.md" }, writer: { skill: "example:create-ticket" } }, needs: { connectors: [], commands: [] } } },
};
/**
 * A profile with invented names, as the README's example shows one: no secret, and the App's identity, which is not one.
 * @param repository the repository the profile lists under `repos`
 */
export const profileOf = (repository: ProfileRepository) => ({
  schema: 1,
  tracker: { provider: "linear", pick: { team: "ZZ" }, workingState: "In Progress", plannedState: "Planned" },
  codeHost: { provider: "github", reviewerApp: { slug: "example-reviewer", appId: 111, installationId: 222 } },
  publish: { provider: "none" }, reviewer: { provider: "atomic" }, exposure: { provider: "local" },
  conventions: { plugin: PLUGIN, marketplace: REPO }, repos: [repository],
});

/**
 * A stand-in for `claude` and `gh` for the example plugin: the marketplace and the install record live in the fake home, as Claude Code keeps them. `homeOf`
 * is read when a program runs, since the home is made by `onboardWorld` after this is.
 */
export function pluginWorld(homeOf: HomeOf) {
  const calls: string[] = [];
  const marketplaces: Marketplace[] = [];
  const runOver = (file: string, commandArguments: string[]): RunResult | undefined => {
    const line = [file, ...commandArguments].join(" ");
    if (!line.startsWith("gh repo view") && !line.startsWith("claude plugin")) return undefined;
    calls.push(line);
    return pluginAnswer(line, marketplaces, homeOf);
  };
  return { calls, runOver };
}

function pluginAnswer(line: string, marketplaces: Marketplace[], homeOf: HomeOf): RunResult {
  if (line === "claude plugin marketplace list --json") return { status: 0, stdout: JSON.stringify(marketplaces), stderr: "" };
  if (line === `claude plugin marketplace add ${REPO}`) {
    marketplaces.push({ name: "example-marketplace", source: "github", repo: REPO });
    return OK;
  }
  if (line === `claude plugin install ${PLUGIN} --scope user`) recordInstall(homeOf());
  return OK;
}

/** Writes the example plugin and its install record into `home`, as Claude Code's install does. */
function recordInstall(home: string): void {
  const installPath = join(home, ".claude", "plugins", "cache", "example", "1.0.0");
  mkdirSync(join(installPath, ".claude-plugin"), { recursive: true });
  writeFileSync(join(installPath, ".claude-plugin", "plugin.json"), JSON.stringify(MANIFEST));
  mkdirSync(join(home, ".claude", "plugins"), { recursive: true });
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: { [PLUGIN]: [{ scope: "user", installPath }] } }));
}

/** Both Chromium builds start, which is what onboard finds on a machine that can capture: the default of these tests. */
export const BROWSERS_READY: ChromiumReport = {
  builds: [{ build: "chromium", binary: "/cache/chromium-1243/chrome", missing: [] }, { build: "chromium-headless-shell", binary: "/cache/shell/chrome-headless-shell", missing: [] }],
  unchecked: null,
};

/** Linear knows the key: it is the viewer's, and the step says whose (A11-222). */
export const linearKnowsTheKey: typeof fetch = async () => Response.json({ data: { viewer: { id: "u1", name: "Casey Chairman", email: "casey@example.com" } } }, { status: 200 });

/** Prompts nobody answers: a test that reaches one has asked a person something it should not have. */
export const NO_PROMPTS: Prompts = {
  pickMany: () => Promise.reject(new Error("a list was shown")), confirm: () => Promise.reject(new Error("a yes or no was asked")), text: () => Promise.reject(new Error("a line was asked")),
};

/**
 * The host file as onboard leaves it, parsed.
 * @param home the fake home whose host file is read
 */
export const hostOf = (home: string) => JSON.parse(readFileSync(join(home, ".atomaut", "host.json"), "utf8")) as OnboardedHost;

/** A machine whose `gh` lists the stacking extension once `install` has run, recording each call's environment and command, and whose host file names the workers' account. */
export function stackDependencies(install: Program) {
  const calls: CallRecord[] = [];
  const base = onboardWorld();
  const exec = stackingExtensionExec(base.deps.exec, install, calls);
  const workers = join(base.home, "workers");
  mkdirSync(join(base.home, ".atomaut"), { recursive: true });
  writeFileSync(join(base.home, ".atomaut", "host.json"), JSON.stringify({ clones: { netbox: base.repo }, tickets: {}, gh: { workers } }));
  return { ...base, deps: { ...base.deps, exec }, calls, workers };
}

function stackingExtensionExec(fallback: OnboardDependencies["exec"], install: Program, calls: CallRecord[]): OnboardDependencies["exec"] {
  let isListed = false;
  return (file, commandArguments, options) => {
    if (file !== "gh") return fallback(file, commandArguments, options);
    calls.push({ command: commandArguments.join(" "), env: options?.env });
    if (commandArguments[1] === "install") {
      if (install.status === 0) isListed = true;
      return install;
    }
    return { status: 0, stdout: isListed ? STACK_LISTED : "", stderr: "" };
  };
}

/**
 * The host file, the profile and the notes are written into a temporary HOME, which is the fake home each test checks. The folder onboard runs in holds nothing, and the code host lists nothing: at a terminal the picker finds nothing to offer and onboard asks for paths.
 * @param over replaces the fake onboard's deps, field by field
 * @param answers the replies the prompts give, in order
 * @param runOver answers a program run before the fake does, or returns undefined to let the fake run it
 */
export function onboardWorld(over: Partial<OnboardDependencies> = {}, answers: string[] = [], runOver: RunOverride = () => undefined) {
  const home = temporaryDirectory("onboard-");
  const repository = join(home, "src", "nbl-ui-netbox");
  mkdirSync(repository, { recursive: true });
  mkdirSync(join(home, ".config", "opencode"), { recursive: true });
  const seen = newSeen();
  const value: OnboardDependencies = {
    ...fakeMachine(home, seen), ...fakeReads(), ...fakeWrites(seen), ...fakeAnswers(seen, answers), ...fakeCatalog(seen),
    ...fakeCodeHost(), ...fakeHerdr(), ...fakeServices(seen), ...fakePrograms(seen, runOver, (file, commandArguments) => value.run(file, commandArguments)), ...over,
  };
  return { deps: value, home, repo: repository, stored: seen.stored, printed: seen.printed, started: seen.started, ran: seen.ran, asked: seen.asked, hidden: seen.hidden, written: seen.written, answers: seen.programAnswers, setPlugins: seen.setPlugins };
}

function newSeen(): Seen {
  let plugins: string | null = null;
  return {
    stored: new Map<string, string>(), printed: [], started: [], ran: [], asked: [], hidden: [], written: [], programAnswers: {},
    currentPlugins: () => plugins, setPlugins: (text) => { plugins = text; },
  };
}

function fakeMachine(home: string, seen: Seen): Fake<"env" | "home" | "platform" | "arch" | "interactive" | "cwd" | "now" | "which" | "isRoot" | "color" | "out" | "shell"> {
  return {
    env: {}, home, platform: "darwin", arch: "arm64", interactive: false, cwd: join(home, "repos"), now: () => new Date("2026-10-20T10:00:00.000Z"),
    which: () => "/usr/local/bin/tool", isRoot: () => false, color: false, out: { log: (line: string) => { seen.printed.push(line); } },
    shell: { env: {}, home, type: () => null, read: () => null, readlink: () => null, which: () => null, compare: () => ({ kind: "no-install" }), hasInstall: () => false },
  };
}

function fakeReads(): Fake<"readFile" | "exists" | "isDirectory" | "listDir"> {
  return { readFile: (path) => readFileSync(path, "utf8"), exists: (path) => existsSync(path), isDirectory: (path) => isDirectoryAt(path), listDir: (path) => listDirectoryAt(path) };
}

function isDirectoryAt(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function listDirectoryAt(path: string): string[] {
  try {
    return readdirSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function fakeWrites(seen: Seen): Fake<"writeFile"> {
  return {
    writeFile: (path, text) => {
      seen.written.push(path);
      if (path.endsWith(".key")) seen.stored.set(`file:${path}`, text.trim());
      mkdirSync(join(path, ".."), { recursive: true });
      writeFileSync(path, text, { mode: 0o600 });
    },
  };
}

function fakeAnswers(seen: Seen, answers: string[]): Fake<"ask" | "askHidden" | "prompts" | "fetch"> {
  return {
    ask: async (question) => { seen.asked.push(question); return answers.shift() ?? ""; },
    askHidden: async (question) => { seen.hidden.push(question); return KEY; },
    prompts: NO_PROMPTS, fetch: linearKnowsTheKey,
  };
}

function fakeCatalog(seen: Seen): Fake<"catalog" | "loadPlugins" | "herdrPlugins" | "newestPluginTag"> {
  return {
    catalog: defaultCatalog,
    loadPlugins: (providers, pluginDependencies) => loadEnabled(providers, defaultCatalog(), { deps: pluginDependencies }),
    herdrPlugins: () => seen.currentPlugins(),
    newestPluginTag: () => "v0.4.13",
  };
}

function fakeCodeHost(): Fake<"codeHost" | "ghAs"> {
  return {
    codeHost: () => {
      const host = createFakeCodeHost();
      host.seedOwners(null);
      return host;
    },
    ghAs: () => listedGh(),
  };
}

function fakeHerdr(): Fake<"ensureBun" | "installHerdr" | "putOnPath"> {
  return {
    ensureBun: async () => ({ path: "/h/.bun/bin/bun", installed: false }),
    installHerdr: async () => { throw new Error("must not be asked: herdr is on PATH"); }, putOnPath: () => { throw new Error("must not be asked"); },
  };
}

function fakeServices(seen: Seen): Fake<"diagnose" | "chromium" | "startServices" | "keepListener"> {
  return {
    diagnose: async () => [],
    chromium: () => BROWSERS_READY,
    keepListener: () => ({ said: [], failed: [] }),
    startServices: async (names) => {
      seen.started.push(...names);
      return names.map((name) => ({ name, ok: true, line: `started the ${name} service`, address: name === "ui" ? "http://127.0.0.1:4748/" : null }));
    },
  };
}

function fakePrograms(seen: Seen, runOver: RunOverride, run: RunProgram): Fake<"exec" | "run"> {
  return {
    exec: (file, commandArguments, execOptions) => answerProgram({ seen, file, args: commandArguments, execOptions }) ?? run(file, [...commandArguments]),
    run: recordedRun(seen, runOver),
  };
}

function answerProgram({ seen, file, args, execOptions }: ProgramCall): RunResult | undefined {
  if (file === "security" && args[0] === "find-generic-password") return keychainRead(seen, args);
  if (file === "security" && args[0] === "-i") return keychainWrite(seen, execOptions);
  if (file === "gh") return { status: 0, stdout: args[1] === "list" ? STACK_LISTED : "", stderr: "" };
  if (file === "which" && args[0] === "codex") return { status: 0, stdout: "/usr/local/bin/codex\n", stderr: "" };
  return undefined;
}

function keychainRead(seen: Seen, commandArguments: readonly string[]): RunResult {
  const key = seen.stored.get(`keychain:${commandArguments[2]}`);
  return key === undefined ? { status: 44, stdout: "", stderr: "could not be found" } : { status: 0, stdout: `${key}\n`, stderr: "" };
}

function keychainWrite(seen: Seen, execOptions: ExecOptions | undefined): RunResult {
  seen.stored.set(`keychain:${/-s "([^"]+)"/.exec(execOptions?.input ?? "")?.[1]}`, KEY);
  return OK;
}

function recordedRun(seen: Seen, runOver: RunOverride): RunProgram {
  return (file, commandArguments) => {
    const override = runOver(file, commandArguments);
    if (override !== undefined) return override;
    seen.ran.push([file, ...commandArguments].join(" "));
    if (file === "herdr" && commandArguments[0] === "plugin" && commandArguments[1] === "install") seen.setPlugins(PLUGINS);
    return (seen.programAnswers[`${file} ${commandArguments[0]} ${commandArguments[1]}`] ?? (() => OK))(commandArguments);
  };
}

/** Every file under `directory`, with its text: what a second run must leave exactly as it was. */
export function snapshot(directory: string): Record<string, string> {
  const files: Record<string, string> = {};
  const names = readdirSync(directory, { recursive: true, withFileTypes: false }) as string[];
  for (const name of names) {
    const path = join(directory, name);
    if (statSync(path).isFile()) files[name] = readFileSync(path, "utf8");
  }
  return files;
}

/**
 * A profile for the example laptop in `home`, naming `repository` as its one checkout.
 * @param home the fake home the profile is written into
 * @param repository the checkout the profile names
 */
export function seedProfile(home: string, repository: string): void {
  mkdirSync(join(home, ".atomaut", "profiles"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "profiles", "example-laptop.json"), JSON.stringify(profileOf({ name: "example-app", path: repository })));
}

export const seedExposure = (home: string, exposure: Record<string, unknown>) => {
  mkdirSync(join(home, ".atomaut"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "host.json"), JSON.stringify({ tickets: { providers: { exposure } } }));
};

/**
 * The folder onboard runs in, with two checkouts the code host knows.
 * @param over replaces the fake onboard's deps, field by field
 * @param answers the replies the prompts give, in order
 */
export function laptop(over: Partial<OnboardDependencies> = {}, answers: string[] = []) {
  const world = onboardWorld({ interactive: true, platform: "linux", prompts: pressEnter(), ...over }, answers);
  checkoutAt(join(world.home, "repos", "agent-org"), "https://github.com/a11ign/agent-org.git");
  checkoutAt(join(world.home, "repos", "docs-site"), "git@github.com:a11ign/documents.git");
  return world;
}

/** Prompts that answer each list with what it starts ticked, every yes or no with No, and every line with what it starts as. */
export function pressEnter(): Prompts {
  return { pickMany: async ({ ticked }) => [...ticked], confirm: async () => false, text: async ({ initial }) => initial };
}

/** Makes a main checkout at `path` whose `origin` is `url`. */
function checkoutAt(path: string, url: string): void {
  mkdirSync(join(path, ".git"), { recursive: true });
  writeFileSync(join(path, ".git", "config"), `[remote "origin"]\n\turl = ${url}\n`);
}
