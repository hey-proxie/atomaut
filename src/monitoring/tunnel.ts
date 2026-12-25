/**
 * The files and printed lines of the monitoring tunnel: on the store the key, the pinned host key and the SSH settings of its own, and on a shipper the script its key is held to.
 * The installer never edits `~/.ssh/config` or `authorized_keys`. See `docs/guide/monitoring.md`.
 * @module
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { MONITORING_DIR } from "./journal.ts";
import { INGEST_PORTS, tunnelScript, tunnelSshConfig, type TunnelLogin } from "./render.ts";

export const KEY_NAME = "monitoring-tunnel_ed25519";
export const RELEASE_SCRIPT = "release-tunnel.sh";
const KEY_COMMENT = "atomaut-monitoring-tunnel";
const INSTALL = "node ~/.atomaut/tool/current/src/monitoring/install.ts";
/** One ed25519 public key with at most a plain comment: nothing that adds a line, a quote or an option to a file or a printed command. */
const PUBLIC_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [A-Za-z0-9_.@-]+)?$/;
/** A port that nothing but root can listen on: `permitopen` has no "none", so this is how the key opens no connection from the shipper. */
const NOWHERE = "127.0.0.1:1";
/** A user name that `Match User` and a shell both read as that one name: no pattern, list, space or quote. */
const PLAIN_USER = /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/;
const SOCKET_SETTINGS_FILE = "/etc/ssh/sshd_config.d/60-atomaut-monitoring.conf";

export interface TunnelPlace {
  dir: string;
  sshDir: string;
}

export interface TunnelSeams {
  run(command: string, args: readonly string[]): void;
  /** What `command` printed when run with `args`. It throws when the command fails. */
  output(command: string, args: readonly string[]): string;
  say(line: string): void;
}

/** The files of the store's tunnel, proven to get in and not yet in place. */
export interface ReadyTunnel {
  files: Record<string, string>;
}

const SHIPPED_RELEASE_SCRIPT = join(MONITORING_DIR, "tunnel", RELEASE_SCRIPT);

/** Puts the release script in `dir`: written beside and moved into place, because the tunnel's session runs the old one for as long as it lasts and a shell reads its script as it goes. */
export function installReleaseScript(dir: string): void {
  mkdirSync(dir, { recursive: true });
  const script = join(dir, RELEASE_SCRIPT);
  const beside = `${script}.new`;
  copyFileSync(SHIPPED_RELEASE_SCRIPT, beside);
  chmodSync(beside, 0o755);
  renameSync(beside, script);
}

/** Whether `dir` holds a release script that is not this release's. A host that ships through no tunnel has none, and gets none. */
export function hasOldReleaseScript(dir: string): boolean {
  const script = join(dir, RELEASE_SCRIPT);
  return existsSync(script) && readFileSync(script, "utf8") !== readFileSync(SHIPPED_RELEASE_SCRIPT, "utf8");
}

export interface ShipperLines {
  dir: string;
  tunnelKey: string;
  /** This user's `.ssh` folder, whose `authorized_keys` is read and never written. */
  sshDir: string;
  /** Where this host's own ed25519 host key is. */
  hostKeyFile: string;
}

/**
 * What the person who owns the shipping host is to paste there, and then run on the store: the line that holds `tunnelKey` to the script in `dir`, with the `from=` found in `sshDir` or
 * through `seams`, the command with the key of `hostKeyFile`, and last the commands that stop the key from creating Unix sockets, which need `sudo`.
 */
export function shipperLines({ dir, tunnelKey, sshDir, hostKeyFile }: ShipperLines, seams: TunnelSeams): string[] {
  const hostKey = publicKey(withoutComment(readFileSync(hostKeyFile, "utf8")), hostKeyFile);
  const user = userInfo().username;
  return [
    "Add this line to ~/.ssh/authorized_keys on this host, in place of any line that holds the same key (sshd takes the first):",
    authorizedKeysLine({ dir, key: tunnelKey, from: heldFrom(sshDir, tunnelKey) ?? ownNetwork(seams) }),
    "Then on the store:",
    `${INSTALL} --role=store --tunnel-to=${user}@<this host's address> --host-key="${hostKey}"`,
    ...socketLines(user),
  ];
}

/** The commands that put `socketBlock` of `user` in force and read it back. They are printed, never run: the settings are root's. */
function socketLines(user: string): string[] {
  const format = socketBlock(user).replaceAll("\n", "\\n");
  return [
    `To stop this key from creating Unix sockets here, which authorized_keys cannot do, run this as a user with sudo. It applies to every SSH login of ${user}:`,
    `printf '${format}' | sudo tee ${SOCKET_SETTINGS_FILE} && sudo sshd -t && sudo systemctl reload ssh`,
    'Then this must print "allowstreamlocalforwarding local":',
    `sudo sshd -T -C user=${user},host=localhost,addr=127.0.0.1 | grep -i allowstreamlocalforwarding`,
  ];
}

/** The `sshd` settings that stop every login of `user` from creating Unix sockets on this host, which no option of `authorized_keys` does. */
export function socketBlock(user: string): string {
  if (!PLAIN_USER.test(user)) throw new Error(`${user} is not a user name that can be written into sshd's settings and a command`);
  return `Match User ${user}\n    AllowStreamLocalForwarding local\n`;
}

/** The `from=` of the line of `authorized_keys` in `sshDir` that already holds `key`, so that replacing it loosens nothing; `null` when there is none. */
function heldFrom(sshDir: string, key: string): string | null {
  const file = join(sshDir, "authorized_keys");
  const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : [];
  const held = lines.find((line) => !line.startsWith("#") && line.split(/\s+/).includes(key.split(" ")[1] ?? ""));
  return /(?:^|,)from="([A-Za-z0-9.:/*?!_,-]+)"/i.exec(held ?? "")?.[1] ?? null;
}

/** This host's own /24 on the interface of its default route, which the store that searches for it is on: a `from=` that holds when either address changes. `seams` asks `ip`. */
function ownNetwork(seams: TunnelSeams): string {
  const link = / dev (\S+)/.exec(seams.output("ip", ["-4", "route", "show", "default"]))?.[1];
  const address = link === undefined ? null : / inet (\d+\.\d+\.\d+)\.\d+\//.exec(seams.output("ip", ["-4", "-o", "addr", "show", "dev", link, "scope", "global"]));
  if (!address) throw new Error("this host's network cannot be told from its default route, so the key's line would have no from=");
  return `${address[1]}.0/24`;
}

/** The type and the key of a `.pub` `line` this host's own tools wrote, whose comment may be anything. */
function withoutComment(line: string): string {
  return line.trim().split(" ").slice(0, 2).join(" ");
}

/** The type and the key of the public key `value`, or an error that names `option`. */
export function publicKey(value: string, option: string): string {
  if (!PUBLIC_KEY.test(value)) throw new Error(`${option} is one ssh-ed25519 public key, as its .pub file holds it`);
  return value.split(" ").slice(0, 2).join(" ");
}

export interface KeyHolder {
  dir: string;
  key: string;
  /** Where a login with the key may come from, as `authorized_keys` words it. */
  from: string;
}

/** The `authorized_keys` line that holds `key`, used from `from`, to the two `ports` and to the release script in `dir`. */
export function authorizedKeysLine({ dir, key, from }: KeyHolder, ports: { logs: number; metrics: number } = INGEST_PORTS): string {
  if (/[\s"'\\$`]/.test(dir)) throw new Error(`${dir} cannot be written into an authorized_keys command: it holds a space or a quote`);
  const listens = [ports.logs, ports.metrics].map((port) => `permitlisten="127.0.0.1:${port}"`).join(",");
  return `restrict,port-forwarding,${listens},permitopen="${NOWHERE}",from="${from}",command="${join(dir, RELEASE_SCRIPT)}" ${key} ${KEY_COMMENT}`;
}

export interface StoreTunnel {
  target: string;
  /** The shipper's host key as given, or `null` to use one this user already trusts. */
  hostKey: string | null;
}

interface PinSources {
  login: TunnelLogin;
  place: TunnelPlace;
  seams: TunnelSeams;
}

/**
 * Makes the key in `place` when there is none, and proves through `seams` that the files of `tunnel` get into the shipper, before anything of the install is touched. With no pinned host key or
 * no way in, it says what to run on the shipper and throws: a key that was only scanned is never trusted.
 */
export function prepareStoreTunnel(tunnel: StoreTunnel, place: TunnelPlace, seams: TunnelSeams): ReadyTunnel {
  const login = loginOf(tunnel.target, place, seams);
  const key = ensureKey(login.key, seams);
  const refuse = (why: string): never => {
    seams.say(`On the shipper (${tunnel.target}) run:\n${INSTALL} --role=shipper --tunnel-key="${key}"`);
    throw new Error(why);
  };
  const pinned = pinnedKey(tunnel, { login, place, seams }) ?? refuse(`no host key of ${tunnel.target} is pinned: run the command above there, then run here the command it prints`);
  const files = storeFiles(login, pinned);
  const address = provenAddress(files, place, seams) ?? refuse(`the tunnel's key does not get into ${tunnel.target}: see the reason above; if the shipper's host key changed, give its new one with --host-key`);
  return { files: { ...files, "tunnel.address": address } };
}

function storeFiles(login: TunnelLogin, pinned: string): Record<string, string> {
  return { "tunnel.ssh_config": tunnelSshConfig(login), "tunnel.known_hosts": `${login.alias} ${pinned}\n`, "tunnel.sh": tunnelScript() };
}

/** The user, address, port and host key name that `ssh` itself, asked through `seams`, would use for `target`, with the tunnel's key in `place`. */
function loginOf(target: string, place: TunnelPlace, seams: TunnelSeams): TunnelLogin {
  const settings = new Map(seams.output("ssh", ["-G", target]).split("\n").map((line) => [line.split(" ")[0], line.slice(line.indexOf(" ") + 1)]));
  const setting = (name: string): string => {
    const value = settings.get(name);
    if (value === undefined) throw new Error(`ssh -G ${target} says no ${name}`);
    return value;
  };
  refuseProxy(target, settings);
  const [hostName, port] = [setting("hostname"), setting("port")];
  const filedAs = port === "22" ? hostName : `[${hostName}]:${port}`;
  return { hostName, port, user: setting("user"), alias: settings.get("hostkeyalias") ?? filedAs, key: join(place.sshDir, KEY_NAME) };
}

/** The tunnel's own SSH settings carry no proxy, and the search for a new address could not go through one. `settings` is what `ssh -G` says of `target`. */
function refuseProxy(target: string, settings: ReadonlyMap<string | undefined, string>): void {
  const proxy = ["proxyjump", "proxycommand"].find((name) => (settings.get(name) ?? "none") !== "none");
  if (proxy !== undefined) throw new Error(`${target} is reached through a proxy (${proxy}), which the tunnel cannot use: it opens a direct connection on the store's own network`);
}

/** The public key of the private key at `path`, which `seams` makes without a passphrase if it is missing, and never replaces. */
function ensureKey(path: string, seams: TunnelSeams): string {
  if (!existsSync(path)) {
    mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
    seams.run("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", KEY_COMMENT, "-f", path]);
  }
  return publicKey(withoutComment(seams.output("ssh-keygen", ["-y", "-f", path])), path);
}

/** The host key to pin: the `hostKey` given, else the one the tunnel already holds in `place` for the same name, else the one this user's `known_hosts` has under the name of `login`, asked through `seams`. */
function pinnedKey({ hostKey }: StoreTunnel, { login, place, seams }: PinSources): string | null {
  if (hostKey !== null) return publicKey(hostKey, "--host-key");
  const own = join(place.dir, "tunnel.known_hosts");
  const held = existsSync(own) ? readFileSync(own, "utf8") : "";
  return ed25519In(held.startsWith(`${login.alias} `) ? held : trustedLines(login.alias, place, seams));
}

function trustedLines(name: string, place: TunnelPlace, seams: TunnelSeams): string {
  const file = join(place.sshDir, "known_hosts");
  return existsSync(file) ? linesFor(name, file, seams) : "";
}

/** The lines of `file` for `name`; `ssh-keygen -F`, run through `seams`, fails when there is none. */
function linesFor(name: string, file: string, seams: TunnelSeams): string {
  try {
    return seams.output("ssh-keygen", ["-F", name, "-f", file]);
  } catch {
    return "";
  }
}

/** The ed25519 key of the first line of `knownHosts` that trusts one: a `@revoked` or `@cert-authority` line pins nothing. */
function ed25519In(knownHosts: string): string | null {
  return /^[^#@\s]\S* (ssh-ed25519 [A-Za-z0-9+/]+={0,2})/m.exec(knownHosts)?.[1] ?? null;
}

/** The address the `files` get in at, tried through `seams` as the service tries them, in a folder of their own that is removed; `null` when they do not. `place` holds the last address that worked. */
function provenAddress(files: Record<string, string>, place: TunnelPlace, seams: TunnelSeams): string | null {
  const trial = mkdtempSync(join(tmpdir(), "monitoring-tunnel-"));
  try {
    return triedIn(trial, { files, place, seams });
  } catch (error) {
    seams.say((error as Error).message);
    return null;
  } finally {
    rmSync(trial, { recursive: true, force: true });
  }
}

/** Runs the script's check of `files` in the folder `trial` through `seams`, starting from the address `place` holds, and returns the address it wrote. */
function triedIn(trial: string, { files, place, seams }: { files: Record<string, string>; place: TunnelPlace; seams: TunnelSeams }): string {
  for (const [name, text] of Object.entries(files)) writeFileSync(join(trial, name), text);
  const last = join(place.dir, "tunnel.address");
  if (existsSync(last)) copyFileSync(last, join(trial, "tunnel.address"));
  seams.run("sh", [join(trial, "tunnel.sh"), "check"]);
  return readFileSync(join(trial, "tunnel.address"), "utf8");
}

/** Puts a ready tunnel's `files` in `dir`. */
export function writeStoreTunnel({ files }: ReadyTunnel, dir: string): void {
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text);
}
