/** Reading 1: the release the host's tool runs, from the installed tool's `current` link or else from the tool checkout. */
import { realpathSync } from "node:fs";

import { installedToolLink, toolDirectory, versionNameOf } from "../../../install/tool-copy/tool-versions.ts";
import { NOT_FOUND } from "../../test-runs/runner-comparison.ts";
import type { RunnerFact } from "../../test-runs/runner-comparison.types.ts";
import { gitIn, liveToolVersion } from "../tool-version.ts";
import type { InstalledToolReaders, ToolCheckoutReaders, ToolHost } from "../tool-version-agreement.types.ts";
import { why } from "./host-commands.ts";

/** The installed tool's `current` link on the host whose agent-org home is `home`, else null (no home named, or nothing installed there). */
export const installedLinkOf = (home: string | undefined): string | null => home === undefined ? null : installedToolLink(toolDirectory(process.env, home));

/** READING 1, THE TOOL CHECKOUT: the release tag it sits at (`liveToolVersion`, which is the board line's reader and is CALLED, not rewritten), else "at no release" and its commit.
 * @param host the host's tool checkout
 * @param host.tool the tool's checkout
 * @param options the reader's options
 * @param options.git reads the checkout's git history
 */
export function readToolCheckout({ tool }: ToolHost, { git = gitIn(tool) }: ToolCheckoutReaders = {}): RunnerFact {
  const runner = `tool checkout ${tool}`;
  try {
    const version = liveToolVersion(git);
    return version === null ? { kind: "tool", runner, version: NOT_FOUND, commit: git(["rev-parse", "--short", "HEAD"]).trim() } : { kind: "tool", runner, version };
  } catch (error) {
    return { kind: "tool", runner, unreadable: why(error) };
  }
}

/**
 * READING 1 ON A HOST THAT RUNS THE INSTALLED TOOL: the version folder `link` (`<tool>/current`) resolves to. Every unit and the launcher run it and `atomaut update` moves it, so its folder's
 * name is the release the host runs; host.json's checkout runs nothing there. A `main-<sha>` folder is passed through as the version, which the comparison reads UNKNOWN. A link that cannot be
 * resolved, or resolves outside a `versions/` folder, is unread.
 * @param link the `current` link
 * @param options the seams
 * @param options.real the path resolver, a seam for a test
 */
export function readInstalledTool(link: string, { real = realpathSync }: InstalledToolReaders = {}): RunnerFact {
  const runner = `installed tool ${link}`;
  try {
    return installedFact(runner, real(link));
  } catch (error) {
    return { kind: "tool", runner, unreadable: why(error) };
  }
}

/**
 * The `tool` fact for the version folder `folder` that `current` resolved to: its name, or unread when it is no folder under `versions/`.
 * @param runner the runner's name
 * @param folder the real path of `current`
 */
function installedFact(runner: string, folder: string): RunnerFact {
  const version = versionNameOf(folder);
  return version === null ? { kind: "tool", runner, unreadable: `${folder} is not a folder under versions/` } : { kind: "tool", runner: `${runner} (${version})`, version };
}
