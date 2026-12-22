/**
 * Split out of `src/install/onboard.ts` so every part stays within 500 lines (max-lines burndown, module 44 declarations).,Moved: FLAGS, HerdrStepDeps, OnboardDeps, OnboardOptions, OnboardRefusal, ServiceOutcome, Session, ask, askRepositories, cloneMissing, clonesOf, commandOptions, confirmedOrStopped, contractOf, conventionKeys, conventionSettings, diskDeps, expandHome, firstLine, houseNotesOf, inHome, installDeps, installIntegration, installLibraries, installPlugin, installShim, isObject, jsonOrRefuse, parseRepo, pickOrRefuse, pickedRepositories, profileFor, profileRepos, programDeps, readHostText, readSavedProfile, repoOfProfile, sayChecks, sayEnding, sayNext, setUpCommand, textOrRefuse, whichOn, writeHostFiles. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, delimiter, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { type Providers } from "../ticket-mode/providers.ts";
import { type LoadResult } from "../plugins/loader.ts";
import type { Catalog, PluginDeps } from "../plugins/manifest.ts";
import { readPluginContract, type Contract } from "../ticket-mode/plugin-contract.ts";
import { hasTicketOnlyShape } from "../ticket-mode/ticket-only-shape.ts";
import { hostPointerPath, readOrNull, type Env } from "./paths.ts";
import { ensureBun, realBunDeps } from "./bun.ts";
import { chromiumReport, PLAYWRIGHT_CLI, type ChromiumReport } from "./chromium.ts";
import {
  updateChannelPath, type RunResult, type ServiceName, type UpdateChannel,
} from "./service.ts";
import { herdrConfigDir } from "./terminal.ts";
import { installHerdr, realHerdrInstallDeps, TOOL_HERDR_VERSION } from "./herdr-install.ts";
import {
  integrationInstallCommand, newestPluginTag, type HerdrIntegration,
} from "./herdr-upkeep.ts";
import { writeAtomic } from "./write-atomic.ts";
import { defaultGh } from "../lib/tool-version-agreement.ts";
import { asAccount, type Account, type ProgramRunner } from "./gh-account.ts";
import {
  askProfile, parseProfile, profilePathOf, profileText, ProfileRefusal, type Profile,
  type ProfileRepo,
} from "./onboard-profile.ts";
import {
  installConventions, runProgram, stateOfRecord, type ConventionsStep,
} from "./plugin-install.ts";
import { houseNotes, type HouseNotes } from "./house-notes.ts";
import { defaultDoctorDeps, diagnose, report, type Check } from "./doctor.ts";
import { repoCloneArgs } from "../ticket-port/repo-args.ts";
import type { CodeHost } from "../plugins/contracts/code-host.ts";
import { pickRepositories, type PickedRepository } from "./onboard-repos.ts";
import { PromptCancelled, type Prompts } from "./prompts.ts";
import { type OnboardOutput } from "./onboard-output.ts";
import { shimTextFor, writeLauncher } from "./launcher.ts";
import { checkCommand, fixDepsFor } from "./shell-command-cli.ts";
import { realShellDeps, shellContext, type ShellContext, type ShellDeps } from "./shell-command.ts";
import { currentLink, toolDir } from "./tool-versions.ts";

export type OnboardOptions = Readonly<{
  repos: readonly string[];
  keychain: string | undefined;
  keyFile: string | undefined;
  /** The profile to set up from: a name under `<ATOMAUT_HOME>/profiles`, or a path with a `/` (`--profile`). Undefined keeps the flags-only path. */
  profile: string | undefined;
  start: boolean;
  /** Set up the web terminal (`--no-terminal` leaves it alone). */
  terminal: boolean;
  /** Register the auto-update service (`--no-auto-update` does not). */
  autoUpdate: boolean;
  /** The channel auto-update follows, written to `<home>/update-channel`; undefined leaves the file as it is. */
  updateChannel: UpdateChannel | undefined;
  /** Show the internal lines too (`--verbose`): the commands, the plugin names, each service (A11-222). */
  verbose: boolean;
}>;

export type OnboardDeps = Readonly<{
  env: Env;
  home: string;
  platform: NodeJS.Platform;
  /** The CPU (`process.arch`): which herdr build this machine takes, and the hand command that names it (A11-223). */
  arch: string;
  /** A person is at the terminal, so what no flag gave can be asked. */
  interactive: boolean;
  ask: (question: string) => Promise<string>;
  /** Ask without echoing what is typed. */
  askHidden: (question: string) => Promise<string>;
  /** Runs a program for a plugin's onboard steps (`security`, `claude mcp`): its exit status and what it printed. `inherit` gives it this terminal, for a prompt that does not echo. */
  exec: PluginDeps["exec"];
  /** The registry's catalog (A11-158): which plugins a provider block may name. A test passes its own. */
  catalog: () => Catalog;
  /** The bundled plugins the providers enable, loaded (A11-159): a test injects its own, so no plugin module is imported. */
  loadPlugins: (providers: Providers, pluginDeps: PluginDeps) => Promise<LoadResult>;
  readFile: (path: string) => string;
  writeFile: (path: string, text: string) => void;
  /** Whether a path exists: the profile and the plugin's record. */
  exists: (path: string) => boolean;
  isDirectory: (path: string) => boolean;
  /** The names in a directory; THROWS when it cannot be read, which the picker says: the checkouts onboard finds in the folder it runs in (A11-186). */
  listDir: (path: string) => string[];
  /** The folder onboard runs in (A11-186): where it looks for checkouts first, and where it clones to by default. */
  cwd: string;
  /** The code host, loaded only when a person is asked for repositories at a terminal (A11-186). */
  codeHost: () => CodeHost;
  /** Picking from a list, yes or no, and a prefilled line: how a terminal is asked for repositories (A11-186). */
  prompts: Prompts;
  now: () => Date;
  /** The `fetch` a plugin's steps reach the network with: the Linear step checks the key against Linear (A11-222). */
  fetch: typeof fetch;
  /** Draw ✓ and ✗ in colour (A11-222): a terminal is attached and `NO_COLOR` is not set. */
  color: boolean;
  /** The `bun` this machine has, installed into `~/.bun/bin` when it has none. */
  ensureBun: () => Promise<{ path: string; installed: boolean }>;
  /** Put the herdr this release pins into herdr's install dir (A11-223); THROWS `HerdrInstallRefusal` with the reason when it cannot. */
  installHerdr: () => Promise<{ path: string; version: string }>;
  /** Put `dir` last on this process's PATH (so it shadows nothing the person already has), so the herdr just installed is found by the steps and services that follow. */
  putOnPath: (dir: string) => void;
  /** The text of herdr's `plugins.json`, or null. */
  herdrPlugins: () => string | null;
  /** The newest release tag of a herdr plugin's GitHub repository (A11-184); throws with the reason when it cannot be read or the repository has none. */
  newestPluginTag: (repo: string) => string;
  /** Run a program (`herdr`, `claude`, `gh`) with `env` added to this process's, and say what it returned. */
  run: (file: string, args: string[], env?: Env) => RunResult;
  /** The first executable called `name` on PATH, or null. */
  which: (name: string) => string | null;
  /** The GitHub CLI as `account` (A11-106): the gh stack extension is listed and installed through it. */
  ghAs: (account: Account) => ProgramRunner;
  /** What the person's login shell runs for `atomaut`, and the copy it ends in (A11-285). A test injects one, so no shell is started. */
  shell: ShellDeps;
  /** The checks `atomaut doctor` runs, read now: printed as onboard's last report (A11-145). */
  diagnose: () => Promise<Check[]>;
  /** The Chromium builds this machine has, read now: onboard installs what is missing, and says what it cannot (A11-151). */
  chromium: () => ChromiumReport;
  /** Whether this process runs as root, so the system libraries are installed without `sudo` (A11-151). */
  isRoot: () => boolean;
  /** Start the named services, in order. @returns what became of each */
  startServices: (names: readonly ServiceName[]) => Promise<ServiceOutcome[]>;
  out: Pick<Console, "log">;
}>;

export class OnboardRefusal extends Error {}

/** The deps of one run: the injected ones, and the output every step speaks through (A11-222). */
export type Session = OnboardDeps & Readonly<{ say: OnboardOutput }>;

/** What onboard's herdr step reads of the machine (HEY-19): the part of `OnboardDeps` it touches, and the output it speaks through. */
export type HerdrStepDeps = Pick<OnboardDeps, "which" | "exists" | "env" | "home" | "platform" | "arch" | "installHerdr" | "putOnPath"> & Readonly<{ say: OnboardOutput }>;

/** What became of one service onboard started: whether it runs the way it should, the line that says so, and where it is served when it is. */
export type ServiceOutcome = Readonly<{ name: ServiceName; ok: boolean; line: string; address: string | null }>;

/** The command line's flags. */
const FLAGS = {
  repo: { type: "string", multiple: true, default: [] }, "linear-keychain": { type: "string" }, "linear-key-file": { type: "string" },
  profile: { type: "string" }, "no-start": { type: "boolean", default: false }, "no-terminal": { type: "boolean", default: false },
  "no-auto-update": { type: "boolean", default: false }, "update-channel": { type: "string" }, verbose: { type: "boolean", default: false },
} satisfies ParseArgsConfig["options"];

export function commandOptions(args: string[]): OnboardOptions {
  const { values } = parseArgs({ args, strict: true, options: FLAGS });
  const channel = values["update-channel"];
  if (channel !== undefined && channel !== "release" && channel !== "main") throw new OnboardRefusal(`--update-channel ${channel} is not release or main`);
  return {
    repos: values.repo, keychain: values["linear-keychain"], keyFile: values["linear-key-file"], profile: values.profile, start: !values["no-start"],
    terminal: !values["no-terminal"], autoUpdate: !values["no-auto-update"], updateChannel: channel, verbose: values.verbose,
  };
}

export function diskDeps() {
  return {
    readFile: (path) => readFileSync(path, "utf8"), writeFile: (path, text) => writeAtomic(path, text, 0o600),
    exists: (path) => existsSync(path),
    isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
    listDir: (path) => readdirSync(path),
  } satisfies Partial<OnboardDeps>;
}

export function installDeps(home: string) {
  return {
    ensureBun: () => ensureBun(realBunDeps({ home, env: process.env, platform: process.platform, arch: process.arch })),
    installHerdr: () => installHerdr(realHerdrInstallDeps({ home, env: process.env, platform: process.platform, arch: process.arch })),
    putOnPath: (dir) => { process.env.PATH = [process.env.PATH, dir].filter(Boolean).join(delimiter); },
    herdrPlugins: () => readOrNull(join(herdrConfigDir(process.env, home), "plugins.json")),
    newestPluginTag: (repo) => newestPluginTag(repo),
  } satisfies Partial<OnboardDeps>;
}

export function programDeps(home: string) {
  return {
    run: runProgram,
    which: (name) => whichOn(name, process.env),
    ghAs: (account) => asAccount(defaultGh, account),
    shell: realShellDeps(process.env, home, toolDir(process.env, home)),
    diagnose: () => diagnose(defaultDoctorDeps()),
    chromium: () => chromiumReport(),
    isRoot: () => process.getuid?.() === 0,
  } satisfies Partial<OnboardDeps>;
}

/**
 * The settings the conventions plugin adds to the tickets onboard writes: `pluginKeys` are the contract's keys, empty when no plugin is installed, and
 * `prReview` the skill the profile asks for when it sets `prReview`. `profile` is the profile, `plugin` the install step and `contract` what it provides.
 */
export function conventionSettings(profile: Profile | null, plugin: ConventionsStep | null, contract: Contract | null): { pluginKeys: Record<string, unknown>; prReview: string | undefined } {
  const pluginKeys = plugin?.installPath === null || plugin === null ? {} : conventionKeys(profile?.conventions?.plugin ?? "", contract);
  const prReview = profile?.conventions?.prReview === true ? contract?.provides.prReview?.skill : undefined;
  return { pluginKeys, prReview };
}

/**
 * What the house notes come to for `profile`: reads them for the tickets `tickets` holds, says the line they are ready on when there is one, and writes
 * every file a note asks for, returning the notes (`profile` has none gives null). `profile` is the profile, `tickets` the host's tickets and `deps`
 * the session's dependencies.
 */
export function houseNotesOf(profile: Profile | null, tickets: Record<string, unknown>, deps: Session): HouseNotes | null {
  const notes = profile === null ? null : houseNotes({ env: deps.env, home: deps.home, keys: tickets, exists: deps.exists, read: deps.readFile, profile: profile.notes });
  if (notes !== null && notes.lines.length > 0) deps.say.done("House notes ready", ...notes.lines);
  for (const write of notes?.writes ?? []) deps.writeFile(write.path, write.text);
  return notes;
}

/** Says through `deps` whether this machine is set up, by the failures said so far, and what to run next, with the board's address from `services`. */
export function sayEnding(services: readonly ServiceOutcome[], deps: Session): void {
  const problems = deps.say.failures();
  deps.say.note("");
  if (problems === 0) deps.say.succeeded("atomaut is set up on this machine.");
  else deps.say.incomplete(`atomaut is not fully set up: ${problems === 1 ? "1 step above needs" : `${problems} steps above need`} fixing.`);
  sayNext(services.find(({ name }) => name === "ui")?.address ?? null, deps.say);
}

/** The answer to `message` asked through `prompts`, yes by default, or null when the person stopped the question. */
export async function confirmedOrStopped(prompts: Prompts, message: string): Promise<boolean | null> {
  try {
    return await prompts.confirm({ message, initial: true });
  } catch (err) {
    if (err instanceof PromptCancelled) return null;
    throw err;
  }
}

/**
 * Says each doctor check that failed (doctor's own rule: a check passes when `ok`), as a ✗ line with its fix. The whole report is for `--verbose`.
 * @param checks the doctor's checks, each failed one said with its fix
 * @param say where the check lines are said
 * @param said the names of checks a step already said, and counted (`setUpCommand` says `atomaut command`): a failing row of one points at that line and is not counted twice
 */
export function sayChecks(checks: readonly Check[], say: OnboardOutput, said: ReadonlySet<string>): void {
  for (const check of checks.filter(({ ok }) => !ok)) {
    if (said.has(check.name)) say.failedAbove(`${check.name}: ${check.detail}`);
    else say.failed(`${check.name}: ${check.detail}`, check.fix ?? "");
  }
  // A warning row passes (`ok`) and is worth reading: it is drawn, and does not count against the machine.
  for (const check of checks.filter(({ ok, warning }) => ok && warning === true)) say.warning(`${check.name}: ${check.detail}`, check.fix ?? "");
  say.detail(report(checks));
}

/** The commands to run next, aligned as install.sh's `Next:` block is. */
function sayNext(board: string | null, say: OnboardOutput): void {
  const row = (command: string, words: string): string => `  ${command.padEnd(22)}${words}`;
  say.note("\nNext:");
  if (board !== null) say.note(row("open the board", board));
  say.note(row("atomaut ticket:pair", "pair a browser with the board (add --terminal for the worker terminal)"));
  say.note(row("atomaut doctor", "check everything works"));
}

/**
 * The `atomaut` command (A11-285): on a ticket-only host (`hasTicketOnlyShape`), the shim that always runs `<tool>/current` is written when there is none; then the same check and fix `install.sh` ends with
 * runs, and says what it replaced and where the backup is. An org host's launcher belongs to `host:install`, so it is not written here. Nothing is done where there is no installed tool: the shim would
 * run nothing. A person at a terminal is asked before a definition is replaced; unattended, it is replaced and said.
 * @returns whether the shell's `atomaut` still runs another copy, said as a ✗ here
 */
export async function setUpCommand(host: Readonly<Record<string, unknown>>, deps: Session): Promise<boolean> {
  const context = shellContext(deps.env, deps.home, JSON.stringify(host));
  if (!deps.exists(join(currentLink(context.tool), "src", "bin.ts"))) return false;
  if (hasTicketOnlyShape(host)) installShim(context, deps);
  const confirm = () => deps.prompts.confirm({ message: "Replace it with the installed command? A backup is kept.", initial: true });
  const outcome = await checkCommand({ fix: true, ask: deps.interactive }, { shell: deps.shell, context, fix: fixDepsFor(context, deps.env, deps.now), confirm });
  for (const line of outcome.fixed) deps.say.done(`atomaut command: ${line}`);
  if (outcome.after.ok) return false;
  deps.say.failed(`${outcome.after.name}: ${outcome.after.detail}${outcome.refused === null ? "" : ` (${outcome.refused})`}`, outcome.after.fix ?? "");
  return true;
}

/** Writes the shim into `binDir` when there is none there, and says so. */
function installShim({ binDir, tool }: ShellContext, deps: Session): void {
  const shim = join(binDir, "atomaut");
  if (deps.exists(shim)) return;
  writeLauncher(shim, shimTextFor(tool));
  deps.say.done("The atomaut command installed", inHome(shim, deps.home));
}

/** The host file, its pointer and, when one is given, the update channel: each written whole, and the repositories it offers said. */
export function writeHostFiles({ hostFile, next, updateChannel }: Readonly<{ hostFile: string; next: Record<string, unknown>; updateChannel: UpdateChannel | undefined }>, deps: Session) {
  deps.writeFile(hostFile, `${JSON.stringify(next, null, 2)}\n`);
  deps.writeFile(hostPointerPath(deps.env, deps.home), `${hostFile}\n`);
  if (updateChannel !== undefined) deps.writeFile(updateChannelPath(deps.env, deps.home), `${updateChannel}\n`);
  const names = Object.keys(next.clones as Record<string, string>).sort();
  deps.say.done(`Settings written to ${inHome(hostFile, deps.home)} (${names.length === 1 ? "1 repository" : `${names.length} repositories`})`, names.join(", "));
}

/** The clone map: the profile's repositories, then the `--repo` flags, which override them by name. A checkout a profile names that is missing is cloned. */
export async function clonesOf(options: OnboardOptions, profile: Profile | null, host: Record<string, unknown>, deps: Session): Promise<Record<string, string>> {
  const clones: Record<string, string> = isObject(host.clones) ? { ...(host.clones as Record<string, string>) } : {};
  for (const repo of profile?.repos ?? []) {
    const [name, path] = repoOfProfile(repo, deps);
    clones[name] = path;
  }
  const asking = profile === null && options.repos.length === 0 && deps.interactive;
  const picked = asking ? await pickedRepositories(clones, deps) : null;
  // A name the host file holds is kept as it is: the picker shows it as kept, at the path the file has.
  for (const { name, path } of picked ?? []) clones[name] ??= path;
  for (const repo of picked === null && asking ? await askRepositories(deps) : options.repos) {
    const [name, path] = parseRepo(repo, deps);
    clones[name] = path;
  }
  if (Object.keys(clones).length === 0) throw new OnboardRefusal("no repository to offer: give at least one --repo <name>=<path>, or a profile that names one");
  return clones;
}

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * A profile's repository, as `[name, path]`. A checkout that is not there is cloned as the person's own GitHub login, when the profile names its repository;
 * one that is not there and has no repository to clone is refused by name.
 */
function repoOfProfile(repo: ProfileRepo, deps: Session): [string, string] {
  const path = resolve(expandHome(repo.path, deps.home));
  if (!isAbsolute(path)) throw new OnboardRefusal(`repos ${repo.name}: the checkout must be an absolute path, or start with ~/`);
  if (!deps.isDirectory(path)) cloneMissing(repo, path, deps);
  return [repo.name, path];
}

function cloneMissing({ name, remote }: ProfileRepo, path: string, deps: Session): void {
  if (remote === undefined) throw new OnboardRefusal(`repos ${name}: ${path} is not a directory, and the profile names no repository to clone it from`);
  const cloned = deps.ghAs({})(repoCloneArgs(remote, path));
  if (cloned.status !== 0) throw new OnboardRefusal(`could not clone ${remote} to ${path}: ${firstLine(cloned)}. Run \`gh auth login\`, then onboard again.`);
  deps.say.done(`${remote}  ${inHome(path, deps.home)}`);
}

/** The keys a conventions plugin sets: the plugin, and the plan's file pattern with the planner and writer runs its contract provides (A11-137). */
function conventionKeys(plugin: string, contract: Contract | null): Record<string, unknown> {
  const planner = contract?.provides.planner;
  const writer = contract?.provides.writer;
  return {
    plugins: [plugin],
    ...(planner === undefined ? {} : {
      plan: "-plan-[^/]*\\.md$",
      planner: { run: `Run the ${planner.skill} skill with this request: unattended: plan {keys} into {dir}` },
    }),
    ...(writer === undefined ? {} : { writer: { run: `Run the ${writer.skill} skill for this request: {request}. Write each draft under {dir}/drafts.` } }),
  };
}

/** The contract the plugin declares in its installed manifest, or null when it declares none this reads; a malformed one is said, and not used. */
export function contractOf(installPath: string, deps: Session): Contract | null {
  const read = readPluginContract(installPath, { read: deps.readFile });
  if (read.kind === "found") return read.contract;
  if (read.kind === "malformed") deps.say.failed("The conventions plugin's skills are not set", `its declared contract is malformed: ${read.why}`);
  return null;
}

/** The conventions plugin's install, as onboard runs it: from its repository, for every session, and read back (`plugin-install.ts`). */
export function installPlugin(conventions: NonNullable<Profile["conventions"]>, deps: Session): ConventionsStep {
  return installConventions({ plugin: conventions.plugin, repo: conventions.marketplace }, {
    run: deps.run,
    stateOf: stateOfRecord(deps.home, { read: deps.readFile, exists: deps.exists, record: join(deps.home, ".claude", "plugins", "installed_plugins.json") }),
  }, deps.ghAs({}));
}

/** Installs the browsers' system libraries for `deps`, as root or through `sudo -n`. @returns the note of an install that failed, if it did */
export function installLibraries(deps: Session): string[] {
  const libraries = deps.isRoot()
    ? deps.run("node", [PLAYWRIGHT_CLI, "install-deps", "chromium"])
    : deps.run("sudo", ["-n", "node", PLAYWRIGHT_CLI, "install-deps", "chromium"]);
  return libraries.status === 0 ? [] : [`the Chromium libraries did not install: ${firstLine(libraries)}`];
}

/** What installing one integration did: the sentence for `--verbose` when it installed, or why it did not and the command to run. */
export function installIntegration(name: HerdrIntegration, deps: Session): Readonly<{ done: string; failure: string | null }> {
  const command = integrationInstallCommand(name);
  if (deps.which("herdr") === null) return { done: "", failure: `herdr is not on PATH. Run \`atomaut onboard\`, which installs herdr ${TOOL_HERDR_VERSION}, then run \`${command}\`.` };
  const result = deps.run("herdr", ["integration", "install", name]);
  return result.status === 0 ? { done: `installed herdr's ${name} integration`, failure: null } : { done: "", failure: `${firstLine(result)}. Run \`${command}\`.` };
}

export const firstLine = (result: RunResult) => (result.stderr || result.stdout).trim().split("\n")[0] || `exit ${result.status}`;

export function textOrRefuse(hostFile: string, deps: Session): string {
  try {
    return deps.readFile(hostFile);
  } catch (error) {
    throw new OnboardRefusal(`${hostFile} cannot be read (${(error as Error).message}), so onboard will not write over it. Fix its permissions, then run onboard again.`);
  }
}

export function jsonOrRefuse(path: string, text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new OnboardRefusal(`${path} is not valid JSON, so onboard will not write over it. Fix or move it, then run onboard again.`);
  }
}

/**
 * The profile to set up from: read when its file is there, else asked for at a terminal and written there (mode 600), else refused by name. The questions
 * are asked of the repositories `--repo` names, or asked for when none was given.
 */
export async function profileFor(options: OnboardOptions, held: Readonly<Record<string, string>>, deps: Session): Promise<Profile> {
  const path = profilePathOf(options.profile ?? "", deps.env, deps.home);
  if (deps.exists(path)) return readSavedProfile({ path, deps });
  if (!deps.interactive) {
    throw new OnboardRefusal(`there is no profile at ${path}. A profile is the answers onboard asks, saved as JSON with no secret in it; run \`atomaut onboard --profile ${options.profile}\` at a terminal to answer them and write it there, or copy one from another machine to ${path}.`);
  }
  const profile = await askProfile({ ask: deps.ask }, await profileRepos(options, held, deps), deps.catalog());
  deps.writeFile(path, profileText(profile));
  deps.say.done(`Answers saved to ${inHome(path, deps.home)}: copy it to set up another machine; it holds no secret`);
  return profile;
}

function readSavedProfile({ path, deps }: { path: string; deps: Session; }): Profile {
  try {
    return parseProfile(deps.readFile(path), deps.catalog());
  } catch (err) {
    if (err instanceof ProfileRefusal) throw new OnboardRefusal(`${path}: ${err.message}`);
    throw err;
  }
}

/** What the profile records of the repositories: `--repo`'s, else those picked from the folder and the code host (each with its repository, so a copy of the profile clones them), else those named by path. */
async function profileRepos(options: OnboardOptions, held: Readonly<Record<string, string>>, deps: Session): Promise<ProfileRepo[]> {
  const byPath = (repos: readonly string[]): ProfileRepo[] => repos.map((text) => parseRepo(text, deps)).map(([name, path]) => ({ name, path }));
  if (options.repos.length > 0) return byPath(options.repos);
  const picked = await pickedRepositories(held, deps);
  if (picked !== null) return picked.map(({ name, path, fullName }) => ({ name, remote: fullName, path: inHome(path, deps.home) }));
  return byPath(await askRepositories(deps));
}

/** `path` as `~/…` when it is under the home folder, so a profile copied to another machine finds it there, and a line a person reads is short. */
export const inHome = (path: string, home: string): string => (path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path);

/** `name=/path`, or a bare path named after its last directory. REFUSES a relative path and one that is not a directory. */
function parseRepo(text: string, deps: Session): [string, string] {
  const at = text.indexOf("=");
  const [name, raw] = at > 0 ? [text.slice(0, at), text.slice(at + 1)] : [basename(text.replace(/\/+$/, "")), text];
  const path = expandHome(raw.trim(), deps.home);
  if (!isAbsolute(path)) throw new OnboardRefusal(`--repo ${text}: the checkout must be an absolute path`);
  if (!/^[A-Za-z0-9._-]+$/.test(name)) throw new OnboardRefusal(`--repo ${text}: a repository name is letters, digits, \`.\`, \`_\` and \`-\``);
  if (!deps.isDirectory(path)) throw new OnboardRefusal(`--repo ${text}: ${path} is not a directory`);
  return [name, resolve(path)];
}

const expandHome = (path: string, home: string) => (path === "~" || path.startsWith("~/") ? join(home, path.slice(1)) : path);

/**
 * The repositories a person picks at a terminal (A11-186): the checkouts in the folder onboard runs in, and more from the code host's organisations. `held` is the host file's clones, kept as they are.
 * @returns null when the code host lists no repositories or nothing was found to pick from: the caller asks for paths, as it always did
 * @throws OnboardRefusal when the person stops a prompt
 */
async function pickedRepositories(held: Readonly<Record<string, string>>, deps: Session): Promise<PickedRepository[] | null> {
  const repositories = deps.codeHost().repositories;
  if (repositories === undefined) return null;
  return pickOrRefuse(held, repositories, deps);
}

async function pickOrRefuse(held: Readonly<Record<string, string>>, repositories: NonNullable<CodeHost["repositories"]>, deps: Session): Promise<PickedRepository[] | null> {
  try {
    return await pickRepositories(held, { cwd: deps.cwd, home: deps.home, repositories, prompts: deps.prompts, out: deps.say, isDirectory: deps.isDirectory, exists: deps.exists, readFile: deps.readFile, listDir: deps.listDir });
  } catch (error) {
    if (error instanceof PromptCancelled) throw new OnboardRefusal("onboard was stopped at the repositories, and its other steps did not run");
    throw error;
  }
}

/** The repositories a person names at a terminal, one per line, until an empty line. */
async function askRepositories(deps: Session): Promise<string[]> {
  deps.say.note("Name the repositories a worker can choose from: one checkout path per line, or name=path. An empty line finishes.");
  const repos: string[] = [];
  for (let line = (await deps.ask("Repository: ")).trim(); line !== ""; line = (await deps.ask("Repository: ")).trim()) repos.push(line);
  return repos;
}

/** The host file's text, or null when it does not exist. */
export function readHostText(path: string, deps: Session): string | null {
  try {
    return deps.readFile(path);
  } catch {
    return null;
  }
}

export async function ask(question: string): Promise<string> {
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
