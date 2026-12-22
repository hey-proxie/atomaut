import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { blankComments } from "../lib/blank-comments.ts";
import { localImports } from "../lib/local-import-closure.ts";
import { SPAWNS_GH } from "../acceptance-commands/command-classes-and-declarations.ts";
import { homeProjectDeclaration } from "../project-config.ts";
import { homeHostConfig } from "../host-config.ts";
import type { CodeHostWrapper } from "../plugins/contracts/code-host.ts";
import { runsAnotherCopy } from "../install/shell-command.ts";
import { installedToolLink, toolDir } from "../install/tool-versions.ts";
import { wrapperInputsOf } from "../plugins/host-place.ts";
import {
  REPO_ROOT, RUNS_PACKAGE_SCRIPT, binDirectory, entriesFromCommand, identityDeclarations,
  leadsDirectory, leadsListText, opaqueCommands, packageScripts, shellSpawnsGh, shippedContext,
  shippedScriptText, shippedUnitNames, shippedUnitText, textOf, type HostConfig,
  type ShippedDeps, unitEntryPoints, workersDirectory,
} from "./shipped-unit-texts-and-declarations.ts";
import { HUMAN_LOGIN_ON_HOST, WORKERS_README } from "./host-drift-findings-and-notes-m1.ts";
import type { Finding } from "./host-drift-findings-and-notes-m1.ts";
import { ASKS_CODE_HOST, GLOBAL_GITCONFIG, GLOBAL_ZSHENV, HOME_CACHE_DIRECTORY, HUMAN_ACCOUNT_ALLOWED, declaredCompileCache, declaredConfigDir, defaultGitConfig, humanConfigDir, readZshenv, seatWrapperFiles, wrapperOf, zshenvCompileCache, zshenvNote } from "./host-drift-findings-and-notes-m2.ts";
import type { OwnedIdentityFile, SpawnWalk } from "./host-drift-findings-and-notes-m2.ts";
export { GLOBAL_GITCONFIG, GLOBAL_ZSHENV, HUMAN_ACCOUNT_ALLOWED, codexTrustDrift, declaredCompileCache, defaultSystemctl, endedOnPurpose, failedUnits, requiredWrapper, seatWrapperNotes, systemdUserAvailable, toolVersionFindings, unitDrift, unitState, windowEnd, wrapperOf } from "./host-drift-findings-and-notes-m2.ts";
export type { OwnedIdentityFile, WindowEnd } from "./host-drift-findings-and-notes-m2.ts";
export { HUMAN_LOGIN_ON_HOST, WORKERS_README, addedOnSomeRef, codexTrustedProjects, defaultGit, orphanOrigin, orphanedUnits, readToolVersionAgreement, remedy, retiredHere, supersededHostScripts } from "./host-drift-findings-and-notes-m1.ts";
export type { Finding, InstalledCopyState, OrphanOrigin } from "./host-drift-findings-and-notes-m1.ts";

/**
 * The findings: a unit that never says as whom (so it gets the fallback account), spawning `gh` or not (#3643), and a
 * unit that says the answer is the PERSON, which no unit may since #2332 unless a named entry says why.
 * @param [deps]
 * @returns
 */
export function identityDrift(deps: Parameters<typeof unitsSpendingGh>[0] & { humanAllowed?: Record<string, string>; } = {}): Finding[] {
  return [...undeclaredIdentity(deps), ...humanAccountDeclared(deps)];
}

/**
 * EVERY SHIPPED `.service` THAT SPENDS SOMEBODY'S RATE LIMIT, and whether it says whose.
 *
 * The population, exported separately from the finding, because an emptiness assertion over it passes
 * when a glob matches nothing -- so the test asserts this is non-empty and `identityDrift` is empty, and
 * a `shippedDir` typo can no longer read as compliance.
 * @param [deps]
 * TWO WAYS IN, and the second is #1993's: `opaque` says whether the `gh` spawn was READ or merely
 * NOT RULED OUT. A unit whose `ExecStart` this repository cannot follow is charged for an identity on
 * the second footing, which is the only reading that does not score "we did not look" as "it is fine".
 * @returns
 */
export function unitsSpendingGh(deps: ShippedDeps & {
    shippedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync;
    exists?: typeof existsSync; imports?: typeof localImports; repoRoot?: string;
    scripts?: Record<string, string>;
} = {}): { unit: string; via: string; opaque: boolean; declared: boolean; }[] {
  const { read = readFileSync, ...rest } = deps;
  return shippedUnitNames(deps)
    .filter((unit) => unit.endsWith(".service"))
    .flatMap((unit) => {
      const text = String(shippedUnitText(unit, deps));
      const declared = identityDeclarations(text).length > 0;
      const reached = unitEntryPoints(text, rest)
        .map((entry) => ghSpawnReachedFrom(entry, { read, ...rest }))
        .find((hit) => hit !== null);
      // READ FIRST, AND ONLY THEN NOT-RULED-OUT: a unit this repository can follow is reported by what
      // it actually reaches, and the opaque command is the fallback rather than a second finding.
      const via = reached ?? opaqueCommands(text, rest)[0];
      if (!via) return [];
      return [{ unit, via, opaque: !reached, declared }];
    });
}

/**
 * DOES STARTING THIS FILE REACH A `gh` SPAWN (OR THE CODE HOST'S, which is where it is)? Two edge kinds, because the repository uses both: local
 * imports, and an `pnpm run` of another script. `SPAWNS_GH` is IMPORTED rather than retyped -- it is the
 * one copy `acceptance-commands.ts` and `gh-token-jobs.test.ts` already share, so the spawns that make
 * a CI job need a token and the spawns that make a unit need an identity cannot drift apart.
 *
 * A `GH_TOKEN` read is deliberately NOT this question. A token is a credential; `GH_CONFIG_DIR` picks
 * which stored credential `gh` loads, so only an actual `gh` spawn can get the account wrong.
 *
 * A THIRD EDGE KIND SINCE #1998: an `ExecStart` that starts a shipped `.sh`. `SPAWNS_GH` cannot answer
 * for one -- it matches `execFileSync("gh", ...)`, and a shell script writes the word -- so a `.sh`
 * entry is read by `shellSpawnsGh` instead.
 * @param entry the string
 * @param [deps]
 * @param deps.read the read
 * @param deps.exists the exists
 * @param deps.imports the imports
 * @param deps.repoRoot the string
 * @param deps.scripts the Record
 * @returns the file whose `gh` spawn it reaches, or null
 */
export function ghSpawnReachedFrom(entry: string, { read = readFileSync, exists = existsSync,
  imports = localImports, repoRoot = REPO_ROOT, scripts = packageScripts(repoRoot) }: {
        read?: typeof readFileSync; exists?: typeof existsSync; imports?: typeof localImports;
        repoRoot?: string; scripts?: Record<string, string>;
    } = {}): string | null {
  return firstGhSpawner(entry, { read, exists, imports, repoRoot, scripts, seen: new Set() });
}

function firstGhSpawner(entry: string, walk: SpawnWalk): string | null {
  const pending = [entry];
  while (pending.length > 0) {
    const { spawner, leads } = visitForGh(pending.pop() as string, walk);
    if (spawner === null) pending.push(...leads); else return spawner;
  }
  return null;
}

type Visit = { spawner: string | null; leads: string[] };

function visitForGh(file: string, walk: SpawnWalk): Visit {
  if (walk.seen.has(file) || !walk.exists(file)) return { spawner: null, leads: [] };
  walk.seen.add(file);
  const text = String(walk.read(file));
  // A SHELL SCRIPT IS A LEAF. It spawns `gh` as a word rather than as a call, and this repository's
  // shell scripts import nothing -- so reading it is the whole walk, and handing its text to the
  // JavaScript comment stripper and the JavaScript spawn pattern would answer a question it is not.
  if (file.endsWith(".sh")) return { spawner: shellSpawnsGh(text) ? file : null, leads: [] };
  const code = blankComments(text);
  if (SPAWNS_GH.test(code) || ASKS_CODE_HOST.test(code)) return { spawner: file, leads: [] };
  return { spawner: null, leads: leadsFrom(file, code, walk) };
}

function leadsFrom(file: string, code: string, { imports, repoRoot, scripts, exists }: SpawnWalk): string[] {
  const imported = imports(file);
  const run = [...code.matchAll(RUNS_PACKAGE_SCRIPT)].flatMap(([, name]) => entriesFromCommand(`pnpm run ${name}`, { repoRoot, scripts, exists }));
  return [...imported, ...run];
}

/**
 * EVERY SHIPPED `.service` THAT DECLARES NO `GH_CONFIG_DIR` (#3643), whether or not a `gh` spawn is reachable from it. Reach analysis
 * answers "does it spend a rate limit TODAY"; it cannot answer "is it one `pnpm run` from doing so", and a unit that spawns nothing
 * it can see still acts as the person the moment a script it starts grows a `gh` call. `a11ign-corpus-snapshot.service` read clean
 * on exactly that footing while it acted as the chairman with admin.
 * @param deps @returns {Finding[]}
 */
function undeclaredIdentity(deps: Parameters<typeof unitsSpendingGh>[0]): Finding[] {
  const spending = new Map(unitsSpendingGh(deps).map((u) => [u.unit, u]));
  return shippedUnitNames(deps)
    .filter((unit) => unit.endsWith(".service") && declaredConfigDir(String(shippedUnitText(unit, deps))) === null)
    .map((unit) => ({ unit, problem: "NO IDENTITY DECLARED",
      detail: `${undeclaredReach(spending.get(unit))} A systemd unit has no \`HERDR_WORKSPACE_ID\`, so the \`gh\` wrapper `
        + "falls back to `~/.config/gh` -- a person's account -- and the unit spends a human's rate limit (or acts with "
        + `a human's admin) and refuses silently when it runs out (#1974). Add \`Environment=GH_CONFIG_DIR=${workersDirectory(deps)}/gh\` `
        + `to the unit, or \`${leadsDirectory(deps)}/gh\` where the job needs the write access the workers account lacks `
        + "(the corpus backup's own comment is the worked example), then run `pnpm run host:install`." }));
}

/**
 * Why an undeclared unit is a finding, from what `unitsSpendingGh` read of it: a spawn found, a command it could not follow, or
 * NOTHING -- which is still a finding, because declaring is cheap and "no spawn reached" is a reading at a moment (#3643).
 * @param spends @returns {string}
 */
function undeclaredReach(spends: ReturnType<typeof unitsSpendingGh>[number] | undefined): string {
  if (spends === undefined) {
    return "It reaches no `gh` spawn this repository can read, and it carries no `Environment=GH_CONFIG_DIR=...` line anyway.";
  }
  const { via, opaque } = spends;
  return `${opaque
    ? `It starts \`${via}\`, which this repository does not ship and cannot read, so whether it `
      + "spawns `gh` is UNKNOWN rather than no (#1993)"
    : `It reaches a \`gh\` spawn (via ${via.replace(`${REPO_ROOT}/`, "")})`} and carries no \`Environment=GH_CONFIG_DIR=...\` line.`;
}

/**
 * IS THE PERSON LOGGED IN ON THE AGENTS HOST (#3643)? `~/.config/gh` is where the wrapper's rule 5 sends any shell with no workspace id
 * and no `GH_CONFIG_DIR`, so a human login there means every plain ssh shell and every undeclared unit acts as them, with their admin.
 * THE HUMAN IS "A LOGIN THAT IS NOT ONE OF THE TWO BOT ACCOUNTS'", read from `workers/gh` and `leads/gh`, never a literal name, so a
 * renamed person is still caught. A missing `~/.config/gh` is a pass; an unreadable one is a finding that says it does not know.
 * @param [deps] @returns {Finding[]}
 * @param deps.host the HostConfig
 * @param deps.readGhHosts the readGhHosts
 */
export function humanLoginOnHost(deps: { host?: HostConfig; readGhHosts?: typeof readFileSync; } = {}): Finding[] {
  const { readGhHosts = readFileSync } = deps;
  const host = deps.host ?? homeHostConfig();
  const personal = join(host.home, ".config", "gh");
  const found = readGhLogins(personal, readGhHosts);
  if (found.state === "absent") return [];
  const remedy = `Log it out with \`gh auth logout\` (\`GH_CONFIG_DIR\` unset) as that person; \`host:install\` does not touch it. The org's accounts are \`${host.gh.workers}/gh\` and \`${host.gh.leads}/gh\`.`;
  if (found.state === "unreadable") {
    return [{ unit: personal, problem: "HOST GH LOGIN UNREADABLE", manualFix: true,
      detail: `\`${join(personal, "hosts.yml")}\` could not be read (${found.cause}), so whether a person is logged in is UNKNOWN rather than no. ${remedy}` }];
  }
  const bots = [host.gh.workers, host.gh.leads].map((dir) => ({ dir, ...readGhLogins(join(dir, "gh"), readGhHosts) }));
  const botLogins = new Set(bots.flatMap((bot) => (bot.state === "read" ? [...bot.logins] : [])));
  const humans = [...found.logins].filter((login) => !botLogins.has(login));
  if (humans.length === 0) return [];
  const unknown = bots.filter((bot) => bot.state !== "read").map((bot) => `${bot.dir}/gh`);
  return [{ unit: personal, problem: HUMAN_LOGIN_ON_HOST, manualFix: true, repair: { item: "access", says: "log the person's account out with `gh auth logout`, as that person" },
    detail: `it is logged in as ${humans.map((login) => `\`${login}\``).join(", ")}, which is not an org account${unknown.length === 0 ? ""
      : ` (${unknown.join(" and ")} could not be read, so the bot logins are incomplete)`}. The \`gh\` wrapper sends every shell with no `
      + "`HERDR_WORKSPACE_ID` and no `GH_CONFIG_DIR` here, so each plain ssh shell and each unit that declares none acts as that person "
      + `with their admin (#3643). ${remedy}` }];
}

/**
 * ONE `gh` config directory's logins, in three states that never share a value: `absent` (no `hosts.yml`, which is an answer),
 * `unreadable` (it is there and could not be read or is not a file, which is NOT "clean"), or the logins read.
 * @param dir @param {typeof readFileSync} read
 * @returns
 */
function readGhLogins(dir: string, read: typeof readFileSync): { state: "absent"; } | { state: "unreadable"; cause: string; } | { state: "read"; logins: Set<string>; } {
  try {
    return { state: "read", logins: ghLogins(String(read(join(dir, "hosts.yml"), "utf8"))) };
  } catch (cause) {
    const { code, message } = (cause as NodeJS.ErrnoException);
    return code === "ENOENT" ? { state: "absent" } : { state: "unreadable", cause: message };
  }
}

/**
 * The logins a `gh` `hosts.yml` holds: the active `user:` of each host and the keys under a multi-account `users:` block. A line
 * scanner and not a YAML parser, because `yaml` is a devDependency and this file runs from the tool's checkout without one.
 * @param text @returns {Set<string>}
 */
function ghLogins(text: string): Set<string> {
  let users: UsersBlock = OUTSIDE_USERS;
  return new Set(text.split("\n").flatMap((line) => {
    const read = readHostsLine(users, line);
    users = read.users;
    return read.logins;
  }));
}

type UsersBlock = { indent: number; childIndent: number };

const OUTSIDE_USERS: UsersBlock = { indent: -1, childIndent: -1 };

function readHostsLine(users: UsersBlock, line: string): { users: UsersBlock; logins: string[] } {
  const match = /^( *)([^\s#:][^:]*?):\s*(.*?)\s*$/.exec(line);
  if (!match) return { users, logins: [] };
  const [, pad, key, value] = match;
  if (key === "users" && value === "") return { users: { indent: pad.length, childIndent: -1 }, logins: [] };
  if (users.indent >= 0 && pad.length > users.indent) return readUsersEntry(users, pad.length, key);
  return { users: OUTSIDE_USERS, logins: key === "user" && value !== "" ? [value.replace(/^(["'])(.*)\1$/, "$2")] : [] };
}

function readUsersEntry(users: UsersBlock, indent: number, key: string): { users: UsersBlock; logins: string[] } {
  const childIndent = users.childIndent < 0 ? indent : users.childIndent;
  return { users: { indent: users.indent, childIndent }, logins: indent === childIndent ? [key] : [] };
}

/**
 * EVERY SHIPPED `.service`, not only the ones that reach `gh`: a unit that declares the person's config and
 * spawns nothing today is one `pnpm run` away from spending it. The chairman's rule (#1950) is that no agent
 * acts as them unless something explicitly asks, and a unit is an agent.
 * @returns
 */
function humanAccountDeclared(deps: Parameters<typeof unitsSpendingGh>[0] & { humanAllowed?: Record<string, string>; } = {}): Finding[] {
  const { humanAllowed = HUMAN_ACCOUNT_ALLOWED } = deps;
  const humanConfig = humanConfigDir((deps.host ?? homeHostConfig()).home);
  return shippedUnitNames(deps)
    .filter((unit) => unit.endsWith(".service") && !Object.hasOwn(humanAllowed, unit))
    .flatMap((unit) => {
      const dir = declaredConfigDir(String(shippedUnitText(unit, deps)));
      if (dir === null || !humanConfig.test(dir)) return [];
      return [{ unit, problem: "DECLARES THE HUMAN ACCOUNT",
        detail: `it sets \`GH_CONFIG_DIR=${dir}\`, the person's own login (which has ADMIN). No agent acts as `
          + `the chairman unless something explicitly asks (#1950): use \`${workersDirectory(deps)}/gh\` `
          + `(a11ign-ai-workers) or \`${leadsDirectory(deps)}/gh\` (a11ign-ai-leads, write on ${homeProjectDeclaration().repo} and `
          + "a11ign/corpus-backups), or add the unit to HUMAN_ACCOUNT_ALLOWED in host-units.ts with the "
          + "ruling that says why." }];
    });
}

/**
 * EVERY SHIPPED `.service` whose compile cache is not under a home's `.cache`, the unit that says nothing
 * included: it gets the default, which is the system temp directory.
 * @param [deps]
 * @returns
 */
export function compileCacheDrift(deps: ShippedDeps & { shippedDir?: string; readDir?: typeof readdirSync; read?: typeof readFileSync; } = {}): Finding[] {
  return shippedUnitNames(deps)
    .filter((unit) => unit.endsWith(".service"))
    .flatMap((unit) => {
      const directory = declaredCompileCache(String(shippedUnitText(unit, deps)));
      if (directory !== null && HOME_CACHE_DIRECTORY.test(directory)) return [];
      return [{ unit, problem: "COMPILE CACHE NOT UNDER THE HOME'S .cache",
        detail: directory === null
          ? "it declares no `Environment=NODE_COMPILE_CACHE=...` line, so `tsc`/`eslint`/`rstest` write "
            + "the compile cache under the system temp directory, one entry per file per checkout path"
          : `it sets \`NODE_COMPILE_CACHE=${directory}\`, which is not under a home's \`.cache\``
        + ". Add `Environment=NODE_COMPILE_CACHE=%h/.cache/node-compile-cache` (#2458)." }];
    });
}

// --- #2332: THE IDENTITY POLICY LIVES ON THE HOST, SO IT IS SHIPPED AND CHECKED
//
// MEASURED 2026-09-24 (chairman's ruling, #1950: *no agent acts as me unless something explicitly asks*).
// `~/.local/bin/gh` was an allow-list for the workers account, so every workspace it did not list FELL
// THROUGH to the chairman's own login -- which has ADMIN -- and worker-4 and worker-5 acted as the chairman
// for hours. Nobody could review the rule: it existed only on the host. `git push` was a second, unwrapped
// door, because the global gitconfig pointed its credential helper at the real `/usr/bin/gh`.
//
// THERE IS NO EXCEPTION LEFT (#2333). The decision-holders (w6 ceo, w2 product-manager, w5 orchestrator) were
// first a named human-account exception because the workers pool could not carry them; the chairman then
// created `a11ign-ai-leads` (write, not admin, its own GraphQL pool) and the wrapper routes them there.
//
// A COPY WITH A DRIFT CHECK, NOT A SYMLINK (`ceo`'s ruling on the shape). `gh` is on EVERY agent's PATH, so a
// link into a working tree that may be mid-rebase would break `gh` for the whole org. `hostIdentityInstall`
// copies; `hostIdentityDrift` compares the installed bytes to the shipped ones. That makes
// `~/.local/bin/gh` the ONE file this repository owns in a directory `supersededFinding` and `uncovered` say
// it owns nothing in -- `gh-real` and `herdr` stay unowned.

/**
 * The routing wrapper as an owned file: where it is installed (`scriptDir`, the host's bin directory unless a caller moved it) and the text the plugin renders for this host. `expected` is `null` when the
 * plugin's shipped copy cannot be read. THROWS what the render refuses (a placeholder no value fills).
 * @param wrapper @param {Parameters<typeof ownedIdentityFiles>[0]} [deps]
 */
export function wrapperFile(wrapper: CodeHostWrapper, deps: Parameters<typeof ownedIdentityFiles>[0] = {}): { label: string; target: string; mode: number; expected: string | null; } {
  const { scriptDir = binDirectory(deps) } = deps;
  const { mode, expected } = wrapper.file(wrapperInputsOf(deps.host ?? homeHostConfig()));
  return { label: "gh", target: join(scriptDir, "gh"), mode, expected };
}

/**
 * The host's identity files against the repository's: NOT INSTALLED, DIVERGED, or the credential helper
 * pointing somewhere other than the wrapper.
 *
 * **ONE FINDING PER FILE, AND `host:install` FIXES EVERY ONE.** Unlike `supersededHostScripts`, these are
 * files the remedy writes, so the shared remedy line is honest for them.
 * @param [deps]
 * @returns
 */
export function hostIdentityDrift(deps: Parameters<typeof ownedIdentityFiles>[0] & {
    gitConfigPath?: string;
    gitConfig?: typeof defaultGitConfig;
} = {}): Finding[] {
  const { read = readFileSync } = deps;
  const files = ownedIdentityFiles(deps).flatMap(({ label, target, expected }) => {
    if (expected === null) {
      return [{ unit: target, problem: "SHIPPED COPY UNREADABLE",
        detail: `the repository's ${label} could not be read, so this host cannot be compared to it.` }];
    }
    const installed = textOf(target, read);
    if (installed === expected) return [];
    return [{ unit: target, problem: installed === null ? "NOT INSTALLED" : "DIVERGED",
      detail: installed === null
        ? `the repository ships ${label} and this host has no copy at ${target}.`
        : `the installed ${label} is not byte-identical to the one this repository ships. The shipped copy `
          + "is the reviewed one (#2332); `host:install` overwrites the installed one with it, so read the "
          + "diff first if somebody edited the host copy by hand and the change is one to keep." }];
  });
  return [...files, ...credentialHelperDrift(deps)];
}

/**
 * The files this repository owns on the host for the identity policy, each with the text it must hold.
 * `expected` is `null` when the shipped source cannot be read, which is NOT the empty string.
 * @param [deps]
 * @returns
 */
export function ownedIdentityFiles(deps: ShippedDeps & {
    shippedDir?: string; scriptDir?: string; workersDir?: string; leadsDir?: string; seatDir?: string;
    read?: typeof readFileSync; wrapper?: CodeHostWrapper;
} = {}): OwnedIdentityFile[] {
  const { scriptDir = binDirectory(deps), workersDir = workersDirectory(deps), leadsDir = leadsDirectory(deps) } = deps;
  const wrapper = wrapperOf(deps);
  return [
    ...(wrapper === null ? [] : [wrapperFile(wrapper, deps)]),
    ...agentOrgLauncher(scriptDir, deps),
    ...seatWrapperFiles(deps),
    { label: "gh-leads-workspaces.txt", target: join(leadsDir, "workspaces.txt"),
      mode: 0o644, expected: leadsListText(deps) },
    { label: "workers README", target: join(workersDir, "README.md"), mode: 0o644, expected: WORKERS_README },
  ];
}

/**
 * The `agent-org` command in `binDir` (#3532): the launcher, so a workspace can say `atomaut <cmd>` from any directory with the project holding no copy of the tool. It runs the installed tool's
 * `current` link when this machine has one, else host.json's `tool` checkout. A host that names a `tool` owns it. One that names none owns only a launcher that is known to run another copy than
 * `current`, so a stale one is brought onto `current`, and none is created or taken over otherwise (A11-310).
 * @param scriptDir @param {ShippedDeps} deps @returns {OwnedIdentityFile[]}
 */
function agentOrgLauncher(scriptDir: string, deps: ShippedDeps): OwnedIdentityFile[] {
  const { host } = shippedContext(deps);
  const env = deps.env ?? process.env;
  const current = installedToolLink(toolDir(env, host().home));
  const target = join(scriptDir, "atomaut");
  const read = (path: string): string | null => textOf(path, deps.read ?? readFileSync);
  const stale = current !== null && runsAnotherCopy(target, current, { home: host().home, env, read });
  if (host().tool === undefined && !stale) return [];
  const moved = stale ? `pointed ${target} at ${current}` : undefined;
  return [{ label: "atomaut launcher", target, mode: 0o755, expected: shippedScriptText("atomaut", deps), moved }];
}

/** The helper a push to github.com must use: the wrapper, so the push is routed like every other call. */
const wrapperHelper = (scriptDir: string) => `!${scriptDir}/gh auth git-credential`;

/**
 * THE SECOND DOOR. `git push` does not run `gh` as the caller types it: it runs whatever
 * `credential.https://github.com.helper` names, and this host's said `!/usr/bin/gh auth git-credential` --
 * the real binary, no wrapper -- so every push by every agent authenticated as the chairman whenever
 * `GH_CONFIG_DIR` was unset (measured: `username=DanBeckDev` with it unset, `a11ign-ai-workers` with it set).
 *
 * THE EFFECTIVE LIST, NOT THE FILE'S LINES. git treats an empty `helper =` as "forget every helper so far",
 * so the helpers that run are those AFTER the last empty value -- and they must be EXACTLY the wrapper, since
 * a second helper (`cache`, `store`) could answer with a credential the wrapper would never have chosen.
 * READS THE GLOBAL FILE ONLY: a repository's own `.git/config` or `/etc/gitconfig` can still add a helper,
 * and this cannot see them.
 * @param [deps]
 * @param deps.scriptDir the string
 * @param deps.gitConfigPath the string
 * @param deps.gitConfig the gitConfig
 * @param deps.host the HostConfig
 * @returns
 */
export function credentialHelperDrift(deps: { scriptDir?: string; gitConfigPath?: string; gitConfig?: typeof defaultGitConfig; host?: HostConfig; } = {}): Finding[] {
  const { scriptDir = binDirectory(deps), gitConfigPath = GLOBAL_GITCONFIG, gitConfig = defaultGitConfig } = deps;
  const values = gitConfig(gitConfigPath, "credential.https://github.com.helper");
  const remedy = `The helper must be exactly \`${wrapperHelper(scriptDir)}\`; \`git config --global --unset-all `
    + `credential.https://github.com.helper\` and then add that one. This is NOT fixed by \`host:install\`, `
    + "which owns no line of a person's dotfile.";
  if (values === null) {
    return [{ unit: gitConfigPath, problem: "UNREADABLE", manualFix: true,
      detail: `git could not read it, so which account \`git push\` authenticates as is UNKNOWN rather than wrong. ${remedy}` }];
  }
  const effective = values.slice(values.lastIndexOf("") + 1);
  if (effective.length === 1 && effective[0] === wrapperHelper(scriptDir)) return [];
  return [{ unit: gitConfigPath, problem: "DIVERGED", manualFix: true, repair: { item: "access", says: `set the github.com credential helper to exactly \`${wrapperHelper(scriptDir)}\`` },
    detail: `the github.com credential helper is ${effective.length === 0 ? "unset" : effective.map((h) => `\`${h}\``).join(" then ")}, `
      + "so `git push` may authenticate as an account the `gh` wrapper would not have chosen -- the chairman's, "
      + `when the real binary is named and \`GH_CONFIG_DIR\` is unset (#1950). ${remedy}` }];
}

/** An identity that is a machine's: a GitHub App (`[bot]`) or the workers account. Everything else is a person. */
const MACHINE_IDENTITY = /\[bot\]|ai-workers/i;

/**
 * THE GLOBAL `user.name` / `user.email`, reported and NEVER a failure (#2332 point 3). A repository's own
 * `.git/config` overrides them (this one sets `github-actions[bot]`), so commits HERE are not authored as
 * the chairman -- but any repository, or worktree of one, without the override is. Not a failure because the
 * remedy is a choice about a person's dotfile that `host:install` must not make.
 * @param [deps]
 * @param deps.gitConfigPath the string
 * @param deps.gitConfig the gitConfig
 * @returns
 */
export function hostIdentityNotes({ gitConfigPath = GLOBAL_GITCONFIG, gitConfig = defaultGitConfig }: { gitConfigPath?: string; gitConfig?: typeof defaultGitConfig; } = {}): Finding[] {
  const set = ["user.name", "user.email"].flatMap((key) => {
    const value = (gitConfig(gitConfigPath, key) ?? []).at(-1);
    return value && !MACHINE_IDENTITY.test(value) ? [`${key} = ${value}`] : [];
  });
  if (set.length === 0) return [];
  return [{ unit: gitConfigPath, problem: "GLOBAL GIT IDENTITY IS A PERSON'S",
    detail: `${set.join(", ")}. A commit in any repository WITHOUT its own \`user.*\` override is authored as `
      + "them. Not a failure, and `host:install` will not change it: set an identity in each repository, or "
      + "unset the global one." }];
}

/**
 * WHETHER `~/.zshenv` EXPORTS A COMPILE CACHE UNDER THE HOME'S `.cache`, reported and NEVER a failure (#2552).
 * `compileCacheDrift` reads the shipped `.service` files; an interactive agent session reads no unit, only
 * this file, so a fresh host or a re-created account regresses to the system temp directory (`/tmp`, a
 * RAM-backed tmpfs: 895 files from one `pnpm run lint`) and nothing said so. Not a failure for
 * `hostIdentityNotes`'s reason: the remedy is an edit to a person's dotfile that `host:install` must not make.
 * A file that cannot be read is a finding here too, since its absence is exactly the regression.
 * @param [deps]
 * @param deps.zshenvPath the string
 * @param deps.home the string
 * @param deps.read the read
 * @returns
 */
export function compileCacheNotes({ zshenvPath = GLOBAL_ZSHENV, home = process.env.HOME ?? "",
  read = readFileSync }: { zshenvPath?: string; home?: string; read?: typeof readFileSync; } = {}): Finding[] {
  const zshenv = readZshenv(zshenvPath, read);
  if ("unreadable" in zshenv) return [zshenvNote(zshenvPath, zshenv.unreadable)];
  const value = zshenvCompileCache(zshenv.text);
  const spellings = ["$HOME/.cache/", "${HOME}/.cache/", ...(home === "" ? [] : [`${home}/.cache/`])];
  const underHomeCache = value !== null && spellings.some((prefix) => value.startsWith(prefix));
  if (underHomeCache) return [];
  return [zshenvNote(zshenvPath, value === null
    ? "it has no `export NODE_COMPILE_CACHE=` line"
    : `it exports \`NODE_COMPILE_CACHE=${value}\`, which is not under \`$HOME/.cache\``)];
}

