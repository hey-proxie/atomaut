/** What a rendered unit is told when the host names a tool: the folder it runs from, the host file it reads and the project's repository. */

import type { readFileSync } from "node:fs";
import { join } from "node:path";

import { HostConfigRefusalError, primarySettingsOf, settingsOf } from "../../host/host-config.ts";
import { parseDeclarationJson, readDeclaration } from "../../host-config/declaration-fields.ts";
import { agentOrgHome } from "../../install/paths.ts";
import { installedToolLink, toolDirectory } from "../../install/tool-copy/tool-versions.ts";
import { PROJECT_DECLARATION_PATH } from "../../project/project-config.ts";
import type { Computation, InstalledUnitTextParts, MemoBox, Memoized, RepositoryDeclaration, Utf8FileReader } from "../shipped-unit-texts-and-declarations.types.ts";
import type { HostConfig } from "./index.types.ts";
import { HOST_ENV, toolForm } from "./unit-tool-form.ts";

const REPO_SLUG = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

export function installedUnitText({ shipped, rendered, env, context }: InstalledUnitTextParts): string {
  const { read, values, host, hostFile } = context;
  const declared = host().tool;
  if (declared === undefined) return rendered;
  const tool = runningToolOf(host(), env) ?? declared;
  const { checkout } = values();
  const settings = primarySettingsOf(host()) ?? checkout;
  const installed = toolForm(shipped, rendered, { tool, checkout, settings, repo: readProjectRepository(settings, read) ?? undefined, agentHome: agentOrgHome(env, host().home) });
  return namingHostFile(installed, checkout, hostFileTold(host(), hostFile()));
}

/**
 * THE HOST FILE A UNIT IS TOLD (`ATOMAUT_HOST`), the one answer the units' text and the tunnel's refusal give (HEY-330): the primary project's `<checkout>/.agent-org/host.json`, or `installers`, the file
 * the installer read, where the project keeps its settings apart from its checkout (HEY-2), or `host` names no primary project.
 */
export function hostFileTold(host: HostConfig, installers: string): string {
  const primary = host.projects.find((project) => project.id === host.primary);
  return primary === undefined || settingsOf(primary) !== primary.checkout ? installers : `${primary.checkout}/.agent-org/host.json`;
}

/**
 * WHERE THE TOOL RUNS, the one answer the launcher's `@@tool@@` and every service's `WorkingDirectory` give (HEY-110, A11-588): the installed tool's `current` link when this machine has one
 * (A11-285), else host.json's `tool`, else `undefined` for a `host` that names neither. host.json's `tool` is a checkout that `update-tool` stopped moving (v0.277.0 on the host that logged
 * 129,000 restarts of its event tunnel, whose `host-exposure.ts` refuses a host file it has no fallback for), so a service that ran it ran other code than the launcher did. host.json's `tool`
 * itself does not change here: the `gh` wrapper is rendered from it, host.json's migration 3 moves it to the link at update, and the doctor's `host file tool` row fails while it is not (HEY-400). `environment` names the agent-org home the link is looked for in.
 */
export function runningToolOf(host: HostConfig, environment: NodeJS.ProcessEnv): string | undefined {
  return installedToolLink(toolDirectory(environment, host.home)) ?? host.tool;
}

/**
 * The installed `text` with every line that tells a service the host file is in `checkout` naming `hostFile` instead ({@link hostFileTold}'s)
 * (HEY-2): a project whose settings are kept apart from its checkout has no host file in the repository, so a unit pointed there would refuse.
 */
function namingHostFile(text: string, checkout: string, hostFile: string): string {
  return text.replaceAll(`Environment=${HOST_ENV}=${checkout}/.agent-org/host.json`, () => `Environment=${HOST_ENV}=${hostFile}`);
}

/**
 * The repository a project declares as its own (the first `code` entry, as `parseProjectDeclaration` reads it), or `null` when its
 * declaration names none. Lenient about the REST of the file on purpose: this must not be the second place
 * a half-written declaration is refused for an unrelated field; a value that IS there but is not a `owner/name` slug is refused, since it
 * is written into a unit line.
 * @param settings the project's settings root
 * @param read the file reader
 */
export function readProjectRepository(settings: string, read: typeof readFileSync): string | null {
  const path = join(settings, PROJECT_DECLARATION_PATH);
  const parsed = readDeclaration(path, read as Utf8FileReader, parseDeclarationJson) as RepositoryDeclaration | null;
  const repository = Array.isArray(parsed?.code) ? parsed.code[0]?.repo : undefined;
  if (repository === undefined) return null;
  if (typeof repository !== "string" || !REPO_SLUG.test(repository)) {
    throw new HostConfigRefusalError("code[0].repo", `it is written into a unit line, so it must be owner/name, not ${JSON.stringify(repository)}`, { source: path });
  }
  return repository;
}

export function memoized<T>(compute: Computation<T>): Memoized<T> {
  let memo: MemoBox<T> | undefined;
  return () => (memo ??= { value: compute() }).value;
}

/**
 * `@@tool@@` and `@@agentOrgHome@@`, which only the `agent-org` launcher takes. `@@tool@@` is the installed tool's `current` link when this machine has one (A11-285), else host.json's `tool`. Both keys are
 * ABSENT on a host that has neither, so a template that asks for them there is refused by name (`renderTemplate`) and never rendered with a guess.
 *
 * `@@agentOrgHome@@` is the home `@@tool@@` was looked for in (`agentOrgHome(env, host.home)`, the call `toolDir` makes), so the launcher exports the home whose `current` it runs and never another one (A11-586).
 *
 * THE LAUNCHER RUNS WHAT THE SERVICES RUN. host.json's `tool` is a checkout that `update-tool` moves, while every unit runs `<agent-org home>/tool/current` (`migrateInstall`), so a launcher that
 * ran the checkout was a second version of the tool on every agent's PATH, and `atomaut doctor` says so. host.json's `tool` itself does not change. The services take the same answer (`runningToolOf`, HEY-110).
 * @param host the host whose tool is run
 * @param values the template values
 * @param environment the environment the agent-org home is looked for in
 */
export function withTool(host: HostConfig, values: Record<string, string>, environment: NodeJS.ProcessEnv): Record<string, string> {
  const tool = runningToolOf(host, environment);
  return tool === undefined ? values : { ...values, tool, agentOrgHome: agentOrgHome(environment, host.home) };
}
