/** The update's versions of the tool: the mirror it fetches, the builds it makes, the `current` link and the host file's pin. */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { attempt } from "../../../lib/attempt.ts";
import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { isToolVersion, LATEST } from "../../../lib/versions/release-tag.ts";
import { hostFilePath, readOrNull, TOOL_ROOT } from "../../paths.ts";
import { pinnedPnpm } from "../../programs/pnpm.ts";
import { buildVersion, completeUiBuild, uiBuildReleased } from "../../tool-copy/tool-install.ts";
import type { Exec, Git } from "../../tool-copy/tool-install.types.ts";
import { currentVersionName, swapCurrent } from "../../tool-copy/tool-install/current-version.ts";
import { didSeedMirror, fetchMirror, mirrorGit } from "../../tool-copy/tool-install/git-mirror.ts";
import { toolDirectory } from "../../tool-copy/tool-versions.ts";
import { UpdateRefusalError } from "../dependencies.ts";
import type { Channel, UpdateDependencies } from "../index.types.ts";
import type { HostFilePin, WiringFacts } from "../wiring.types.ts";

export function mirrorDependencies(wired: WiringFacts): Pick<UpdateDependencies, "root" | "git" | "fetch" | "build" | "completeUi" | "released" | "swap" | "current" | "pinned"> {
  const tool = toolDirectory(process.env, wired.home);
  const git = mirrorGit(tool);
  return {
    root: TOOL_ROOT, git,
    fetch: (channel) => fetchTheMirror(tool, git, channel),
    ...buildDependencies(tool),
    ...versionDependencies(tool),
  };
}

function fetchTheMirror(tool: string, git: Git, channel: Channel): void {
  const exec: Exec = execFileSync;
  if (!existsSync(join(tool, "repo.git", "HEAD"))) didSeedMirror(tool, execFileSync("git", ["-C", TOOL_ROOT, "remote", "get-url", "origin"], { encoding: "utf8", env: sandboxGitEnvironment() }).trim(), exec);
  fetchMirror(git, channel);
}

function buildDependencies(tool: string): Pick<UpdateDependencies, "build" | "completeUi" | "released"> {
  const exec: Exec = execFileSync;
  return {
    build: (name, ref) => buildVersion({ tool, name, ref, exec, pnpm: pinnedPnpm }),
    completeUi: (name) => completeUiBuild({ tool, name }),
    released: (tag) => uiBuildReleased({ tool, tag }),
  };
}

function versionDependencies(tool: string): Pick<UpdateDependencies, "swap" | "current" | "pinned"> {
  return {
    swap: (name) => swapCurrent(tool, name),
    current: () => currentVersionName(tool),
    pinned: () => pinnedVersion(),
  };
}

/**
 * The `toolVersion` the host file pins, when it is a release tag (`latest` is no pin).
 * @param environment the environment, which names the host file
 */
export function pinnedVersion(environment: NodeJS.ProcessEnv = process.env): string | undefined {
  const text = readOrNull(hostFilePath(environment));
  if (text === null) return undefined;
  const pinned = attempt(() => (JSON.parse(text) as HostFilePin).toolVersion);
  if (!pinned.ok || pinned.value === undefined || pinned.value === LATEST) return undefined;
  const { value } = pinned;
  if (!isToolVersion(value)) throw new UpdateRefusalError(`the host file's toolVersion is ${JSON.stringify(value)}, which is neither "latest" nor a release tag such as v0.3.0: fix it, and the update will not follow the newest release meanwhile`);
  return String(value);
}
