/** What the verdict is judged against: the tool's folder, the shim's folder and what the host file says. */
import { isAbsolute, join } from "node:path";

import { hasTicketOnlyShape } from "../../../ticket-mode/settings/ticket-only-shape.ts";
import type { Environment } from "../../paths.types.ts";
import { toolDirectory } from "../../tool-copy/tool-versions.ts";
import type { ShellContext } from "../shell-command.types.ts";

/**
 * The context for the judgement from the host file's text (null when there is none) and the environment: `devTool` is the host file's setting (an absolute path to a checkout used for
 * development), and `binDir` is `$ATOMAUT_BIN_DIR`, else the host file's `binDir`, else `~/.local/bin`. A host file that does not parse sets neither.
 * @param environment the environment, which may hold `ATOMAUT_BIN_DIR`
 * @param home the person's home folder
 * @param hostText the host file's text, or null when there is none
 */
export function shellContext(environment: Environment, home: string, hostText: string | null): ShellContext {
  const host = hostRecordIn(hostText);
  return { tool: toolDirectory(environment, home), binDir: absolute(environment.ATOMAUT_BIN_DIR) ?? absolute(host.binDir) ?? join(home, ".local", "bin"), devTool: absolute(host.devTool), home, orgHost: doesHostInstallOwnLauncher(host) };
}

/** The absolute path `value` is, or null when it is not one. */
const absolute = (value: unknown): string | null => (typeof value === "string" && isAbsolute(value) ? value : null);

/** Whether `host:install` owns the launcher of the host file `host`: it has a `primary`, or a `tickets` block and is not ticket-only (it declares projects). A file with neither, such as none yet, is not. */
const doesHostInstallOwnLauncher = (host: Readonly<Record<string, unknown>>): boolean => Object.hasOwn(host, "primary") || (Object.hasOwn(host, "tickets") && !hasTicketOnlyShape(host));

function hostRecordIn(hostText: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = hostText === null ? {} : JSON.parse(hostText);
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
