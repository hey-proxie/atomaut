/** The example plugin of the tests: its marketplace and install record, and the profile that names it. */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { RunResult } from "../../service.ts";
import type { ProfileRepository } from "../onboard-profile.types.ts";
import type { HomeOf, Marketplace } from "../onboard-world-fixture.types.ts";
import { OK } from "./program-results.ts";

export const PLUGIN = "example@example-marketplace";
const REPO = "example-org/example-plugin";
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

/**
 * A profile for the example laptop in `home`, naming `repository` as its one checkout.
 * @param home the fake home the profile is written into
 * @param repository the checkout the profile names
 */
export function seedProfile(home: string, repository: string): void {
  mkdirSync(join(home, ".atomaut", "profiles"), { recursive: true });
  writeFileSync(join(home, ".atomaut", "profiles", "example-laptop.json"), JSON.stringify(profileOf({ name: "example-app", path: repository })));
}
