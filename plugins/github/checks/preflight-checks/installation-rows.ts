import type { PluginDependencies } from "../../../../src/plugins/manifest.ts";
import type { PluginCheck } from "../../../../src/plugins/manifest/doctor.types.ts";
import type { RepositoryInstallations } from "../../app-token/installation-reads.types.ts";
import { appsOfSettings } from "../../wrapper/identity-settings.ts";
import type { Asking } from "../preflight-checks.types.ts";
import type { OwnedRepos, RoleApp } from "./installation-rows.types.ts";
import { askMinter } from "./minter.ts";
import { failed, installWords, leftForPerson, ok, reasonOf } from "./rows.ts";

/** One row for each App that `settings` declare on each owner of the `repos`, asked through `deps`. */
export function installationChecks({ settings, deps }: Asking, repos: readonly string[]): Promise<PluginCheck>[] {
  const declared = [...new Set(repos.filter((repository) => repository !== ""))];
  const owners = [...new Set(declared.map((repository) => repository.split("/", 1)[0]))];
  const owned = owners.map((owner): OwnedRepos => ({ owner, repos: declared.filter((repository) => repository.startsWith(`${owner}/`)) }));
  return appsOfSettings(settings).flatMap((roleApp) => owned.map((repositories) => installationCheck(deps, roleApp, repositories)));
}

/** Whether the `role`'s `app` is installed on each of the `owner`'s `repos`, asked as the App through `dependencies`. */
async function installationCheck(dependencies: PluginDependencies, { role, app }: RoleApp, { owner, repos }: OwnedRepos): Promise<PluginCheck> {
  const name = `app ${role} on ${owner}`;
  try {
    const answer = await askInstalled(dependencies, { role, app }, repos);
    return installationRow(name, { role, app }, { owner, repos, ...answer });
  } catch (error) {
    return failed(name, `whether the ${role} App is installed on ${repos.join(", ")} is unknown: ${reasonOf(error)}`, `fix the key or the App host.json declares for ${role} (see the app token ${role} row), then run \`atomaut doctor\``);
  }
}

/** Which of `repos` the `role`'s `app` is missing from, asked through `dependencies`. THROWS as {@link askMinter} does. */
async function askInstalled(dependencies: PluginDependencies, { role, app }: RoleApp, repos: readonly string[]): Promise<RepositoryInstallations> {
  return JSON.parse(await askMinter(dependencies, { app, args: ["installed", role, ...repos] }));
}

/** The row `name` for what GitHub answered of the `role`'s `app`: the `owner`'s `repos`, those `missing` it, and the App's slug `appSlug`, which the host's declared one wins over. */
function installationRow(name: string, { role, app }: RoleApp, { owner, repos, appSlug, missing }: OwnedRepos & RepositoryInstallations): PluginCheck {
  const slug = app.slug ?? appSlug;
  if (missing.length === 0) return ok(name, `${slug} is installed on ${repos.join(", ")}`);
  return leftForPerson(name, `the ${role} App ${slug} is not installed, or is suspended, on ${missing.join(", ")}`, installWords(slug, owner));
}
