/**
 * Whether a person is logged in to `gh` on the agents host, read from the `hosts.yml` of the person's config and of the two bot accounts.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homeHostConfig } from "../../host/host-config.ts";
import type { HostConfig } from "../shipped-unit-texts-and-declarations.ts";
import type { Finding } from "./finding-types.ts";

/** The problem a login for a person in `~/.config/gh` is reported under (#3643). */
export const HUMAN_LOGIN_ON_HOST = "HUMAN LOGIN ON THE HOST";

/**
 * IS THE PERSON LOGGED IN ON THE AGENTS HOST (#3643)? `~/.config/gh` is where the wrapper's rule 5 sends any shell with no workspace id
 * and no `GH_CONFIG_DIR`, so a human login there means every plain ssh shell and every undeclared unit acts as them, with their admin.
 * THE HUMAN IS "A LOGIN THAT IS NOT ONE OF THE TWO BOT ACCOUNTS'", read from `workers/gh` and `leads/gh`, never a literal name, so a
 * renamed person is still caught. A missing `~/.config/gh` is a pass; an unreadable one is a finding that says it does not know.
 * @param [deps] @returns {Finding[]}
 * @param deps.host the HostConfig
 * @param deps.readGhHosts the readGhHosts
 */
export function humanLoginOnHost(deps: { host?: HostConfig; readGhHosts?: typeof readFileSync; } = {}): Finding[] {
  const { readGhHosts = readFileSync } = deps;
  const host = deps.host ?? homeHostConfig();
  const personal = join(host.home, ".config", "gh");
  const found = readGhLogins(personal, readGhHosts);
  if (found.state === "absent") return [];
  const remedy = loginRemedy(host);
  if (found.state === "unreadable") {
    return [unreadableLoginFinding(personal, found.cause, remedy)];
  }
  return humanLoginFindings({ host, personal, logins: found.logins, remedy, readGhHosts });
}

function loginRemedy(host: HostConfig): string {
  return `Log it out with \`gh auth logout\` (\`GH_CONFIG_DIR\` unset) as that person; \`host:install\` does not touch it. The org's accounts are \`${host.gh.workers}/gh\` and \`${host.gh.leads}/gh\`.`;
}

function unreadableLoginFinding(personal: string, cause: string, remedy: string): Finding {
  return { unit: personal, problem: "HOST GH LOGIN UNREADABLE", manualFix: true,
    detail: `\`${join(personal, "hosts.yml")}\` could not be read (${cause}), so whether a person is logged in is UNKNOWN rather than no. ${remedy}` };
}

function humanLoginFindings({ host, personal, logins, remedy, readGhHosts }: { host: HostConfig; personal: string; logins: Set<string>; remedy: string; readGhHosts: typeof readFileSync; }): Finding[] {
  const bots = [host.gh.workers, host.gh.leads].map((dir) => ({ dir, ...readGhLogins(join(dir, "gh"), readGhHosts) }));
  const botLogins = new Set(bots.flatMap((bot) => (bot.state === "read" ? [...bot.logins] : [])));
  const humans = [...logins].filter((login) => !botLogins.has(login));
  if (humans.length === 0) return [];
  const unknown = bots.filter((bot) => bot.state !== "read").map((bot) => `${bot.dir}/gh`);
  return [humanLoginFinding({ personal, humans, unknown, remedy })];
}

function humanLoginFinding({ personal, humans, unknown, remedy }: { personal: string; humans: string[]; unknown: string[]; remedy: string; }): Finding {
  return { unit: personal, problem: HUMAN_LOGIN_ON_HOST, manualFix: true, repair: { item: "access", says: "log the person's account out with `gh auth logout`, as that person" },
    detail: `it is logged in as ${humans.map((login) => `\`${login}\``).join(", ")}, which is not an org account${unknown.length === 0 ? ""
      : ` (${unknown.join(" and ")} could not be read, so the bot logins are incomplete)`}. The \`gh\` wrapper sends every shell with no `
      + "`HERDR_WORKSPACE_ID` and no `GH_CONFIG_DIR` here, so each plain ssh shell and each unit that declares none acts as that person "
      + `with their admin (#3643). ${remedy}` };
}

/**
 * ONE `gh` config directory's logins, in three states that never share a value: `absent` (no `hosts.yml`, which is an answer),
 * `unreadable` (it is there and could not be read or is not a file, which is NOT "clean"), or the logins read.
 * @param dir the `gh` config directory, whose `hosts.yml` is read
 * @param read the function that reads the file, `readFileSync` in production
 */
function readGhLogins(dir: string, read: typeof readFileSync): { state: "absent"; } | { state: "unreadable"; cause: string; } | { state: "read"; logins: Set<string>; } {
  try {
    return { state: "read", logins: ghLogins(String(read(join(dir, "hosts.yml"), "utf8"))) };
  } catch (cause) {
    const { code, message } = (cause as NodeJS.ErrnoException);
    return code === "ENOENT" ? { state: "absent" } : { state: "unreadable", cause: message };
  }
}

/**
 * The logins a `gh` `hosts.yml` holds: the active `user:` of each host and the keys under a multi-account `users:` block. A line
 * scanner and not a YAML parser, because `yaml` is a devDependency and this file runs from the tool's checkout without one.
 * @param text @returns {Set<string>}
 */
function ghLogins(text: string): Set<string> {
  let users: UsersBlock = OUTSIDE_USERS;
  return new Set(text.split("\n").flatMap((line) => {
    const read = readHostsLine(users, line);
    users = read.users;
    return read.logins;
  }));
}

type UsersBlock = { indent: number; childIndent: number };

const OUTSIDE_USERS: UsersBlock = { indent: -1, childIndent: -1 };

function readHostsLine(users: UsersBlock, line: string): { users: UsersBlock; logins: string[] } {
  const match = /^( *)([^\s#:][^:]*?):\s*(.*?)\s*$/.exec(line);
  if (!match) return { users, logins: [] };
  const [, pad, key, value] = match;
  if (key === "users" && value === "") return { users: { indent: pad.length, childIndent: -1 }, logins: [] };
  if (users.indent >= 0 && pad.length > users.indent) return readUsersEntry(users, pad.length, key);
  return { users: OUTSIDE_USERS, logins: key === "user" && value !== "" ? [value.replace(/^(["'])(.*)\1$/, "$2")] : [] };
}

function readUsersEntry(users: UsersBlock, indent: number, key: string): { users: UsersBlock; logins: string[] } {
  const childIndent = users.childIndent < 0 ? indent : users.childIndent;
  return { users: { indent: users.indent, childIndent }, logins: indent === childIndent ? [key] : [] };
}
