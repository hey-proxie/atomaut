/**
 * Which mode a host serves (HEY-296): an org of standing sessions, or tickets only. The mode decides which of the tool's units the host gets (`unit-asks.ts`).
 *
 * `mode` in host.json decides when it is there. Without it the answer is read from what the host has done, because a host that serves tickets beside a project has a `primary` and `projects` like
 * an org host has, and nothing in its file tells them apart. It is `tickets` only when EVERY sign says so: a `tickets` block, no wake ledger and no herdr `org` session. ANY DOUBT IS `org`,
 * because `tickets` removes units and `org` removes none.
 */
import { statSync } from "node:fs";
import { join } from "node:path";
import { stateEntryPath, type HostMode } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import { herdrConfigDir } from "../install/terminal.ts";
import { ORG_SESSION } from "../seat/seat-session.ts";

/** What the mode is read from: the environment (for the state and herdr directories) and the one question asked of the disk. A test gives both. */
export type HostModeSeams = { env?: NodeJS.ProcessEnv; stat?: (path: string) => unknown };

/** The mode of `host` and the words that say how it is known. */
export type HostModeReading = Readonly<{ mode: HostMode; why: string }>;

/** The mode of `host`: the declared `mode`, else what the host has done, read with `env` (where its state and herdr directories are) and `stat` (the question asked of the disk). */
export function hostModeOf(host: HostConfig, { env = process.env, stat = statSync }: HostModeSeams = {}): HostModeReading {
  if (host.mode !== undefined) return { mode: host.mode, why: `host.json declares \`"mode": "${host.mode}"\`` };
  const ledger = stateEntryPath("wake-ledger", { host, home: host.home, env });
  const orgSession = join(herdrConfigDir(env, host.home), "sessions", ORG_SESSION);
  const isTicketHost = host.servesTickets === true && isAbsent(ledger, stat) && isAbsent(orgSession, stat);
  return isTicketHost
    ? { mode: "tickets", why: `it has a \`tickets\` block, no wake ledger (${ledger}) and no herdr \`${ORG_SESSION}\` session (${orgSession}); \`"mode": "org"\` in host.json overrides this` }
    : { mode: "org", why: "it declares no `mode` and is not known to serve tickets only" };
}

/** Whether nothing is at `path`, as `stat` answers. A path that cannot be asked about is not known to be absent. */
function isAbsent(path: string, stat: (path: string) => unknown): boolean {
  try {
    stat(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}
