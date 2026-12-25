// @ts-check
/** This file imports nothing that reads the project configuration, on purpose: its commands run on a machine that declares no project. */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { hostInstallHostFile } from "./host-file/host-install-units.ts";
import type { DeclaredGhSettings, Environment, ReadOrNull } from "./paths.types.ts";
import { resolveKnownProviders } from "../ticket-mode/providers/providers.ts";

/**
 * The checkout this module runs from: `update` moves it, and the services run its `src/bin.ts`.
 * `install.sh` keeps each release under `<home>/tool`, so this is that release's folder.
 */
// eslint-disable-next-line unicorn/max-nested-calls -- tool-versions.e2e.test.ts asserts this exact expression, so it stays on one line
export const TOOL_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));

/**
 * The file onboard writes the host file's path into, so a shell with no `ATOMAUT_HOST` finds the same one.
 * @param environment the environment, which may name the home
 * @param home the home folder, used when the environment names no absolute home
 */
export const hostPointerPath = (environment: Environment = process.env, home: string = homedir()) => join(agentOrgHome(environment, home), "host-file");

/**
 * `$ATOMAUT_HOME` when it is an absolute path, `~/.atomaut` otherwise.
 * The launcher exports `ATOMAUT_HOME`, so every command agrees with the installer on where the home is.
 * @param environment the environment, which may name the home
 * @param home the home folder, used when the environment names no absolute home
 */
export function agentOrgHome(environment: Environment = process.env, home: string = homedir()): string {
  const named = environment.ATOMAUT_HOME;
  return named !== undefined && isAbsolute(named) ? named : join(home, ".atomaut");
}

export const readOrNull: ReadOrNull = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

/**
 * The instance service's unit, on either service manager: its name is `service.ts`'s, restated so this module imports nothing. The old-named
 * unit is listed beside the new one until the rename migration has run on a host: the host file's `ATOMAUT_HOST` may be recorded only in it.
 * @param home the home folder the units are looked for in
 */
export const instanceUnitPaths = (home: string) => [
  join(home, ".config", "systemd", "user", "atomaut-instance.service"),
  join(home, "Library", "LaunchAgents", "io.github.atomaut.instance.plist"),
  join(home, ".config", "systemd", "user", "agent-org-instance.service"),
  join(home, "Library", "LaunchAgents", "io.github.agent-org.instance.plist"),
];

const unescapeXml = (text: string) => text.replaceAll('&quot;', "\"").replaceAll('&lt;', "<").replaceAll('&gt;', ">").replaceAll('&amp;', "&");

/**
 * The host file: `$ATOMAUT_HOST` when set; else the path onboard recorded in `<home>/host-file`; else the `ATOMAUT_HOST` of the instance
 * service's unit; else the one the installed `host:install` services name; else `<home>/host.json`. A recorded path that is not absolute is passed over.
 * `$ATOMAUT_HOST` comes first because every other reader of the host file names it that way, and a shell that reads no profile has none, so the pointer and the units are read instead.
 * @param environment the environment, which may name the host file
 * @param home the home folder the pointer, the units and `host.json` are looked for in
 * @param read the reader for the pointer and the units, which returns null for a file that cannot be read
 */
export function hostFilePath(environment: Environment = process.env, home: string = homedir(), read: ReadOrNull = readOrNull): string {
  const named = environment.ATOMAUT_HOST;
  if (named !== undefined && named !== "") return named;
  return instanceRecordedHostFile(environment, home, read) ?? hostInstallHostFile(home, read) ?? homeHostFile(environment, home);
}

/**
 * The INSTANCE's host file, which is not always this machine's: the path onboard recorded, else the instance service's unit's, else `<home>/host.json`.
 * It reads neither `$ATOMAUT_HOST` nor the `host:install` services, which name the project's file: an exposure may be named only in the instance's (A11-279).
 * @param environment the environment, which may name the home
 * @param home the home folder the pointer, the unit and `host.json` are looked for in
 * @param read the reader for the pointer and the unit, which returns null for a file that cannot be read
 */
export function instanceHostFilePath(environment: Environment = process.env, home: string = homedir(), read: ReadOrNull = readOrNull): string {
  return instanceRecordedHostFile(environment, home, read) ?? homeHostFile(environment, home);
}

/**
 * The path onboard recorded, else the instance service's unit's under `home`, each through `read`, or null when neither names an absolute one. `env` may name the home of the record.
 * @param environment the environment, which may name the home
 */
function instanceRecordedHostFile(environment: Environment, home: string, read: ReadOrNull): string | null {
  const recorded = read(hostPointerPath(environment, home))?.trim();
  if (recorded && isAbsolute(recorded)) return recorded;
  for (const unit of instanceUnitPaths(home)) {
    const fromUnit = unitHostFileAt(unit, read);
    if (fromUnit && isAbsolute(fromUnit)) return fromUnit;
  }
  return null;
}

const homeHostFile = (environment: Environment, home: string): string => join(agentOrgHome(environment, home), "host.json");

function unitHostFileAt(unit: string, read: ReadOrNull): string | null {
  const text = read(unit);
  return text === null ? null : unitHostFile(text);
}

/**
 * The `ATOMAUT_HOST` a unit `service.ts` wrote carries, or null. It reads both spellings: systemd's quoted `Environment=` and a plist's key.
 * @param text the unit file's text
 */
export function unitHostFile(text: string): string | null {
  const systemd = /^Environment="ATOMAUT_HOST=((?:[^"\\]|\\.)*)"$/m.exec(text);
  if (systemd) return systemd[1].replaceAll(/\\(.)/g, "$1").replaceAll('%%', "%").replaceAll('$$', "$");
  const launchd = /<key>ATOMAUT_HOST<\/key>\s*<string>([^<]*)<\/string>/.exec(text);
  return launchd ? unescapeXml(launchd[1]) : null;
}

/**
 * The `gh` account directory the host file declares for workers, `<gh.workers>/gh`, or null when it declares none. An org host routes every `gh`
 * through a wrapper (`plugins/github/wrapper/gh`) that refuses a call with no workspace id and no `GH_CONFIG_DIR`, so a `ticket:*` command run from a plain shell,
 * or a service, must name the same account the workers use (measured 2026-10-17: `atomaut ticket:review <pr>` from an ssh shell could not read
 * the pull request). A laptop's host file declares no `gh`, and its `gh` is the person's own.
 * @param hostText the host file's text, or null when it cannot be read
 */
export function hostGhConfigDirectory(hostText: string | null): string | null {
  return hostText === null ? null : declaredGhConfigDirectory(hostText);
}

/**
 * `resolveKnownProviders` reads `gh` from the code host's block, or from where it lived before, which is the same account.
 * @param hostText the host file's text
 */
function declaredGhConfigDirectory(hostText: string): string | null {
  try {
    const workers = (resolveKnownProviders(JSON.parse(hostText)).blocks.codeHost.settings.gh?.value as DeclaredGhSettings | undefined)?.workers;
    return typeof workers === "string" && isAbsolute(workers) ? join(workers, "gh") : null;
  } catch {
    return null;
  }
}
