// @ts-check
import { dirname } from "node:path";

import { currentLink } from "../tool-copy/tool-versions.ts";
import { writeAtomic } from "../write-atomic.ts";
import type { LauncherPaths } from "./launcher.types.ts";

const LAUNCHER_MODE = 0o755;

/** The shim's lines that export `<home>/host.json`, for every command but the ones whose host file `programEnv` resolves. */
const HOST_FILE_EXPORT = `case "\${1:-}" in
  ticket:*|state:path) ;;
  *)
    if [ -z "\${ATOMAUT_HOST:-}" ] && [ -f "$ATOMAUT_HOME/host.json" ]; then
      ATOMAUT_HOST="$ATOMAUT_HOME/host.json"
      export ATOMAUT_HOST
    fi
    ;;
esac`;

/**
 * The shim for an install whose tool folder is `tool` (`<agent-org home>/tool`).
 * @param tool the install's tool folder
 */
export const shimTextFor = (tool: string): string => launcherText({ agentOrgHome: dirname(tool), current: currentLink(tool) });

/**
 * The shim's text for an install at `agentOrgHome`: it runs `current`, and exports the host file when `host.json` is there and none is set.
 * For `ticket:*` and `state:path` it exports none: `programEnv` (`src/bin.ts`) resolves their host file, and an export here would read there as the caller's own choice (HEY-383).
 * The shim runs `current`, so an update that moves `current` changes what it runs and the shim is never rewritten.
 * `install.sh` writes the same bytes from a heredoc, and `launcher.e2e.test.ts` compares the two, so they cannot drift.
 * @param options the install's paths
 * @param options.agentOrgHome the agent-org home folder the shim points at
 * @param options.current the path of the current tool version the shim runs
 */
export function launcherText({ agentOrgHome, current }: LauncherPaths): string {
  return `#!/bin/sh
# The atomaut command, written by atomaut's install.sh. Running install.sh again rewrites it.
if [ -z "\${ATOMAUT_HOME:-}" ]; then ATOMAUT_HOME='${agentOrgHome}'; fi
export ATOMAUT_HOME
${HOST_FILE_EXPORT}
exec node '${current}/src/bin.ts' "$@"
`;
}

/**
 * Writes the shim at `path`, through a temporary file and a rename, executable.
 * @param path where the shim is written
 * @param text the shim's text, as launcherText builds it
 */
export const writeLauncher = (path: string, text: string): void => writeAtomic(path, text, LAUNCHER_MODE);
