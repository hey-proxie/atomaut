// @ts-check
/**
 * A leaf: `work-gate.ts` calls it on a refusal path that runs before any `pnpm install` or build, so it imports only `node:fs`, `node:path` and `host-config.ts`, itself a leaf.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { homeHostConfig } from "../host/host-config.ts";
import type { DeclaredAccount, GhIdentityDependencies, HostConfigOf, HostRead } from "./gh-identity.types.ts";

/**
 * Which account this process will act as, derived the way the `gh` wrapper decides it, rather than restated from memory. It reads the wrapper's own three inputs in the wrapper's order, because a restated conclusion drifts from the thing it restates. Each branch reads the account from the config directory's `hosts.yml` instead of a hard-coded name, since a renamed account would otherwise be reported stale.
 *
 * `host` defaults to the real declaration because reading it is a local file read, never a network call or a `gh` spawn; tests that need a fixed answer pass `host` and `env`. An empty `GH_CONFIG_DIR` counts as unset, as the wrapper reads it, because JavaScript's falsy check agrees.
 *
 * The throw from `homeHostConfig()` is caught here, not left to crash the refusal path: `work-gate.ts` calls this when its own reads have already failed, and a second throw would turn the report into an uncaught exception. A systemd unit has no `HERDR_WORKSPACE_ID`, so it needs its own declaration, which `identityDrift` in `host-units.ts` covers. With neither variable set, the account is not read from the human's `~/.config/gh`, because that would name the very account the wrapper keeps an agent from acting as, and a person's own shell is refused too, since admin acts happen on the chairman's own machine.
 *
 * @param deps the environment, the host declaration and the file reader, all optional
 * @param deps.env the variables the wrapper reads, process.env by default
 * @param deps.host the host declaration, read from disk when omitted
 * @param deps.read the function that reads `hosts.yml`, readFileSync by default
 */
export function declaredGhAccount({ env: environment = process.env, host, read = readFileSync }: GhIdentityDependencies = {}): DeclaredAccount {
  const hostRead = readHostOrUnknown(host);
  if ("unknown" in hostRead) return hostRead.unknown;
  const explicit = environment.GH_CONFIG_DIR;
  if (explicit) return declaredViaConfigDirectory(explicit, read);
  const workspaceId = environment.HERDR_WORKSPACE_ID;
  if (workspaceId) return declaredViaWorkspace(workspaceId, hostRead.host, read);
  return unknownWithoutRoute();
}

function readHostOrUnknown(host?: HostConfigOf): HostRead {
  try {
    return { host: host ?? homeHostConfig() };
  } catch (error) {
    return { unknown: { login: null,
      source: `UNKNOWN: the host declaration could not be read (${(error as Error).message})` } };
  }
}

function declaredViaConfigDirectory(explicit: string, read: typeof readFileSync): DeclaredAccount {
  const login = loginInConfigDirectory(explicit, read);
  return login === null
    ? { login: null,
        source: `UNKNOWN: GH_CONFIG_DIR=${explicit} names no readable hosts.yml for github.com` }
    : { login, source: `declared via GH_CONFIG_DIR=${explicit}` };
}

function declaredViaWorkspace(workspaceId: string, resolvedHost: HostConfigOf, read: typeof readFileSync): DeclaredAccount {
  const onLeads = resolvedHost.gh.leadsWorkspaces.some((workspace) => workspace.id === workspaceId);
  const directory = join(onLeads ? resolvedHost.gh.leads : resolvedHost.gh.workers, "gh");
  const login = loginInConfigDirectory(directory, read);
  return login === null
    ? { login: null,
        source: `UNKNOWN: workspace ${workspaceId} routes to ${directory}, which names no readable hosts.yml -- `
          + "the wrapper REFUSES here rather than falling back to the human account (chairman, #1950)" }
    : { login, source: `declared via HERDR_WORKSPACE_ID=${workspaceId} -> ${directory}` };
}

function unknownWithoutRoute(): DeclaredAccount {
  return { login: null,
    source: "UNKNOWN: no GH_CONFIG_DIR and no HERDR_WORKSPACE_ID -- the wrapper REFUSES this call (#3642) "
      + "rather than acting as the human account. Where `gh` is not wrapped at all (a fresh checkout, or a "
      + "runner where GH_TOKEN decides instead) this question does not apply" };
}

/**
 * The `user:` `gh auth login` writes into a config directory's `hosts.yml` for `github.com`, or `null` when the file is absent, unreadable, or names no such line for `github.com` specifically. The read error is not logged: the caller reports UNKNOWN with the directory it tried, which is the diagnostic. The oauth token is never read: it sits one line above `user:`, and reading it would let a credential reach a diagnostic line by accident.
 * @param configDirectory the config directory that holds `hosts.yml`
 * @param read the function that reads `hosts.yml`
 */
function loginInConfigDirectory(configDirectory: string, read: typeof readFileSync): string | null {
  const text = readHostsYml(configDirectory, read);
  return text === null ? null : loginForHost(text, "github.com");
}

function readHostsYml(configDirectory: string, read: typeof readFileSync): string | null {
  try {
    return String(read(join(configDirectory, "hosts.yml"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * The `user:` a `hosts.yml`'s own block for `host` names, or `null` when that host has no block or the block names no login. A block runs from its own `<host>:` line (column 0) up to, but not including, the next line that starts at column 0 -- another host's block, or nothing, at the file's end.
 * Only that block is read: a second host's block can sit in the same file, and its `user:` must not be taken for github.com's. The file is read line by line, not with a YAML library, because a read this cheap owes itself no dependency. The `user:` pattern needs the colon right after it, since a `users:` map key would otherwise match.
 * @param text the `hosts.yml` content
 * @param host the host whose block to read, such as github.com
 */
function loginForHost(text: string, host: string): string | null {
  const lines = text.split(/\r?\n/);
  const escaped = RegExp.escape(host);
  const start = lines.findIndex((line) => new RegExp(String.raw`^${escaped}:\s*$`).test(line));
  if (start === -1) return null;
  for (let lineIndex = start + 1; lineIndex < lines.length && !/^\S/.test(lines[lineIndex]); lineIndex++) {
    const user = userOnLine(lines[lineIndex]);
    if (user !== null) return user;
  }
  return null;
}

function userOnLine(line: string): string | null {
  const match = /^[ \t]+user:[ \t]*(\S+)[ \t]*$/.exec(line);
  return match ? match[1] : null;
}
