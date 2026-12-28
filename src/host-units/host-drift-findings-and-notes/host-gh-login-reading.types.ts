import type { readFileSync } from "node:fs";

import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";

/** The options of `humanLoginOnHost`: the host, and the reader of the `gh` files, for tests. */
export type HumanLoginDependencies = { host?: HostConfig; readGhHosts?: typeof readFileSync; };

/** What the human-login check gathers before it judges: the person's logins and the bot accounts' state. */
export type HumanLoginFindingsInput = { host: HostConfig; personal: string; logins: Set<string>; remedy: string; readGhHosts: typeof readFileSync; };

/** One human login found on the host, with the bot accounts that could not be read. */
export type HumanLoginInput = { personal: string; humans: string[]; unknown: string[]; remedy: string; };

/** One `gh` config directory's logins: no file, a file that could not be read, or the logins read. */
export type GhLoginReading = { state: "absent"; } | { state: "unreadable"; cause: string; } | { state: "read"; logins: Set<string>; };

/** The state of the `users:` block of a `hosts.yml`, while its lines are read. */
export type UsersBlock = { indent: number; childIndent: number };

/** The result of reading one line of a `hosts.yml`: the block it leaves in force, and the logins it names. */
export type HostsLineReading = { users: UsersBlock; logins: string[] };
